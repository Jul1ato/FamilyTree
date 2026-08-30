"""In-app 3D head generation — the deployed Modal side of Weerzien Phase E.

The app's generate route POSTs a job to `trigger` (a deployed
fastapi_endpoint gated by a bearer token in the `familytree-model3d`
Modal secret). `trigger` spawns `orchestrate`, a CPU function that runs
the offline spike recipe end to end:

  restore (GFPGAN) → colorize (DDColor, skipped for already-colour
  photos) → LAM reconstruct (T4) → prune + yaw-sweep solidity gate
  (prune_minimal.py ported in-process, constants byte-identical) →
  PUT artifacts to Supabase signed upload URLs → HMAC-tokened callback.

Security invariant: this file never sees a Supabase service-role key.
It can write exactly two objects (the signed upload URLs the job carries)
and flip exactly one row (the callback token is HMAC-bound to that row
and that attempt's storage path). Everything else lives in the app.

The three GPU images are copied from the spike apps in
docs/plans/reunion-3d-spike-assets/ WITH their recorded build traps —
chumpy under --no-build-isolation, CC/CXX pinned to gcc (Modal's builder
exports clang), the LAM SHA, per-image torch pins (they differ on
purpose), absolute Blender script paths. Do not "clean these up"; each
line was a debugging session.

Deploy: scripts/deploy-model3d.sh  (modal deploy modal_pipeline.py)
"""
from __future__ import annotations

import os
import pathlib

import modal

LAM_SHA = "339573649dd93df4cba8093a964e85a80d1b61f3"
# T4 (sm_75) is the target GPU; 8.6/8.9 cover A10/L4 if we have to escalate.
ARCHS = "7.5;8.6;8.9+PTX"
ALIYUN = "https://virutalbuy-public.oss-cn-hangzhou.aliyuncs.com/share/aigc3d/data/LAM"

# ─── Images ────────────────────────────────────────────────────────────

lam_image = (
    modal.Image.from_registry("nvidia/cuda:12.1.1-devel-ubuntu22.04", add_python="3.10")
    .apt_install(
        "git", "wget", "build-essential", "ninja-build", "zip", "unzip", "ffmpeg",
        "libgl1", "libglib2.0-0", "libsm6", "libxext6", "libxrender1",
        "libxi6", "libxxf86vm1", "libxfixes3", "libxkbcommon0", "libegl1",
    )
    .run_commands(
        "pip install torch==2.3.0 torchvision==0.18.0 torchaudio==2.3.0"
        " xformers==0.0.26.post1 --index-url https://download.pytorch.org/whl/cu121",
    )
    .run_commands(
        f"git clone https://github.com/aigc3d/LAM.git /opt/LAM"
        f" && cd /opt/LAM && git checkout {LAM_SHA}",
    )
    .run_commands(
        # chumpy's setup.py does `import pip`, which fails inside pip's build
        # isolation -- install it afterwards with isolation off (numpy is in
        # place by then, which is all its setup really wants).
        "cd /opt/LAM && sed -i -e '/pytorch3d/d' -e '/diff-gaussian-rasterization/d'"
        " -e '/simple-knn/d' -e '/nvdiffrast/d' -e '/chumpy/d' requirements.txt"
        " && pip install -r requirements.txt"
        " && pip install --no-build-isolation chumpy==0.70",
    )
    .run_commands(
        "pip install --no-cache-dir pytorch3d"
        " -f https://dl.fbaipublicfiles.com/pytorch3d/packaging/wheels/py310_cu121_pyt230/download.html",
    )
    .run_commands(
        # CC/CXX pinned: Modal's builder exports CXX=clang++, and torch's
        # cpp_extension probes for it and dies (clang isn't installed).
        f"TORCH_CUDA_ARCH_LIST='{ARCHS}' CC=gcc CXX=g++ pip install --no-build-isolation"
        " 'git+https://github.com/ashawkey/diff-gaussian-rasterization/'"
        " 'git+https://github.com/camenduru/simple-knn/'"
        " 'git+https://github.com/ShenhanQian/nvdiffrast@backface-culling'",
    )
    .run_commands(
        "cd /opt/LAM/external/landmark_detection/FaceBoxesV2/utils"
        " && CC=gcc CXX=g++ sh make.sh"
    )
    .run_commands(
        "cd /opt/LAM && huggingface-cli download 3DAIGC/LAM-assets --local-dir ./tmp"
        " && tar -xf ./tmp/LAM_assets.tar && tar -xf ./tmp/thirdparty_models.tar && rm -rf ./tmp",
    )
    .run_commands(
        "cd /opt/LAM && huggingface-cli download 3DAIGC/LAM-20K"
        " --local-dir ./model_zoo/lam_models/releases/lam/lam-20k/step_045500/",
    )
    .run_commands(
        f"wget -q {ALIYUN}/fbx-2020.3.4-cp310-cp310-manylinux1_x86_64.whl -P /tmp"
        " && pip install /tmp/fbx-2020.3.4-cp310-cp310-manylinux1_x86_64.whl"
        " && pip install patool && rm /tmp/fbx-*.whl",
        "wget -q https://download.blender.org/release/Blender4.0/blender-4.0.2-linux-x64.tar.xz"
        " -O /tmp/blender.tar.xz && mkdir -p /opt/blender-dist"
        " && tar -xf /tmp/blender.tar.xz -C /opt/blender-dist --strip-components=1"
        " && rm /tmp/blender.tar.xz",
        f"cd /opt/LAM && wget -q {ALIYUN}/sample_oac.tar"
        " && tar -xf sample_oac.tar -C assets/ && rm sample_oac.tar",
    )
    # Blender resolves relative --python paths against $HOME, not the cwd we
    # give the subprocess, then exits 0 on the resulting OSError -- so the GLB
    # steps silently produce nothing. Absolute paths fix it.
    .run_commands(
        "sed -i"
        " -e 's#\"tools/convertFBX2GLB.py\"#\"/opt/LAM/tools/convertFBX2GLB.py\"#'"
        " -e 's#\"tools/generateVertexIndices.py\"#\"/opt/LAM/tools/generateVertexIndices.py\"#'"
        " /opt/LAM/tools/generateARKITGLBWithBlender.py"
        " && grep -n '/opt/LAM/tools/' /opt/LAM/tools/generateARKITGLBWithBlender.py",
    )
    .add_local_file(
        str(pathlib.Path(__file__).parent / "lam_driver.py"), "/opt/LAM/lam_driver.py"
    )
)

