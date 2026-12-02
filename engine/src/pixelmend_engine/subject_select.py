"""Turn a platform instance mask into selection strokes for the object under a click.

Selections stay vector strokes (the project format and every job already accept
them): each horizontal run of the object becomes one short stroke, with the row
step and brush size chosen so neighbouring rows overlap into a solid area.
"""

from __future__ import annotations

from io import BytesIO
from uuid import uuid4

import numpy as np
from PIL import Image

MAX_STROKES = 900


def instance_at(labels_png: bytes, width: int, height: int, x: float, y: float) -> np.ndarray | None:
    """Boolean mask (image size) of the instance under (x, y), or None for background."""
    labels = np.asarray(Image.open(BytesIO(labels_png)).convert('L'))
    lh, lw = labels.shape
    label = int(labels[min(lh - 1, int(y * lh / height)), min(lw - 1, int(x * lw / width))])
    if label == 0:
        return None
    small = Image.fromarray(((labels == label) * 255).astype(np.uint8))
    return np.asarray(small.resize((width, height), Image.Resampling.BILINEAR)) >= 128


def mask_to_strokes(mask: np.ndarray, *, grow: float = .015) -> list[dict]:
    """Scanline strokes covering the mask, slightly grown so inpainting sees a clean margin."""
    ys, xs = np.nonzero(mask)
    if not len(xs):
        return []
    height, width = mask.shape
    span = max(int(xs.max() - xs.min() + 1), int(ys.max() - ys.min() + 1))
    step = 2
    while True:
        rows = range(int(ys.min()), int(ys.max()) + 1, step)
        runs = []
        for row in rows:
            band = mask[row:min(height, row + step)].any(axis=0)
            padded = np.concatenate([[False], band, [False]])
            edges = np.flatnonzero(padded[1:] != padded[:-1])
            runs.extend((row, int(a), int(b) - 1) for a, b in zip(edges[::2], edges[1::2]))
        if len(runs) <= MAX_STROKES or step >= 64:
            break
        step *= 2
    pad = max(1.0, span * grow)
    size = step * 1.5 + pad
    strokes = []
    for row, start, end in runs:
        y = min(height - 1, row + step / 2)
        points = [{'x': float(max(0, start - pad / 2)), 'y': float(y)}, {'x': float(min(width - 1, end + pad / 2)), 'y': float(y)}]
        strokes.append({'id': uuid4().hex, 'mode': 'draw', 'points': points, 'color': '#ff3b6b',
                        'opacity': 1, 'size': float(size), 'hardness': 1, 'brush': 2})
    return strokes
