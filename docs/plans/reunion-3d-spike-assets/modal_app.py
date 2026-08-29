"""Weerzien Phase E spike: LAM (one photo -> animatable 3D gaussian head) on Modal.

Build: everything (deps, CUDA extensions, weights, Blender, FBX SDK) bakes into
the image in Modal's cloud -- no local Docker, no local GPU. The GPU function
runs lam_driver.py (a headless copy of app_lam.py's core_fn) and returns the
rendered video, the processed reference image, and the OpenAvatarChat ZIP that
gaussian-splat-renderer-for-lam consumes.

Usage:
  modal run modal_app.py --input photos/dick-portrait.jpg
  modal run modal_app.py --input photos/dick-portrait.jpg --motion Look_In_My_Eyes
"""
import os
import pathlib

import modal

LAM_SHA = "339573649dd93df4cba8093a964e85a80d1b61f3"
# T4 (sm_75) is the target GPU; 8.6/8.9 cover A10/L4 if we have to escalate.
ARCHS = "7.5;8.6;8.9+PTX"
ALIYUN = "https://virutalbuy-public.oss-cn-hangzhou.aliyuncs.com/share/aigc3d/data/LAM"

image = (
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
    # The four CUDA/git extensions are installed separately below (prebuilt
    # pytorch3d wheel; arch-pinned source builds for the rest).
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

app = modal.App("lam-spike", image=image)

# The local network here drops long connections; results are therefore ALSO
# persisted to this volume so a detached run survives a client disconnect and
# the files can be pulled afterwards with `modal volume get`.
out_volume = modal.Volume.from_name("lam-spike-out", create_if_missing=True)


@app.function(gpu="T4", timeout=3600, memory=32768, cpu=8,
              volumes={"/vol": out_volume})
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


@app.function(timeout=600)
def blender_check() -> str:
    """CPU-only probe: does the glTF export call in tools/convertFBX2GLB.py
    actually work in this Blender, and what does it print when it doesn't?"""
    import subprocess

    out = []

    def run(cmd):
        p = subprocess.run(cmd, cwd="/opt/LAM", capture_output=True, text=True)
        out.append(f"$ {' '.join(cmd)}\nrc={p.returncode}\n--- stdout\n{p.stdout}\n--- stderr\n{p.stderr}")

    run(["/opt/blender-dist/blender", "--version"])
    run([
        "/opt/blender-dist/blender", "--background", "--python-expr",
        "import bpy; print('BLVER', bpy.app.version_string); "
        "bpy.ops.export_scene.gltf(filepath='/tmp/t.glb', export_format='GLB', "
        "export_skins=True, export_texcoords=False, export_normals=False, "
        "export_colors=False); print('EXPORT-OK')",
    ])
    run(["/opt/blender-dist/blender", "--background", "--python",
         "tools/convertFBX2GLB.py", "--", "assets/sample_oac/template_file.fbx",
         "/tmp/probe_skin.glb"])
    run(["ls", "-la", "/tmp"])
    report = "\n\n".join(out)
    print(report)
    return report


@app.local_entrypoint()
def main(input: str, motion: str = "Look_In_My_Eyes", oac: bool = True,
         out: str = "outputs"):
    src = pathlib.Path(input)
    name = src.stem.replace(" ", "_") + ".png"
    results = reconstruct.remote(src.read_bytes(), name, motion=motion, oac=oac)
    dest = pathlib.Path(out) / src.stem
    dest.mkdir(parents=True, exist_ok=True)
    for fname, data in results.items():
        if fname == "__log__":
            (dest / "run.log").write_bytes(data)
            continue
        (dest / fname).write_bytes(data)
        print(f"wrote {dest / fname} ({len(data)} bytes)")