# GFPGAN needs an older torchvision than LAM uses — separate image.
restore_image = (
    modal.Image.debian_slim(python_version="3.10")
    .apt_install("libgl1", "libglib2.0-0", "wget")
    .run_commands(
        "pip install torch==2.1.2 torchvision==0.16.2"
        " --index-url https://download.pytorch.org/whl/cu121",
    )
    .run_commands(
        "pip install 'numpy<1.24' opencv-python-headless gfpgan==1.3.8 realesrgan==0.3.0",
    )
    .run_commands(
        # bake the weights so runs don't redownload
        "mkdir -p /opt/weights && wget -q -O /opt/weights/GFPGANv1.4.pth"
        " https://github.com/TencentARC/GFPGAN/releases/download/v1.3.0/GFPGANv1.4.pth",
    )
)

colorize_image = (
    modal.Image.debian_slim(python_version="3.10")
    .apt_install("git", "libgl1", "libglib2.0-0")
    .run_commands(
        "git clone https://github.com/piddnad/DDColor.git /opt/DDColor",
        "pip install -r /opt/DDColor/requirements.txt huggingface_hub safetensors",
    )
    .run_commands(
        # pin torch AFTER the repo requirements so cu121 wins
        "pip install torch==2.1.2 torchvision==0.16.2"
        " --index-url https://download.pytorch.org/whl/cu121",
        "pip install 'numpy<1.24' opencv-python-headless",
    )
)

# The orchestrator: no GPU, just glue + the prune/verify math.
cpu_image = modal.Image.debian_slim(python_version="3.12").pip_install(
    "requests", "numpy", "scipy", "trimesh", "plyfile", "pillow"
)

web_image = modal.Image.debian_slim(python_version="3.12").pip_install(
    "fastapi[standard]"
)

with web_image.imports():
    from fastapi import Request
    from fastapi.responses import JSONResponse

app = modal.App("familytree-model3d")

# Spike habit kept on purpose: reconstruct outputs also land on this
# volume, so a broken generation can be autopsied with `modal volume get`.
out_volume = modal.Volume.from_name("lam-spike-out", create_if_missing=True)

# ─── Prune + verify constants (prune_minimal.py v16 — byte-identical) ──

