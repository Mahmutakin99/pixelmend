import numpy as np

from pixelmend_engine.strokes import rasterize_selection, validate_strokes
from pixelmend_engine.subject_select import mask_to_strokes


def test_scanline_strokes_cover_the_object_and_stay_valid():
    mask = np.zeros((300, 400), bool)
    yy, xx = np.mgrid[0:300, 0:400]
    mask[((xx - 200) ** 2 + (yy - 150) ** 2) < 80 ** 2] = True
    strokes = mask_to_strokes(mask)
    assert 0 < len(strokes) <= 900
    validate_strokes(strokes, 400, 300)
    covered = rasterize_selection(strokes, 400, 300) > 0
    assert covered[mask].mean() > .99
    assert covered[~mask].mean() < .05


def test_huge_objects_coarsen_rows_to_respect_the_stroke_limit():
    mask = np.zeros((4000, 3000), bool)
    mask[::2, :] = True  # pathological: alternating rows
    strokes = mask_to_strokes(mask)
    assert len(strokes) <= 900
