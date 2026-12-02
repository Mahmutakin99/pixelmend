"""Geometry (crop, rotate, flip, straighten) and tonal adjustments in one pure function.

Previews and full-resolution results run the same code, so what the slider shows is
exactly what Apply produces. Tonal maths works on float32 in [0, 1] sRGB values.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
from PIL import Image

ADJUSTMENTS = ('exposure', 'contrast', 'highlights', 'shadows', 'saturation', 'temperature', 'tint')


class DevelopError(ValueError):
    pass


@dataclass(frozen=True)
class Develop:
    crop: tuple[float, float, float, float] | None = None  # normalized x, y, w, h after rotation
    rotate: int = 0          # quarter turns clockwise: 0, 90, 180, 270
    flip: bool = False       # horizontal mirror
    straighten: float = 0.0  # degrees, -45..45, auto-cropped to the largest upright rectangle
    exposure: float = 0.0    # stops, -3..3
    contrast: float = 0.0    # -100..100
    highlights: float = 0.0  # -100..100
    shadows: float = 0.0     # -100..100
    saturation: float = 0.0  # -100..100
    temperature: float = 0.0  # -100..100 (cool..warm)
    tint: float = 0.0        # -100..100 (green..magenta)

    @classmethod
    def parse(cls, value: dict) -> 'Develop':
        if not isinstance(value, dict) or set(value) - {'crop', 'rotate', 'flip', 'straighten', *ADJUSTMENTS}:
            raise DevelopError('invalid develop settings')
        number = lambda key, low, high: _bounded(value.get(key, 0), low, high)
        crop = value.get('crop')
        if crop is not None:
            if not isinstance(crop, list) or len(crop) != 4:
                raise DevelopError('invalid crop')
            x, y, w, h = (_bounded(v, 0, 1) for v in crop)
            if w < .01 or h < .01 or x + w > 1.0001 or y + h > 1.0001:
                raise DevelopError('invalid crop')
            crop = (x, y, w, h)
        rotate = value.get('rotate', 0)
        if rotate not in (0, 90, 180, 270):
            raise DevelopError('invalid rotation')
        flip = value.get('flip', False)
        if not isinstance(flip, bool):
            raise DevelopError('invalid flip')
        return cls(crop=crop, rotate=rotate, flip=flip, straighten=number('straighten', -45, 45),
                   exposure=number('exposure', -3, 3), **{k: number(k, -100, 100) for k in ADJUSTMENTS[1:]})

    @property
    def tonal(self) -> bool:
        return any(getattr(self, key) for key in ADJUSTMENTS)


def _bounded(value, low, high) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not low <= value <= high:
        raise DevelopError('setting out of range')
    return float(value)


def _inscribed(width: int, height: int, degrees: float) -> tuple[int, int]:
    """Largest axis-aligned rectangle inside a width×height image rotated by `degrees`."""
    angle = math.radians(abs(degrees))
    if angle == 0:
        return width, height
    long_side, short_side = max(width, height), min(width, height)
    sin, cos = math.sin(angle), math.cos(angle)
    if short_side <= 2 * sin * cos * long_side or abs(sin - cos) < 1e-10:
        x = .5 * short_side
        w, h = (x / sin, x / cos) if width >= height else (x / cos, x / sin)
    else:
        cos2 = cos * cos - sin * sin
        w, h = (width * cos - height * sin) / cos2, (height * cos - width * sin) / cos2
    return max(1, int(w)), max(1, int(h))


def apply_geometry(rgb: np.ndarray, alpha: np.ndarray | None, settings: Develop):
    planes = [rgb] + ([alpha[:, :, None]] if alpha is not None else [])
    stack = np.concatenate(planes, axis=2) if alpha is not None else rgb
    if settings.flip:
        stack = stack[:, ::-1]
    if settings.rotate:
        stack = np.rot90(stack, k=-settings.rotate // 90)
    if settings.straighten:
        height, width = stack.shape[:2]
        mode = 'RGBA' if stack.shape[2] == 4 else 'RGB'
        rotated = Image.fromarray(np.ascontiguousarray(stack), mode).rotate(-settings.straighten, Image.Resampling.BICUBIC, expand=False)
        w, h = _inscribed(width, height, settings.straighten)
        left, top = (width - w) // 2, (height - h) // 2
        stack = np.asarray(rotated.crop((left, top, left + w, top + h)))
    if settings.crop:
        height, width = stack.shape[:2]
        x, y, w, h = settings.crop
        x0, y0 = round(x * width), round(y * height)
        x1, y1 = max(x0 + 1, min(width, round((x + w) * width))), max(y0 + 1, min(height, round((y + h) * height)))
        stack = stack[y0:y1, x0:x1]
    stack = np.ascontiguousarray(stack)
    return (stack[:, :, :3].copy(), stack[:, :, 3].copy()) if alpha is not None else (stack, None)


def apply_tone(rgb: np.ndarray, settings: Develop) -> np.ndarray:
    if not settings.tonal:
        return rgb
    out = np.empty_like(rgb)
    # Bands bound the float working set for very large photos.
    for top in range(0, rgb.shape[0], 512):
        band = rgb[top:top + 512].astype(np.float32) / 255
        band *= 2 ** settings.exposure
        if settings.temperature or settings.tint:
            t, g = settings.temperature / 100, settings.tint / 100
            band *= np.array([1 + .18 * t + .06 * g, 1 - .12 * g, 1 - .18 * t + .06 * g], np.float32)
        luma = band @ np.array([.2126, .7152, .0722], np.float32)
        if settings.highlights or settings.shadows:
            hi = np.clip((luma - .5) * 2, 0, 1) ** 2
            lo = np.clip((.5 - luma) * 2, 0, 1) ** 2
            band += (settings.highlights / 100 * .35 * hi + settings.shadows / 100 * .35 * lo)[:, :, None]
            luma = band @ np.array([.2126, .7152, .0722], np.float32)
        if settings.contrast:
            band = (band - .5) * (1 + settings.contrast / 100) + .5
            luma = band @ np.array([.2126, .7152, .0722], np.float32)
        if settings.saturation:
            band = luma[:, :, None] + (band - luma[:, :, None]) * (1 + settings.saturation / 100)
        out[top:top + 512] = np.clip(np.rint(band * 255), 0, 255).astype(np.uint8)
    return out


def develop(rgb: np.ndarray, alpha: np.ndarray | None, settings: Develop):
    rgb, alpha = apply_geometry(rgb, alpha, settings)
    return apply_tone(rgb, settings), alpha


def auto_settings(rgb: np.ndarray) -> dict:
    """Conservative auto-enhance: exposure toward mid-grey, gentle contrast, grey-world white balance."""
    sample = rgb[::max(1, rgb.shape[0] // 512), ::max(1, rgb.shape[1] // 512)].astype(np.float32) / 255
    luma = sample @ np.array([.2126, .7152, .0722], np.float32)
    low, median, high = np.percentile(luma, [2, 50, 98])
    exposure = float(np.clip(math.log2(.46 / max(median, .02)), -1, 1)) * .7
    spread = max(high - low, .05)
    contrast = float(np.clip((.85 / spread - 1) * 40, -20, 30))
    means = sample.reshape(-1, 3).mean(axis=0) + 1e-6
    # Half-strength grey world: keeps intentional warmth (candles, sunsets) instead of neutralising it.
    temperature = float(np.clip((means[2] - means[0]) / means.mean() * 50, -20, 20))
    shadows = float(np.clip((.12 - low) * 200, 0, 30))
    highlights = float(np.clip((high - .97) * -400, -30, 0))
    return {'exposure': round(exposure, 2), 'contrast': round(contrast), 'temperature': round(temperature),
            'shadows': round(shadows), 'highlights': round(highlights), 'saturation': 8}