PAIR_RADIUS = 0.012
ISLAND_MAX_FRAC = 0.05
ISLAND_MIN_GAP = 0.02
FADE_TOP_ABOVE_MESH_MIN = 0.06
FADE_LEN = 0.05
FLOOR_BELOW_FADE_TOP = 0.065
MUTE_LOGIT = -12.0
SHRINK_FLOOR = 0.25
SEPIA = (0.227, 0.184, 0.149)
VERIFY_YAWS = (-43, -21, 0, 21, 43)
# Calibrated on n=2 heads (Dick v17, spike). Every yaw's mean solidity at
# camera-facing face samples must clear this or the head is refused.
SOLIDITY_GATE = 0.99

# ─── GPU stages (copied behaviour from the spike apps) ─────────────────


@app.function(image=restore_image, gpu="T4", timeout=900, max_containers=2)
def restore(image_bytes: bytes, upscale: int = 2, weight: float = 0.5) -> bytes:
    import cv2
    import numpy as np
    from gfpgan import GFPGANer

    arr = np.frombuffer(image_bytes, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("no_face: input is not a decodable image")
    restorer = GFPGANer(model_path="/opt/weights/GFPGANv1.4.pth", upscale=upscale,
                        arch="clean", channel_multiplier=2, bg_upsampler=None)
    cropped, _, restored = restorer.enhance(
        img, has_aligned=False, only_center_face=True, paste_back=True,
        weight=weight)
    # GFPGAN quietly returns nothing to paste when it finds no face — the
    # one failure the UI can phrase as advice ("pick a clearer photo").
    if restored is None or len(cropped) == 0:
        raise ValueError("no_face: GFPGAN found no face in the photo")
    ok, buf = cv2.imencode(".jpg", restored, [cv2.IMWRITE_JPEG_QUALITY, 95])
    assert ok
    return buf.tobytes()


@app.function(image=colorize_image, gpu="T4", timeout=1200, max_containers=2)
def colorize(image_bytes: bytes, input_size: int = 512) -> bytes:
    import glob
    import os as _os
    import pathlib as pl
    import subprocess
    import sys

    indir, outdir = pl.Path("/tmp/in"), pl.Path("/tmp/out")
    indir.mkdir(parents=True, exist_ok=True)
    outdir.mkdir(parents=True, exist_ok=True)
    (indir / "input.jpg").write_bytes(image_bytes)

    proc = subprocess.run(
        [sys.executable, "scripts/infer.py", "--model_name", "ddcolor_modelscope",
         "--input", str(indir), "--output", str(outdir),
         "--input_size", str(input_size)],
        cwd="/opt/DDColor", env={**_os.environ, "PYTHONPATH": "/opt/DDColor"},
        capture_output=True, text=True,
    )
    print(proc.stdout[-4000:])
    print(proc.stderr[-4000:])
    if proc.returncode != 0:
        raise RuntimeError(f"infer.py failed with {proc.returncode}")
    outs = glob.glob(str(outdir / "*"))
    assert outs, "no colorized output produced"
    return pl.Path(outs[0]).read_bytes()


@app.function(image=lam_image, gpu="T4", timeout=3600, memory=32768, cpu=8,
              volumes={"/vol": out_volume}, max_containers=2)
def reconstruct(image_bytes: bytes, image_name: str,
                motion: str = "Look_In_My_Eyes", oac: bool = True) -> dict:
    import subprocess
    import sys

    workdir = pathlib.Path("/tmp/lam_run")
    outdir = workdir / "out"
    outdir.mkdir(parents=True, exist_ok=True)
    input_path = workdir / image_name
    input_path.write_bytes(image_bytes)

    env = dict(os.environ)
    env.update({
        # nvdiffrast JIT-compiles at runtime; make sure it finds gcc, not clang.
        "CC": "gcc",
        "CXX": "g++",
        "LAM_INPUT": str(input_path),
        "LAM_MOTION": motion,
        "LAM_OUT": str(outdir),
        "LAM_OAC": "1" if oac else "0",
        "LAM_BLENDER": "/opt/blender-dist/blender",
    })
    proc = subprocess.run(
        [sys.executable, "lam_driver.py"], cwd="/opt/LAM", env=env,
        capture_output=True, text=True,
    )
    print(proc.stdout[-8000:])
    print(proc.stderr[-8000:])
    if proc.returncode != 0:
        raise RuntimeError(f"lam_driver failed with code {proc.returncode}")

    results = {}
    stem = pathlib.Path(image_name).stem
    voldir = pathlib.Path("/vol") / stem
    voldir.mkdir(parents=True, exist_ok=True)
    for f in outdir.iterdir():
        if f.is_file() and f.suffix in {".mp4", ".png", ".zip"}:
            data = f.read_bytes()
            results[f.name] = data
            (voldir / f.name).write_bytes(data)
    log = (proc.stdout[-8000:] + "\n" + proc.stderr[-4000:]).encode()
    results["__log__"] = log
    (voldir / "run.log").write_bytes(log)
    out_volume.commit()
    return results


# ─── Prune + verify (prune_minimal.py, in-process) ─────────────────────


def _prune_and_verify(oac_zip_bytes: bytes):
    """Mute islands + floor, apply the bust fade, run the yaw sweep.

    Returns (pruned_zip_bytes, preview_png_bytes, solidity, counts) where
    solidity maps each verify yaw to {"mean", "pctBelow09", "samples"}.
    The math is prune_minimal.py v16 verbatim (identity splat pairing —
    never a vertex_order permutation); only the packaging differs:
    zipfile instead of the zip subprocess, PIL instead of matplotlib.
    """
    import io
    import tempfile
    import zipfile

    import numpy as np
    import trimesh
    from PIL import Image
    from plyfile import PlyData
    from scipy.sparse import csr_matrix
    from scipy.sparse.csgraph import connected_components
    from scipy.spatial import cKDTree

    tmp = pathlib.Path(tempfile.mkdtemp())
    with zipfile.ZipFile(io.BytesIO(oac_zip_bytes)) as z:
        z.extractall(tmp)
    ply_path = next(tmp.rglob("offset.ply"), None)
    glb_path = next(tmp.rglob("skin.glb"), None)
    if ply_path is None or glb_path is None:
        raise RuntimeError("OAC zip is missing offset.ply or skin.glb")

    ply = PlyData.read(str(ply_path))
    v = ply["vertex"]
    n = v.count
    off = np.stack([v["x"], v["y"], v["z"]], 1).astype(np.float64)
    opa = 1 / (1 + np.exp(-np.asarray(v["opacity"], dtype=np.float64)))
    rgb = np.clip(np.stack([v["f_dc_0"], v["f_dc_1"], v["f_dc_2"]], 1)
                  .astype(np.float64), 0, 1)
    q = np.stack([v["rot_0"], v["rot_1"], v["rot_2"], v["rot_3"]], 1).astype(np.float64)
    q /= np.linalg.norm(q, axis=1, keepdims=True)
    verts = next(iter(trimesh.load(str(glb_path)).geometry.values())).vertices
    pos = verts + off  # identity pairing -- validated
    medp = np.median(pos, 0)
    # Anchor the bust vignette to the MESH bottom, not the splat median --
    # FLAME packs most vertices in the face, so median-y sits at eye level
    # and a median-anchored fade swallows the whole suit.
    vy_min = verts[:, 1].min()
    fade_top = vy_min + FADE_TOP_ABOVE_MESH_MIN

    # true disconnected islands only
    tree = cKDTree(pos)
    pairs = tree.query_pairs(PAIR_RADIUS, output_type="ndarray")
    adj = csr_matrix((np.ones(len(pairs)), (pairs[:, 0], pairs[:, 1])), shape=(n, n))
    ncomp, labels = connected_components(adj, directed=False)
    sizes = np.bincount(labels)
    main = sizes.argmax()
    main_tree = cKDTree(pos[labels == main])
    mask = np.zeros(n, dtype=bool)
    for c in range(ncomp):
        if c == main:
            continue
        idx = labels == c
        if sizes[c] < ISLAND_MAX_FRAC * n and \
                main_tree.query(pos[idx], k=1)[0].min() > ISLAND_MIN_GAP:
            mask[idx] = True
    # below the visible end of the bust fade nothing should linger
    floorm = (pos[:, 1] < fade_top - FLOOR_BELOW_FADE_TOP) & ~mask
    counts = {"islands": int(mask.sum()), "floor": int(floorm.sum())}
    mask |= floorm

    # portrait bust fade (the approved vignette bottom edge)
    opac = np.asarray(v["opacity"], dtype=np.float32).copy()
    t = np.clip((fade_top - pos[:, 1]) / FADE_LEN, 0.0, 1.0)
    fade = 1.0 - t
    apply = (t > 0) & ~mask
    cur = 1 / (1 + np.exp(-opac[apply].astype(np.float64)))
    new = np.clip(cur * np.maximum(fade[apply], 0.02), 1e-5, 1 - 1e-5)
    opac[apply] = np.log(new / (1 - new)).astype(np.float32)
    opac[mask] = MUTE_LOGIT
    v["opacity"] = opac
    shrink = np.zeros(n, dtype=np.float32)
    shrink[apply] = np.log(np.maximum(fade[apply], SHRINK_FLOOR)).astype(np.float32)
    for s3 in ("scale_0", "scale_1", "scale_2"):
        sc = np.asarray(v[s3], dtype=np.float32).copy()
        sc += shrink
        sc[mask] = MUTE_LOGIT
        v[s3] = sc
    counts["faded"] = int(apply.sum())
    counts["muted"] = int(mask.sum())
    counts["total"] = int(n)

    # Repackage: the original zip byte-for-byte, except offset.ply. The
    # renderer's expectations about internal paths are whatever LAM
    # produced — copying entries is the only honest way to keep them.
    pruned_ply = io.BytesIO()
    ply.write(pruned_ply)
    out_zip = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(oac_zip_bytes)) as src_zip, \
            zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED) as dst_zip:
        for entry in src_zip.infolist():
            if entry.filename.endswith("offset.ply"):
                dst_zip.writestr(entry.filename, pruned_ply.getvalue())
            else:
                dst_zip.writestr(entry, src_zip.read(entry.filename))

    # ---- verification: validated anisotropic yaw sweep + solidity ----
    opa2 = 1 / (1 + np.exp(-np.asarray(v["opacity"], dtype=np.float64)))
    logsc2 = np.stack([v["scale_0"], v["scale_1"], v["scale_2"]], 1).astype(np.float64)
    w_, x_, y_, z_ = q[:, 0], q[:, 1], q[:, 2], q[:, 3]
    R = np.empty((n, 3, 3))
    R[:, 0, 0] = 1 - 2 * (y_ ** 2 + z_ ** 2)
    R[:, 0, 1] = 2 * (x_ * y_ - w_ * z_)
    R[:, 0, 2] = 2 * (x_ * z_ + w_ * y_)
    R[:, 1, 0] = 2 * (x_ * y_ + w_ * z_)
    R[:, 1, 1] = 1 - 2 * (x_ ** 2 + z_ ** 2)
    R[:, 1, 2] = 2 * (y_ * z_ - w_ * x_)
    R[:, 2, 0] = 2 * (x_ * z_ - w_ * y_)
    R[:, 2, 1] = 2 * (y_ * z_ + w_ * x_)
    R[:, 2, 2] = 1 - 2 * (x_ ** 2 + y_ ** 2)
    cov = np.einsum("nij,nj,nkj->nik", R, np.exp(2 * logsc2), R)
    vis0 = opa2 > 0.003
    x0, x1 = np.percentile(pos[vis0, 0], [0.5, 99.5])
    ylo, yhi = vy_min - 0.02, pos[vis0, 1].max() + 0.01
    sepia = np.array(SEPIA)

    def render(yaw, W=420):
        th = np.radians(yaw)
        Ry = np.array([[np.cos(th), 0, np.sin(th)], [0, 1, 0],
                       [-np.sin(th), 0, np.cos(th)]])
        c3 = np.array([medp[0], 0, medp[2]])
        p = (pos - c3) @ Ry.T + c3
        cv = np.einsum("ij,njk,lk->nil", Ry, cov, Ry)
        ppu = W / (x1 - x0)
        H = int((yhi - ylo) * ppu)
        c2 = cv[:, :2, :2].copy() * ppu ** 2
        c2[:, 0, 1] *= -1
        c2[:, 1, 0] *= -1
        c2[:, 0, 0] += 0.09
        c2[:, 1, 1] += 0.09
        det = np.maximum(c2[:, 0, 0] * c2[:, 1, 1] - c2[:, 0, 1] ** 2, 1e-12)
        i00, i11, i01 = c2[:, 1, 1] / det, c2[:, 0, 0] / det, -c2[:, 0, 1] / det
        tr = c2[:, 0, 0] + c2[:, 1, 1]
        lmax = 0.5 * tr + np.sqrt(np.maximum(0.25 * tr ** 2 - det, 0))
        rad = np.ceil(3 * np.sqrt(lmax)).astype(int)
        sx = (p[:, 0] - x0) * ppu
        sy = (yhi - p[:, 1]) * ppu
        C = np.zeros((H, W, 3))
        T = np.ones((H, W))
        idx = np.where(vis0)[0]
        order = idx[np.argsort(-p[idx, 2])]
        for i in order:
            r = rad[i]
            j0, j1 = max(0, int(sx[i]) - r), min(W, int(sx[i]) + r + 1)
            i0, i1 = max(0, int(sy[i]) - r), min(H, int(sy[i]) + r + 1)
            if j0 >= j1 or i0 >= i1:
                continue
            jj, ii = np.meshgrid(np.arange(j0, j1), np.arange(i0, i1))
            dx = jj - sx[i]
            dy = ii - sy[i]
            wgt = np.minimum(opa2[i] * np.exp(
                -0.5 * (i00[i] * dx ** 2 + 2 * i01[i] * dx * dy
                        + i11[i] * dy ** 2)), 0.99)
            wgt = np.where(wgt < 1 / 255, 0.0, wgt)
            Ts = T[i0:i1, j0:j1]
            C[i0:i1, j0:j1] += (Ts * wgt)[..., None] * rgb[i]
            T[i0:i1, j0:j1] = Ts * (1 - wgt)
        return C, 1 - T, sx, sy, p

    solidity = {}
    preview_png = None
    for yaw in VERIFY_YAWS:
        C, A, sx, sy, p = render(yaw)
        # solidity sampled at camera-facing surface splats above the collar
        fr = (~mask & (p[:, 2] > np.median(p[:, 2])) & (pos[:, 1] > fade_top)
              & (opa > 0.2))
        aj = np.clip(sx[fr].astype(int), 0, A.shape[1] - 1)
        ai = np.clip(sy[fr].astype(int), 0, A.shape[0] - 1)
        a = A[ai, aj]
        solidity[str(yaw)] = {
            "mean": float(a.mean()) if a.size else 0.0,
            "pctBelow09": float(100 * (a < 0.9).mean()) if a.size else 100.0,
            "samples": int(fr.sum()),
        }
        print(f"yaw {yaw:+d}: solidity at {fr.sum()} face samples: "
              f"mean {solidity[str(yaw)]['mean']:.4f}  "
              f"%<0.9 {solidity[str(yaw)]['pctBelow09']:.2f}")
        if yaw == 0:
            img = np.clip(C + (1 - A)[..., None] * sepia, 0, 1)
            buf = io.BytesIO()
            Image.fromarray((img * 255).astype(np.uint8)).save(buf, "PNG")
            preview_png = buf.getvalue()

    return out_zip.getvalue(), preview_png, solidity, counts


