"""Mute detached splat islands in a LAM offset.ply.

Builds a radius graph over composed positions (rig vertex + offset),
finds connected components, keeps the main body, and mutes components
that are both small and separated from the main body by a real gap.
Point count/order preserved (the FLAME rig depends on it) -- outliers
just become invisible.

Usage: python prune_components.py <artifact_dir> <out_dir_name> [eps] [gap]
"""
import json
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
EPS = float(sys.argv[3]) if len(sys.argv) > 3 else 0.012
GAP = float(sys.argv[4]) if len(sys.argv) > 4 else 0.02

ply = PlyData.read(f"{BASE}/offset.ply")
v = ply["vertex"]
off = np.stack([v["x"], v["y"], v["z"]], axis=1).astype(np.float64)
opa = 1 / (1 + np.exp(-np.asarray(v["opacity"], dtype=np.float64)))

vo = np.array(json.load(open(f"{BASE}/vertex_order.json")), dtype=np.int64)
inv = np.empty_like(vo)
inv[vo] = np.arange(len(vo))
verts = next(iter(trimesh.load(f"{BASE}/skin.glb").geometry.values())).vertices
pos = verts[inv] + off  # pairing B, validated in compose_analyze.py

tree = cKDTree(pos)
pairs = tree.query_pairs(EPS, output_type="ndarray")
n = len(pos)
adj = csr_matrix((np.ones(len(pairs)), (pairs[:, 0], pairs[:, 1])), shape=(n, n))
ncomp, labels = connected_components(adj, directed=False)
sizes = np.bincount(labels)
main = sizes.argmax()
print(f"components: {ncomp}, main size: {sizes[main]}, "
      f"others: {sorted(sizes[sizes != sizes[main]], reverse=True)[:10]}")

main_tree = cKDTree(pos[labels == main])
mask = np.zeros(n, dtype=bool)
for c in range(ncomp):
    if c == main:
        continue
    idx = labels == c
    gap_d = main_tree.query(pos[idx], k=1)[0].min()
    small = sizes[c] < 0.05 * n
    if small and gap_d > GAP:
        mask[idx] = True

# Head-zone floaters are NOT junk: LAM builds face coverage as a layered
# alpha shell floating in front of the skin (on-surface splats average
# opacity ~0.08 -- muting the shell made the forehead transparent, the
# v7 bug). Instead CLAMP the shell onto the skin: same frontal coverage,
# no smear trail hanging in space at side angles.
CLAMP_D = 0.015
Y_COLLAR = np.median(pos[:, 1]) - 0.08
vert_tree = cKDTree(verts)
d_mesh, d_idx = vert_tree.query(pos, k=1)
shell = (d_mesh > CLAMP_D) & (pos[:, 1] > Y_COLLAR) & ~mask
dirs_all = np.zeros_like(pos)
dirs_all[shell] = pos[shell] - verts[d_idx[shell]]
norms = np.linalg.norm(dirs_all[shell], axis=1, keepdims=True)
dirs_all[shell] /= norms
# Only floaters IN FRONT of the face are coverage (they sit in the view
# ray); lateral/rear floaters never were, and clamped onto the silhouette
# they turn into smudges beside the ears (the v8 bug). Mute those.
frontal = shell & (dirs_all[:, 2] > 0.25)
lateral = shell & ~frontal
delta = dirs_all[frontal] * (d_mesh[frontal] - CLAMP_D)[:, None]
off[frontal] -= delta
pos[frontal] -= delta
d_mesh[frontal] = CLAMP_D
mask |= lateral
v["x"] = off[:, 0].astype(np.float32)
v["y"] = off[:, 1].astype(np.float32)
v["z"] = off[:, 2].astype(np.float32)
print(f"gap rule: {(mask & ~lateral).sum()}  shell clamped: {frontal.sum()}"
      f"  lateral floaters muted: {lateral.sum()}")

# Below the collar the suit is real but the rig is not: some slack, but the
# blob field past 4.5cm is junk (the bust fade below softens the boundary).
junk_low = (d_mesh > 0.045) & (pos[:, 1] <= Y_COLLAR)
print(f"below-collar junk (> 0.045): {junk_low.sum()}")
mask |= junk_low

# Hard floor: below the fade there is nothing worth keeping.
floor = pos[:, 1] < Y_COLLAR - 0.075
print(f"below-floor: {(floor & ~mask).sum()}")
mask |= floor

