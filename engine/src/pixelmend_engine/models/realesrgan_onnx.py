"""RealESRGAN RGB inference with cancellable, overlapping tiles stitched in memory."""

from pathlib import Path
from threading import Event

import numpy as np
import onnxruntime as ort

from ..execution_profile import quiet_threads
from PIL import Image

from ..policy import POLICY, ResourceLimitError, validate_dimensions
from ..inference_evidence import InferenceEvidence


class InferenceCancelled(Exception):
    """Native calls finish, but no further tiles or results are published."""


def check_cancel(cancel_event):
    if cancel_event is not None and cancel_event.is_set():
        raise InferenceCancelled()


def tile_starts(length, size, overlap):
    """Anchor the last tile to the edge without gaps or tiny trailing tiles."""
    if length <= size:
        return [0]
    starts = list(range(0, length - size + 1, size - overlap))
    if starts[-1] != length - size:
        starts.append(length - size)
    return starts


def axis_weight(length, start, total, overlap):
    """Positive feather weights make every covered output pixel normalizable."""
    weight = np.ones(length, dtype=np.float32)
    fade = min(overlap, length)
    if start > 0:
        weight[:fade] *= np.linspace(1 / (fade + 1), 1, fade, dtype=np.float32)
    if start + length < total:
        weight[-fade:] *= np.linspace(1, 1 / (fade + 1), fade, dtype=np.float32)
    return weight