# ─── Orchestrator ──────────────────────────────────────────────────────
#
# retries=0 on purpose: the signed upload URLs are single-use and the
# callback token is bound to one attempt — a blind platform retry would
# double the GPU spend and then fail the upload anyway. If this dies
# without a callback, the row goes stale after 30 minutes and the UI
# offers Retry.


@app.function(image=cpu_image, timeout=3600, retries=0, memory=4096, cpu=2)
def orchestrate(payload: dict) -> None:
    import time

    import requests

    job = payload["job"]
    cb = payload["callback"]
    t0 = time.time()
    steps: dict = {}

    def post_callback(body: dict) -> bool:
        # Three attempts with backoff; total silence is survivable (the
        # row goes stale and Retry covers it), but not silently.
        merged = {
            "rowId": job["rowId"],
            "storagePath": payload["uploads"]["model"]["path"],
            "token": cb["token"],
            **body,
        }
        for attempt in range(3):
            try:
                r = requests.post(cb["url"], json=merged, timeout=30)
                if r.status_code < 500:
                    return True
                print(f"callback attempt {attempt}: HTTP {r.status_code}")
            except requests.RequestException as err:
                print(f"callback attempt {attempt}: {err}")
            time.sleep(2 * (2 ** attempt))
        print("callback: giving up after 3 attempts")
        return False

    def fail(code: str) -> None:
        print(f"orchestrate failed: {code}")
        post_callback({
            "status": "failed",
            "error": code,
            "metrics": {"durationS": round(time.time() - t0, 1), "steps": steps},
        })

    post_callback({"status": "processing"})

    # 1. Source photo, via the short-lived signed READ url the app minted.
    try:
        r = requests.get(payload["source"]["url"], timeout=60)
        r.raise_for_status()
        source_bytes = r.content
    except requests.RequestException as err:
        print(f"source download failed: {err}")
        return fail("source_download_failed")

    # 1b. Normalize before the GPU ever sees it. The spike's inputs were
    #     hand-prepped ~1280px crops; production hands us whatever the
    #     family uploaded — Laurentia's portrait arrived as a 3096×4128
    #     scan, and GFPGAN's face detector quietly finds nothing at that
    #     size (the first real no_face was exactly this). Downscale to a
    #     detector-friendly size and apply the EXIF rotation, because
    #     cv2.imdecode ignores the tag and a sideways face is invisible
    #     to the detector too.
    try:
        source_bytes = _normalize_source(source_bytes)
    except Exception as err:  # noqa: BLE001 — undecodable bytes
        print(f"source normalize failed: {err}")
        return fail("no_face")

    # 2. Restore. `no_face` is the one stage error with its own name —
    #    it travels as the exception message across the .remote boundary.
    t = time.time()
    try:
        restored = restore.remote(source_bytes)
    except Exception as err:  # noqa: BLE001 — remote errors arrive as generic
        print(f"restore failed: {err}")
        return fail("no_face" if "no_face" in str(err) else "pipeline_error")
    steps["restoreS"] = round(time.time() - t, 1)

    # 3. Colorize — unless the photo already carries real colour. The
    #    test is chroma SPREAD, not chroma amount: a sepia scan is
    #    saturated everywhere in one hue (Laurentia's measured 0.353
    #    mean saturation and sailed past the first cut of this check,
    #    coming out of the pipeline still brown), while genuine colour
    #    means many hues. std(Cb)+std(Cr) separates them cleanly —
    #    sepia ~12, neutral B&W ~5, real colour ~33 on the calibration
    #    photos — so above the threshold means "leave the colours alone".
    spread = _chroma_spread(restored)
    threshold = float(payload.get("options", {}).get("colorSkipThreshold", 20.0))
    colorize_skipped = spread >= threshold
    if colorize_skipped:
        print(f"colorize skipped: chroma spread {spread:.1f} >= {threshold}")
        colorized = restored
        steps["colorizeS"] = 0.0
    else:
        t = time.time()
        try:
            colorized = colorize.remote(restored)
        except Exception as err:  # noqa: BLE001
            print(f"colorize failed: {err}")
            return fail("pipeline_error")
        steps["colorizeS"] = round(time.time() - t, 1)

    # 4. LAM reconstruct.
    t = time.time()
    stem = f"{job['personId']}-{int(t0)}"
    try:
        results = reconstruct.remote(colorized, stem + ".png",
                                     motion=payload.get("options", {})
                                     .get("motion", "Look_In_My_Eyes"),
                                     oac=True)
    except Exception as err:  # noqa: BLE001
        print(f"reconstruct failed: {err}")
        return fail("pipeline_error")
    steps["lamS"] = round(time.time() - t, 1)
    zip_names = [k for k in results if k.endswith(".zip")]
    if not zip_names:
        print(f"reconstruct produced no OAC zip; files: {sorted(results)}")
        return fail("pipeline_error")

    # 5. Prune + verify in-process.
    t = time.time()
    try:
        pruned_zip, preview_png, solidity, counts = \
            _prune_and_verify(results[zip_names[0]])
    except Exception as err:  # noqa: BLE001
        print(f"prune failed: {err}")
        return fail("pipeline_error")
    steps["pruneS"] = round(time.time() - t, 1)

    metrics = {
        "durationS": round(time.time() - t0, 1),
        "colorizeSkipped": colorize_skipped,
        "chromaSpread": round(spread, 1),
        "solidity": solidity,
        "counts": counts,
        "steps": steps,
    }

    if any(s["mean"] < SOLIDITY_GATE for s in solidity.values()):
        print(f"quality gate refused the head: {solidity}")
        return fail_with_metrics("quality_gate", metrics, post_callback)

    # 6. Artifacts up, via the signed upload URLs — never a service key.
    if not _put_signed(payload["uploads"]["model"]["signedUrl"],
                       pruned_zip, "application/zip"):
        return fail_with_metrics("upload_failed", metrics, post_callback)
    if preview_png is not None:
        # The preview is a nicety; its failure must not fail the head.
        if not _put_signed(payload["uploads"]["preview"]["signedUrl"],
                           preview_png, "image/png"):
            print("preview upload failed; continuing without it")

    metrics["durationS"] = round(time.time() - t0, 1)
    post_callback({"status": "ready", "metrics": metrics})
    print(f"done in {metrics['durationS']}s: {metrics}")


