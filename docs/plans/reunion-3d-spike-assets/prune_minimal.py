"""v16 -- the final recipe, and it is almost nothing.

Two discoveries killed the 13-version surgery saga:
  1. pos = verts + off (IDENTITY). The vertex_order permutation used by
     every earlier script scrambled geometry, so v2-v13's rules muted
     semi-random splats -- punching the very "transparency" holes we then
     fought. (pairing-test.png is the proof: identity draws a crisp head.)
  2. The ~83 "far floaters" (>4.5cm off-mesh, head zone) are LOAD-BEARING:
     LAM's bright finishing layer over the forehead, view-consistent to
     +-45 deg. Muting them WAS the forehead cloud (mute-matrix.png).

So v16 mutes only true islands and the below-fade floor, applies the
approved bust vignette, and leaves LAM's model alone.

Usage: python prune_v16.py <artifact_dir> <out_name>
"""
import shutil
import subprocess
import sys

import numpy as np
import trimesh
from plyfile import PlyData
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

BASE = sys.argv[1].rstrip("/")
OUT_NAME = sys.argv[2]

ply = PlyData.read(f"{BASE}/offset.ply")
v = ply["vertex"]
n = v.count
off = np.stack([v["x"], v["y"], v["z"]], 1).astype(np.float64)
opa = 1 / (1 + np.exp(-np.asarray(v["opacity"], dtype=np.float64)))
rgb = np.clip(np.stack([v["f_dc_0"], v["f_dc_1"], v["f_dc_2"]], 1)
              .astype(np.float64), 0, 1)
q = np.stack([v["rot_0"], v["rot_1"], v["rot_2"], v["rot_3"]], 1).astype(np.float64)
q /= np.linalg.norm(q, axis=1, keepdims=True)
verts = next(iter(trimesh.load(f"{BASE}/skin.glb").geometry.values())).vertices
pos = verts + off  # identity pairing -- validated
medp = np.median(pos, 0)
# Anchor the bust vignette to the MESH bottom, not the splat median --
# FLAME packs most vertices in the face, so median-y sits at eye level
# and a median-anchored fade swallows the whole suit (the v16 bug).
vy_min = verts[:, 1].min()
FADE_TOP = vy_min + 0.06
FADE_LEN = 0.05

# true disconnected islands only
tree = cKDTree(pos)
pairs = tree.query_pairs(0.012, output_type="ndarray")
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
    if sizes[c] < 0.05 * n and main_tree.query(pos[idx], k=1)[0].min() > 0.02:
        mask[idx] = True
# below the visible end of the bust fade nothing should linger
floorm = (pos[:, 1] < FADE_TOP - 0.065) & ~mask
print(f"islands muted: {mask.sum()}, floor: {floorm.sum()}")
mask |= floorm

# portrait bust fade (the approved vignette bottom edge)
opac = np.asarray(v["opacity"], dtype=np.float32).copy()
t = np.clip((FADE_TOP - pos[:, 1]) / FADE_LEN, 0.0, 1.0)
fade = 1.0 - t
apply = (t > 0) & ~mask
cur = 1 / (1 + np.exp(-opac[apply].astype(np.float64)))
new = np.clip(cur * np.maximum(fade[apply], 0.02), 1e-5, 1 - 1e-5)
opac[apply] = np.log(new / (1 - new)).astype(np.float32)
opac[mask] = -12.0
v["opacity"] = opac
shrink = np.zeros(n, dtype=np.float32)
shrink[apply] = np.log(np.maximum(fade[apply], 0.25)).astype(np.float32)
for k3, s3 in enumerate(("scale_0", "scale_1", "scale_2")):
    sc = np.asarray(v[s3], dtype=np.float32).copy()
    sc += shrink
    sc[mask] = -12.0
    v[s3] = sc
print(f"bust fade on {apply.sum()} splats; muted total {mask.sum()} of {n}")

outdir = f"{BASE}/../{OUT_NAME}"
shutil.rmtree(outdir, ignore_errors=True)
shutil.copytree(BASE, outdir)
ply.write(f"{outdir}/offset.ply")
subprocess.run(["zip", "-r", "-q", f"../{OUT_NAME}.zip", OUT_NAME],
               cwd=f"{BASE}/..", check=True)
print(f"wrote {outdir}.zip")

# ---- verification: validated anisotropic yaw sweep + solidity metric ----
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
SEPIA = np.array([0.227, 0.184, 0.149])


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


fig, axes = plt.subplots(1, 5, figsize=(25, 7))
for ax, yaw in zip(axes, (-43, -21, 0, 21, 43)):
    C, A, sx, sy, p = render(yaw)
    ax.imshow(np.clip(C + (1 - A)[..., None] * SEPIA, 0, 1))
    ax.set_title(f"v16 yaw {yaw}")
    ax.axis("off")
    # solidity sampled at camera-facing surface splats above the collar
    fr = (~mask & (p[:, 2] > np.median(p[:, 2])) & (pos[:, 1] > FADE_TOP)
          & (opa > 0.2))
    aj = np.clip(sx[fr].astype(int), 0, A.shape[1] - 1)
    ai = np.clip(sy[fr].astype(int), 0, A.shape[0] - 1)
    a = A[ai, aj]
    print(f"yaw {yaw:+d}: solidity at {fr.sum()} face samples: "
          f"mean {a.mean():.4f}  %<0.9 {100 * (a < 0.9).mean():.2f}")
fig.savefig(f"{BASE}/../diag-v16-yaw.png", dpi=95, bbox_inches="tight")
print(f"wrote {BASE}/../diag-v16-yaw.png")