# Forehead smudge: dark splats over pale skin. The veil is GREY
# (desaturated) while brows/hair are warm brown, so color separates them:
# in the face box, mute what is both dark and not warm.
medp = np.median(pos, 0)
rgb = np.stack([v["f_dc_0"], v["f_dc_1"], v["f_dc_2"]], 1).astype(np.float64)
bright = rgb.mean(1)
warmth = rgb[:, 0] - rgb[:, 2]  # r - b: skin/brow high, grey veil ~0
smudge = ((pos[:, 1] > medp[1] + 0.041) & (pos[:, 1] < medp[1] + 0.084)
          & (np.abs(pos[:, 0] - medp[0]) < 0.09) & (pos[:, 2] > medp[2])
          & (bright < 0.55) & (warmth < 0.06))
print(f"forehead grey veil: {(smudge & ~mask).sum()}")
mask |= smudge

# Blob killer: a big soft splat floating off the surface reads as an ink
# blot no matter where it is. Size = exp(max log-scale).
size = np.exp(np.stack([v["scale_0"], v["scale_1"], v["scale_2"]], 1)
              .astype(np.float64).max(1))
blob = (size > 0.006) & (d_mesh > 0.03)
print(f"oversized off-surface blobs: {(blob & ~mask).sum()}")
mask |= blob

print(f"muting {mask.sum()} splats total")

fig, axes = plt.subplots(1, 3, figsize=(18, 7))
vis = opa > 0.05
for ax, (title, i, j) in zip(axes, [("front x/y", 0, 1), ("side z/y", 2, 1),
                                    ("top x/z", 0, 2)]):
    ax.scatter(pos[vis & ~mask, i], pos[vis & ~mask, j], s=0.3, c="#777", linewidths=0)
    ax.scatter(pos[vis & mask, i], pos[vis & mask, j], s=2.0, c="red", linewidths=0)
    ax.set_title(f"{title} (red = muted)")
    ax.set_aspect("equal")
fig.savefig(f"{BASE}/../prune-check.png", dpi=90, bbox_inches="tight")

opac = np.asarray(v["opacity"], dtype=np.float32).copy()

# Mild coverage boost in the head zone: o' = 1-(1-o)^1.5 firms the skin
# against background bleed without hardening soft edges outright.
cov = (pos[:, 1] > Y_COLLAR) & ~mask
oo = 1 / (1 + np.exp(-opac[cov].astype(np.float64)))
oo = np.clip(1 - (1 - oo) ** 1.5, 1e-5, 1 - 1e-5)
opac[cov] = np.log(oo / (1 - oo)).astype(np.float32)
print(f"coverage boost on {cov.sum()} head-zone splats")

opac[mask] = -12.0

# Portrait-bust fade: instead of a ragged transparent lower edge, taper
# opacity smoothly below the collar so the bust ends like a vignette.
FADE_TOP = Y_COLLAR
FADE_LEN = 0.06
t = np.clip((FADE_TOP - pos[:, 1]) / FADE_LEN, 0.0, 1.0)
fade = 1.0 - t
apply = (t > 0) & ~mask
cur = 1 / (1 + np.exp(-opac[apply].astype(np.float64)))
new = np.clip(cur * np.maximum(fade[apply], 0.02), 1e-5, 1 - 1e-5)
opac[apply] = np.log(new / (1 - new)).astype(np.float32)
print(f"bust fade applied to {apply.sum()} splats below y={FADE_TOP:.3f}")

v["opacity"] = opac
# In the fade zone also shrink the splats (log-scale += log(fade)), so the
# big soft bottom-edge splats dissolve instead of lingering as ghosts.
shrink = np.zeros(len(t), dtype=np.float32)
shrink[apply] = np.log(np.maximum(fade[apply], 0.25)).astype(np.float32)
for s in ("scale_0", "scale_1", "scale_2"):
    sc = np.asarray(v[s], dtype=np.float32).copy()
    sc += shrink
    sc[mask] = -12.0
    v[s] = sc

outdir = f"{BASE}/../{OUT_NAME}"
shutil.rmtree(outdir, ignore_errors=True)
shutil.copytree(BASE, outdir)
ply.write(f"{outdir}/offset.ply")
zip_path = f"{outdir}.zip"
subprocess.run(["zip", "-r", "-q", f"../{OUT_NAME}.zip", OUT_NAME],
               cwd=f"{BASE}/..", check=True)
print(f"wrote {zip_path}")
