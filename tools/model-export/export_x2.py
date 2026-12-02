"""Reproduce and parity-gate the local, unpublished RealESRGAN x2plus candidate.

Quality gate 2026-12-02 (12 fixtures, 2x bicubic down then up, against the shipped
x4plus followed by Lanczos 2x down): 4.1x faster (1.96 s vs 8.01 s mean, CPU) but
1.0 dB lower PSNR, softer skin texture and haloed grass. Not shipped; kept so the
candidate can be re-evaluated against a better baseline later.
"""

import argparse
from datetime import datetime, timezone
import importlib.metadata
import json
from pathlib import Path
import platform

import numpy as np
import onnx
import onnxruntime as ort
import torch

from export import DEFAULT_OUT, LICENSE_COMMIT, BASICSR_COMMIT, LICENSE_URL, fetch, sha256
from rrdbnet_x2 import RRDBNetX2

WEIGHTS_URL = "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.1/RealESRGAN_x2plus.pth"
# Pinned after first download of the v0.2.1 release asset.
WEIGHTS_SHA256 = "49fafd45f8fd7aa8d31ab2a22d14d91b536c34494a5cfe31eb5d89c2fa266abb"



def parity(model, path, sizes):
    session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    rng, rows = np.random.default_rng(20260915), []
    with torch.inference_mode():
        for height, width in sizes:
            array = rng.random((1, 3, height, width), dtype=np.float32)
            expected = model(torch.from_numpy(array)).numpy()
            actual = session.run(["output"], {"input": array})[0]
            if actual.shape != (1, 3, height * 2, width * 2) or not np.isfinite(actual).all():
                raise ValueError("Invalid ONNX output")
            np.testing.assert_allclose(actual, expected, rtol=2e-3, atol=2e-4)
            difference = np.abs(expected - actual)
            rows.append({"input_shape": list(array.shape), "max_abs_error": float(difference.max()),
                         "mean_abs_error": float(difference.mean()), "passed": True})
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()
    args.output_dir.mkdir(parents=True, exist_ok=True)
    weights = args.output_dir / "RealESRGAN_x2plus.pth"
    fetch(WEIGHTS_URL, weights, WEIGHTS_SHA256)
    license_path = args.output_dir / "LICENSE.Real-ESRGAN.txt"
    fetch(LICENSE_URL, license_path)
    torch.set_num_threads(4)
    model = RRDBNetX2().eval()
    model.load_state_dict(torch.load(weights, map_location="cpu", weights_only=True)["params_ema"], strict=True)
    artifact = args.output_dir / "realesrgan-x2plus-fp32.onnx"
    staging = args.output_dir / "realesrgan-x2plus-fp32.staging.onnx"
    with torch.inference_mode():
        torch.onnx.export(model, torch.zeros(1, 3, 16, 16), str(staging), input_names=["input"], output_names=["output"],
                          dynamic_axes={"input": {2: "height", 3: "width"}, "output": {2: "height_x2", 3: "width_x2"}},
                          opset_version=17, dynamo=False, export_params=True)
    onnx.checker.check_model(str(staging), full_check=True)
    # Even sizes only: pixel_unshuffle needs them, and the engine pads tiles to even sizes.
    checks = parity(model, staging, sizes=[(8, 8), (12, 18), (24, 20), (32, 40)])
    staging.replace(artifact)
    provenance = {
        "created_at": datetime.now(timezone.utc).isoformat(), "weights_url": WEIGHTS_URL,
        "weights_sha256": sha256(weights), "weights_size_bytes": weights.stat().st_size, "source_release": "v0.2.1",
        "license_commit": LICENSE_COMMIT, "basicsr_commit": BASICSR_COMMIT,
        "architecture_sha256": sha256(Path(__file__).with_name("rrdbnet_x2.py")), "export_script_sha256": sha256(Path(__file__)),
        "uv_lock_sha256": sha256(Path(__file__).with_name("uv.lock")), "license_sha256": sha256(license_path), "license_url": LICENSE_URL,
        "platform": platform.platform(), "python": platform.python_version(),
        "packages": {name: importlib.metadata.version(name) for name in ("torch", "onnx", "onnxruntime", "numpy")},
        "graph": {"opset": 17, "dtype": "float32", "layout": "NCHW", "batch": 1, "channels": "RGB", "input_range": [0, 1],
                  "output": "raw; clip 0..1 before uint8", "scale": 2, "input_multiple": 2},
        "parity": {"provider": "CPUExecutionProvider", "rtol": 2e-3, "atol": 2e-4, "cases": checks},
        "artifact": {"filename": artifact.name, "size_bytes": artifact.stat().st_size, "sha256": sha256(artifact)},
    }
    (args.output_dir / "x2plus-export-provenance.json").write_text(json.dumps(provenance, indent=2) + "\n")
    print(f"PARITY PASSED: {artifact}\nweights sha256 {provenance['weights_sha256']}", flush=True)


if __name__ == "__main__":
    main()
