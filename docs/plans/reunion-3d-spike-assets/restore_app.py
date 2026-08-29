"""Tier-B preconditioning: GFPGAN face restoration on Modal (separate image
from the LAM app -- basicsr needs an older torchvision than LAM uses).

Usage: modal run restore_app.py --input photos/dick-portrait-1280.jpg
Writes <stem>-restored.jpg next to the input.
"""
import pathlib

import modal

image = (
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

app = modal.App("lam-spike-restore", image=image)


@app.function(gpu="T4", timeout=900)
def restore(image_bytes: bytes, upscale: int = 2, weight: float = 0.5) -> bytes:
    import cv2
    import numpy as np
    from gfpgan import GFPGANer

    arr = np.frombuffer(image_bytes, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    restorer = GFPGANer(model_path="/opt/weights/GFPGANv1.4.pth", upscale=upscale,
                        arch="clean", channel_multiplier=2, bg_upsampler=None)
    _, _, restored = restorer.enhance(
        img, has_aligned=False, only_center_face=True, paste_back=True,
        weight=weight)
    ok, buf = cv2.imencode(".jpg", restored, [cv2.IMWRITE_JPEG_QUALITY, 95])
    assert ok
    return buf.tobytes()


@app.local_entrypoint()
def main(input: str, upscale: int = 2, weight: float = 0.5):
    src = pathlib.Path(input)
    out = src.with_name(src.stem + "-restored.jpg")
    out.write_bytes(restore.remote(src.read_bytes(), upscale=upscale, weight=weight))
    print(f"wrote {out}")
