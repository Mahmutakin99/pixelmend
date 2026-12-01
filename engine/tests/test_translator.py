"""CTranslate2 prompt translation derived from the verified Marian package (no PyTorch)."""

import os
from pathlib import Path

import numpy as np
import pytest

from pixelmend_engine.marian_ct2 import marian_positions
from pixelmend_engine.translator import PromptTranslator, TranslationError

INSTALLED = Path(os.environ.get('PIXELMEND_OPUS_PACKAGE', Path.home() / 'Library/Application Support/PixelMend/model-packages/opus-mt-tc-big-tr-en-f16'))
PACKAGE = next((p for p in INSTALLED.glob('*') if (p / 'model.safetensors').is_file()), None) if INSTALLED.is_dir() else None


def test_marian_positions_put_sines_before_cosines():
    table = marian_positions(4, 6)
    assert np.allclose(table[0], [0, 0, 0, 1, 1, 1])
    assert np.isclose(table[1, 0], np.sin(1.0)) and np.isclose(table[1, 3], np.cos(1.0))


@pytest.mark.skipif(PACKAGE is None, reason='installed OPUS-MT package required')
def test_real_package_translates_negations_like_the_previous_runtime(tmp_path):
    translator = PromptTranslator(tmp_path, idle_seconds=60)
    revision = PACKAGE.name
    cases = {
        'Üç küçük kırmızı balon ekle, mavi balon ekleme.': "Add three small red balloons, don't add blue balloons.",
        'Kedi uyumasın, ayakta dursun.': "Don't let the cat sleep, let it stand.",
        'Çocuğun önüne küçük bir sarı oyuncak araba yerleştir.': 'Place a small yellow toy car in front of the child.',
    }
    for turkish, english in cases.items():
        assert translator.translate(PACKAGE, revision, turkish)['english'] == english
    assert translator.probe(PACKAGE, revision)['translation_model_loaded'] is True
    translator.unload()
    with pytest.raises(TranslationError):
        translator.translate(PACKAGE, revision, 'kedi ' * 600)
