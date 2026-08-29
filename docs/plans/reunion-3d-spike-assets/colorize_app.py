"""DDColor colorization on Modal -- same model family as the app's Phase D,
self-hosted so no Replicate account is needed.

Usage: modal run colorize_app.py --input photos/dick-portrait-cleaninput.jpg
Writes <stem>-color.jpg next to the input.
"""
import pathlib

import modal

image = (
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

app = modal.App("lam-spike-colorize", image=image)


@app.function(gpu="T4", timeout=1200)
def colorize(image_bytes: bytes, input_size: int = 512) -> bytes:
    import glob
    import os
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
        cwd="/opt/DDColor", env={**os.environ, "PYTHONPATH": "/opt/DDColor"},
        capture_output=True, text=True,
    )
    print(proc.stdout[-4000:])
    print(proc.stderr[-4000:])
    if proc.returncode != 0:
        raise RuntimeError(f"infer.py failed with {proc.returncode}")
    outs = glob.glob(str(outdir / "*"))
    assert outs, "no colorized output produced"
    return pl.Path(outs[0]).read_bytes()


@app.local_entrypoint()
def main(input: str):
    src = pathlib.Path(input)
    out = src.with_name(src.stem + "-color.jpg")
    out.write_bytes(colorize.remote(src.read_bytes()))
    print(f"wrote {out}")