class RealESRGANUpscale:
    def __init__(self, model_path, *, providers=None, tile_size=128, overlap=16,
                 temp_dir=None, session=None, intra_op_threads=4, static_tiles=False):
        """The caller must verify the immutable artifact before constructing this adapter."""
        if type(tile_size) is not int or type(overlap) is not int or not 0 < overlap < tile_size:
            raise ValueError('tile size must exceed a positive overlap')
        self.tile_size, self.overlap, self.temp_dir = tile_size, overlap, temp_dir
        if type(intra_op_threads) is not int or intra_op_threads < 1:
            raise ValueError('intra_op_threads must be positive')
        ort.disable_telemetry_events()
        options = ort.SessionOptions()
        options.intra_op_num_threads = intra_op_threads
        quiet_threads(options)
        # Core ML compiles a fixed-shape graph for the GPU/Neural Engine (general-x4v3: 4-11x
        # faster per photo). That path computes in fp16: within 4/255 of CPU fp32 for general-x4v3
        # but up to 42/255 for the deep x4plus, so callers opt in per model. Every tile is padded
        # to one size, so a single compiled model serves the whole photo.
        names = [p[0] if isinstance(p, tuple) else p for p in providers or []]
        self.static = (tile_size + 2 * overlap if static_tiles and session is None and type(self) is RealESRGANUpscale
                       and names[:1] == ['CoreMLExecutionProvider'] else None)
        if self.static:
            for dimension in ('height', 'width'):
                options.add_free_dimension_override_by_name(dimension, self.static)
            providers = [(name, {**config, 'RequireStaticInputShapes': '1'}) if name == 'CoreMLExecutionProvider' else (name, config)
                         for name, config in ((p if isinstance(p, tuple) else (p, {})) for p in providers)]
        self.evidence = InferenceEvidence(options, providers, enabled=session is None)
        self.session = session if session is not None else ort.InferenceSession(
            str(model_path), sess_options=options, providers=providers or ['CPUExecutionProvider'])
        inputs, outputs = self.session.get_inputs(), self.session.get_outputs()
        if (len(inputs) != 1 or len(outputs) != 1 or inputs[0].type != 'tensor(float)'
                or outputs[0].type != 'tensor(float)' or len(inputs[0].shape) != 4
                or inputs[0].shape[1] != 3 or len(outputs[0].shape) != 4
                or outputs[0].shape[1] != 3
                or any(isinstance(x, int) and x != self.static for x in inputs[0].shape[2:])):
            raise ValueError('expected dynamic FP32 NCHW RGB 4x ONNX contract')
        self.input_name = inputs[0].name

    def tensor(self, data):
        """Validate outputs before a malformed graph can corrupt the tile buffer."""
        height, width = data.shape[2:]
        if self.static:
            if height > self.static or width > self.static:
                raise ValueError('tile exceeds the compiled shape')
            # Mirrored context continues texture naturally; the extra output is cropped away.
            data = np.pad(data, ((0, 0), (0, 0), (0, self.static - height), (0, self.static - width)), mode='reflect')
        output = self.session.run(None, {self.input_name: data})[0]
        self.evidence.finish(self.session)
        if output.shape != (1, 3, data.shape[2] * 4, data.shape[3] * 4) or not np.isfinite(output).all():
            raise ValueError('invalid RealESRGAN output')
        return output[:, :, :height * 4, :width * 4]

    def run(self, image, mask=None, *, target_size=None, cancel_event=None, progress=None, **params):
        """Enhance RGB, then Lanczos-resample to the exact requested dimensions."""
        if image.dtype != np.uint8 or image.ndim != 3 or image.shape[2] != 3 or min(image.shape[:2]) < 1:
            raise ValueError('nonempty RGB uint8 required')
        if mask is not None:
            raise ValueError('upscale does not accept a mask')
        height, width = image.shape[:2]
        natural = (width * 4, height * 4)
        validate_dimensions(*natural)
        target_size = target_size or natural
        validate_dimensions(*target_size)
        check_cancel(cancel_event)
        xs, ys = tile_starts(width, self.tile_size, self.overlap), tile_starts(height, self.tile_size, self.overlap)
        total = len(xs) * len(ys)
        # Tile rows are stitched in a rolling in-memory band: output rows above the next
        # tile row's start can no longer receive feathered contributions, so they are
        # normalized straight into the uint8 result. No disk spill, no full float buffer.
        result = np.empty((height * 4, width * 4, 3), dtype=np.uint8)
        band_top = 0
        accum = np.zeros((0, width * 4, 3), dtype=np.float32)
        weights = np.zeros((0, width * 4), dtype=np.float32)
        completed = 0
        for row_index, y in enumerate(ys):
            bottom = min(height, y + self.tile_size)
            grow = bottom * 4 - band_top - accum.shape[0]
            if grow > 0:
                accum = np.concatenate([accum, np.zeros((grow, width * 4, 3), np.float32)])
                weights = np.concatenate([weights, np.zeros((grow, width * 4), np.float32)])
            vertical = axis_weight((bottom - y) * 4, y * 4, height * 4, self.overlap * 4)[:, None]
            for x in xs:
                check_cancel(cancel_event)
                right = min(width, x + self.tile_size)
                # Context halo is cropped, while overlapping cores feather their estimates.
                x0, y0 = max(0, x - self.overlap), max(0, y - self.overlap)
                x1, y1 = min(width, right + self.overlap), min(height, bottom + self.overlap)
                data = np.ascontiguousarray(image[y0:y1, x0:x1].transpose(2, 0, 1)[None], dtype=np.float32) / 255
                output = self.tensor(data)[0].transpose(1, 2, 0)
                check_cancel(cancel_event)
                patch = output[(y-y0)*4:(bottom-y0)*4, (x-x0)*4:(right-x0)*4]
                feather = vertical * axis_weight((right-x)*4, x*4, width*4, self.overlap*4)[None, :]
                rows = slice(y * 4 - band_top, bottom * 4 - band_top)
                accum[rows, x*4:right*4] += patch * feather[:, :, None]
                weights[rows, x*4:right*4] += feather
                completed += 1
                if progress:
                    progress(completed, total)
            final = ys[row_index + 1] * 4 if row_index + 1 < len(ys) else height * 4
            count = final - band_top
            result[band_top:final] = np.rint(np.clip(accum[:count] / weights[:count, :, None], 0, 1) * 255).astype(np.uint8)
            accum, weights = accum[count:].copy(), weights[count:].copy()
            band_top = final
        del accum, weights
        check_cancel(cancel_event)
        if target_size != natural:
            result = np.asarray(Image.fromarray(result).resize(target_size, Image.Resampling.LANCZOS)).copy()
        check_cancel(cancel_event)
        return result
