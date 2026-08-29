"""Headless single-image LAM run: FLAME tracking -> reconstruction -> rendered
video (+ optional OpenAvatarChat ZIP for the web renderer).

Mirrors core_fn in app_lam.py at aigc3d/LAM commit 3395736, minus gradio.
Driven entirely by env vars so it can run under subprocess from Modal:

  LAM_INPUT    path to the input image (basename becomes the artifact id)
  LAM_MOTION   motion name under assets/sample_motion/export (default Look_In_My_Eyes)
  LAM_OUT      output directory (default /tmp/lam_out)
  LAM_OAC      "1" to export the OpenAvatarChat ZIP via Blender (default 1)
  LAM_BLENDER  blender executable (default /opt/blender-dist/blender)

Must run with cwd = the LAM repo root.
"""
import os
import sys
import shutil
import traceback

os.environ.setdefault("NUMBA_THREADING_LAYER", "omp")
os.environ.update({
    "APP_ENABLED": "1",
    "APP_MODEL_NAME": "./model_zoo/lam_models/releases/lam/lam-20k/step_045500/",
    "APP_INFER": "./configs/inference/lam-20k-8gpu.yaml",
    "APP_TYPE": "infer.lam",
})

INPUT = os.environ["LAM_INPUT"]
MOTION = os.environ.get("LAM_MOTION", "Look_In_My_Eyes")
OUT = os.environ.get("LAM_OUT", "/tmp/lam_out")
OAC = os.environ.get("LAM_OAC", "1") == "1"
BLENDER = os.environ.get("LAM_BLENDER", "/opt/blender-dist/blender")

# parse_configs reads --blender_path from argv; give it ours.
sys.argv = ["lam_driver.py", "--blender_path", BLENDER]

import numpy as np  # noqa: E402
import torch  # noqa: E402
from PIL import Image  # noqa: E402

from app_lam import parse_configs, _build_model, save_images2video, add_audio_to_video  # noqa: E402
from tools.flame_tracking_single_image import FlameTrackingSingleImage  # noqa: E402
from lam.runners.infer.head_utils import prepare_motion_seqs, preprocess_image  # noqa: E402