def fail_with_metrics(code: str, metrics: dict, post_callback) -> None:
    print(f"orchestrate failed: {code}")
    post_callback({"status": "failed", "error": code, "metrics": metrics})


"""Long edge of the photo handed to GFPGAN. The spike validated 1280;
1600 keeps that regime with headroom, and restore's 2× upscale then
lands near LAM's own working resolution instead of at 25 megapixels."""
SOURCE_MAX_EDGE = 1600


def _normalize_source(image_bytes: bytes) -> bytes:
    import io

    from PIL import Image, ImageOps

    img = Image.open(io.BytesIO(image_bytes))
    img = ImageOps.exif_transpose(img)
    img = img.convert("RGB")
    if max(img.size) > SOURCE_MAX_EDGE:
        img.thumbnail((SOURCE_MAX_EDGE, SOURCE_MAX_EDGE), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=92)
    return buf.getvalue()


def _chroma_spread(image_bytes: bytes) -> float:
    """std(Cb) + std(Cr): near-zero for grey, small for a uniform sepia
    tint, large only when the image holds genuinely different hues."""
    import io

    import numpy as np
    from PIL import Image

    img = Image.open(io.BytesIO(image_bytes)).convert("YCbCr")
    a = np.asarray(img).astype(np.float64)
    return float(a[:, :, 1].std() + a[:, :, 2].std())


