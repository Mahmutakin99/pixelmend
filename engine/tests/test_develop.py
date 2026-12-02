import numpy as np
import pytest

from pixelmend_engine.develop import Develop, DevelopError, _inscribed, auto_settings, develop


def image(h=40, w=60):
    rgb = np.zeros((h, w, 3), np.uint8)
    rgb[:, :w // 2] = (200, 50, 50)
    rgb[:, w // 2:] = (50, 50, 200)
    return rgb


def test_rotate_flip_and_crop_change_geometry_exactly():
    rgb = image()
    out, _ = develop(rgb, None, Develop(rotate=90))
    assert out.shape == (60, 40, 3)
    assert tuple(out[0, 0]) == (200, 50, 50)          # top-left came from bottom-left (red side)
    flipped, _ = develop(rgb, None, Develop(flip=True))
    assert tuple(flipped[0, 0]) == (50, 50, 200)
    cropped, _ = develop(rgb, None, Develop(crop=(.5, 0, .5, .5)))
    assert cropped.shape == (20, 30, 3) and tuple(cropped[5, 5]) == (50, 50, 200)


def test_straighten_crops_to_an_upright_rectangle_without_borders():
    rgb = np.full((300, 400, 3), 128, np.uint8)
    out, _ = develop(rgb, None, Develop(straighten=8))
    w, h = _inscribed(400, 300, 8)
    assert out.shape[:2] == (h, w) and w < 400 and h < 300
    assert out.min() >= 120  # no black corners


def test_tone_moves_in_the_expected_directions_and_alpha_follows_geometry():
    grey = np.full((8, 8, 3), 100, np.uint8)
    brighter, _ = develop(grey, None, Develop(exposure=1))
    assert brighter.mean() > 180
    warm, _ = develop(grey, None, Develop(temperature=80))
    assert warm[0, 0, 0] > warm[0, 0, 2]
    alpha = np.zeros((40, 60), np.uint8); alpha[:, :30] = 255
    _, rotated = develop(image(), alpha, Develop(rotate=180))
    assert rotated[0, -1] == 255 and rotated[0, 0] == 0


def test_settings_are_validated():
    with pytest.raises(DevelopError):
        Develop.parse({'exposure': 9})
    with pytest.raises(DevelopError):
        Develop.parse({'rotate': 45})
    with pytest.raises(DevelopError):
        Develop.parse({'crop': [.9, 0, .5, .5]})
    assert Develop.parse({'crop': [0, 0, 1, 1], 'contrast': 10}).contrast == 10


def test_auto_brightens_a_dark_photo():
    dark = np.full((64, 64, 3), 30, np.uint8)
    dark[::7] = 90
    assert auto_settings(dark)['exposure'] > 0