def main() -> None:
    os.makedirs(OUT, exist_ok=True)

    cfg, _ = parse_configs()
    lam = _build_model(cfg)
    lam.to("cuda")
    lam.eval()

    flametracking = FlameTrackingSingleImage(
        output_dir="output/tracking",
        alignment_model_path="./model_zoo/flame_tracking_models/68_keypoints_model.pkl",
        vgghead_model_path="./model_zoo/flame_tracking_models/vgghead/vgg_heads_l.trcd",
        human_matting_path="./model_zoo/flame_tracking_models/matting/stylematte_synth.pt",
        facebox_model_path="./model_zoo/flame_tracking_models/FaceBoxesV2.pth",
        detect_iris_landmarks=False,
    )

    base_iid = os.path.basename(INPUT).split(".")[0]
    base_vid = MOTION
    flame_params_dir = os.path.join("./assets/sample_motion/export", base_vid, "flame_param")
    assert os.path.isdir(flame_params_dir), f"motion not found: {flame_params_dir}"

    image_raw = os.path.join(OUT, "raw.png")
    with Image.open(INPUT).convert("RGB") as img:
        img.save(image_raw)

    dump_video_path = os.path.join(OUT, "output.mp4")
    dump_image_path = os.path.join(OUT, "output.png")
    dump_tmp_dir = OUT

    motion_img_need_mask = cfg.get("motion_img_need_mask", False)
    vis_motion = cfg.get("vis_motion", False)

    # segmentation + FLAME parameter estimation
    assert flametracking.preprocess(image_raw) == 0, "flametracking preprocess failed!"
    assert flametracking.optimize() == 0, "flametracking optimize failed!"
    return_code, output_dir = flametracking.export()
    assert return_code == 0, "flametracking export failed!"

    image_path = os.path.join(output_dir, "images/00000_00.png")
    mask_path = os.path.join(output_dir, "fg_masks/00000_00.png")
    print("image_path:", image_path, "\nmask_path:", mask_path)

    aspect_standard = 1.0 / 1.0
    source_size = cfg.source_size
    render_size = cfg.render_size
    render_fps = 30

    image, _, _, shape_param = preprocess_image(
        image_path, mask_path=mask_path, intr=None, pad_ratio=0, bg_color=1.0,
        max_tgt_size=None, aspect_standard=aspect_standard, enlarge_ratio=[1.0, 1.0],
        render_tgt_size=source_size, multiply=14, need_mask=True, get_shape_param=True,
    )

    vis_ref_img = (image[0].permute(1, 2, 0).cpu().detach().numpy() * 255).astype(np.uint8)
    Image.fromarray(vis_ref_img).save(dump_image_path)

    src = image_path.split("/")[-3]
    src_driven = [src, base_vid]
    motion_seq = prepare_motion_seqs(
        flame_params_dir, None, save_root=dump_tmp_dir, fps=render_fps,
        bg_color=1.0, aspect_standard=aspect_standard, enlarge_ratio=[1.0, 1, 0],
        render_image_res=render_size, multiply=16,
        need_mask=motion_img_need_mask, vis_motion=vis_motion,
        shape_param=shape_param, test_sample=False, cross_id=False, src_driven=src_driven,
    )

    motion_seq["flame_params"]["betas"] = shape_param.unsqueeze(0)
    device, dtype = "cuda", torch.float32
    print("start to inference...................")
    with torch.no_grad():
        res = lam.infer_single_view(
            image.unsqueeze(0).to(device, dtype), None, None,
            render_c2ws=motion_seq["render_c2ws"].to(device),
            render_intrs=motion_seq["render_intrs"].to(device),
            render_bg_colors=motion_seq["render_bg_colors"].to(device),
            flame_params={k: v.to(device) for k, v in motion_seq["flame_params"].items()},
        )

    zip_result = ""
    if OAC:
        try:
            from pathlib import Path
            import patoolib
            from tools.generateARKITGLBWithBlender import generate_glb

            oac_dir = os.path.join("./output/open_avatar_chat", base_iid)
            saved_head_path = lam.renderer.flame_model.save_shaped_mesh(
                shape_param.unsqueeze(0).cuda(), fd=oac_dir)
            res["cano_gs_lst"][0].save_ply(
                os.path.join(oac_dir, "offset.ply"), rgb2sh=False, offset2xyz=True)
            generate_glb(
                input_mesh=Path(saved_head_path),
                template_fbx=Path("./assets/sample_oac/template_file.fbx"),
                output_glb=Path(os.path.join(oac_dir, "skin.glb")),
                blender_exec=Path(cfg.blender_path),
            )
            shutil.copy(src="./assets/sample_oac/animation.glb",
                        dst=os.path.join(oac_dir, "animation.glb"))
            os.remove(saved_head_path)

            # Blender exits 0 even when its script never ran; trust files, not
            # return codes. The web renderer needs all four.
            for req in ("offset.ply", "skin.glb", "vertex_order.json", "animation.glb"):
                req_path = os.path.join(oac_dir, req)
                assert os.path.exists(req_path), f"OAC artifact missing: {req_path}"

            output_zip_path = os.path.join("./output/open_avatar_chat", base_iid + ".zip")
            if os.path.exists(output_zip_path):
                os.remove(output_zip_path)
            # Resolve BEFORE chdir -- upstream resolves after, which doubles
            # the relative path and makes zip fail with status 15.
            output_zip_abs = os.path.abspath(output_zip_path)
            original_cwd = os.getcwd()
            os.chdir(os.path.dirname(oac_dir))
            try:
                patoolib.create_archive(
                    archive=output_zip_abs,
                    filenames=[os.path.basename(oac_dir)],
                    verbosity=-1,
                    program="zip",
                )
            finally:
                os.chdir(original_cwd)
            shutil.copy(output_zip_abs, os.path.join(OUT, base_iid + ".zip"))
            zip_result = os.path.join(OUT, base_iid + ".zip")
            print("OAC zip written:", zip_result)
        except Exception:
            print("!! OAC export failed (video still usable):")
            traceback.print_exc()

    rgb = res["comp_rgb"].detach().cpu().numpy()  # [Nv, H, W, 3], 0-1
    mask = res["comp_mask"].detach().cpu().numpy()
    mask[mask < 0.5] = 0.0
    rgb = rgb * mask + (1 - mask) * 1
    rgb = (np.clip(rgb, 0, 1.0) * 255).astype(np.uint8)

    save_images2video(rgb, dump_video_path, render_fps)
    audio_path = os.path.join("./assets/sample_motion/export", base_vid, base_vid + ".wav")
    if os.path.exists(audio_path):
        final_video = dump_video_path.replace(".mp4", "_audio.mp4")
        add_audio_to_video(dump_video_path, final_video, audio_path)
    else:
        final_video = dump_video_path
    print("DONE video:", final_video, "zip:", zip_result or "(none)")


if __name__ == "__main__":
    main()