def _put_signed(signed_url: str, data: bytes, content_type: str) -> bool:
    import requests

    try:
        r = requests.put(signed_url, data=data,
                         headers={"content-type": content_type}, timeout=180)
        if r.status_code >= 300:
            print(f"upload PUT: HTTP {r.status_code} {r.text[:300]}")
            return False
        return True
    except requests.RequestException as err:
        print(f"upload PUT failed: {err}")
        return False


# ─── The deployed entry point ──────────────────────────────────────────


def _payload_ok(p) -> bool:
    try:
        job = p["job"]
        cb_url = p["callback"]["url"]
        cb_local = cb_url.startswith("http://localhost") or \
            cb_url.startswith("http://127.0.0.1")
        return (
            isinstance(job["rowId"], str) and len(job["rowId"]) == 36
            and isinstance(job["treeId"], str) and len(job["treeId"]) == 36
            and isinstance(job["personId"], str) and len(job["personId"]) == 36
            and isinstance(p["source"]["url"], str)
            and p["source"]["url"].startswith("https://")
            and isinstance(p["uploads"]["model"]["signedUrl"], str)
            and isinstance(p["uploads"]["model"]["path"], str)
            and isinstance(p["uploads"]["preview"]["signedUrl"], str)
            and isinstance(p["uploads"]["preview"]["path"], str)
            and (cb_url.startswith("https://") or cb_local)
            and isinstance(p["callback"]["token"], str)
            and len(p["callback"]["token"]) >= 32
        )
    except (KeyError, TypeError):
        return False


@app.function(image=web_image,
              secrets=[modal.Secret.from_name("familytree-model3d")])
@modal.fastapi_endpoint(method="POST")
async def trigger(payload: dict, request: Request):
    """The app's only door: bearer-gated, sanity-checked, then .spawn().

    Returns 202 with the spawned call id — never waits. The app stores
    the id as prediction_id; progress travels back over the callback.
    """
    import hmac as _hmac

    expected = f"Bearer {os.environ['MODEL3D_ENDPOINT_TOKEN']}"
    got = request.headers.get("authorization", "")
    if not _hmac.compare_digest(got, expected):
        return JSONResponse(status_code=401, content={"ok": False, "error": "unauthorized"})

    if not _payload_ok(payload):
        return JSONResponse(status_code=400, content={"ok": False, "error": "bad_payload"})

    call = orchestrate.spawn(payload)
    return JSONResponse(status_code=202, content={"ok": True, "callId": call.object_id})
