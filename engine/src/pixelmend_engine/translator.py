"""Resident Turkish→English prompt translation on CTranslate2 (CPU, no PyTorch).

The model is derived in memory from the pinned, verified Marian package on first use. Decoding settings reproduce the previous Transformers beam search exactly on
the 60-prompt acceptance corpus (beam 4, patience 2, float32 compute).
"""

from __future__ import annotations

import json
import tempfile
import threading
import time
from pathlib import Path

from .idle import release_heap
from .marian_ct2 import convert_marian

BEAM_SIZE = 4
PATIENCE = 2


class TranslationError(RuntimeError):
    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


class PromptTranslator:
    def __init__(self, scratch_root: Path, *, idle_seconds: float = 300, threads: int = 4):
        self.scratch_root = Path(scratch_root)
        self.idle_seconds = idle_seconds
        self.threads = threads
        self._lock = threading.Lock()
        self._loaded: tuple[str, object, object, object, int] | None = None
        self._idle_timer: threading.Timer | None = None

    def _load(self, model_dir: Path, revision: str):
        if self._loaded and self._loaded[0] == revision:
            return self._loaded
        self._unload_locked()
        import ctranslate2
        import sentencepiece
        # Convert into a private scratch directory, load the files from memory and delete
        # them: the verified package is the only copy on disk (no 467 MB duplicate).
        self.scratch_root.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=self.scratch_root, prefix='opus-ct2-') as scratch:
            derived = convert_marian(Path(model_dir), Path(scratch) / 'model')
            release_heap()  # Conversion buffers are gone before the runtime allocates its weights.
            translator = ctranslate2.Translator(str(derived), device='cpu', compute_type='float32',
                                                intra_threads=self.threads, inter_threads=1)
            source = sentencepiece.SentencePieceProcessor(model_file=str(derived / 'source.spm'))
            target = sentencepiece.SentencePieceProcessor(model_file=str(derived / 'target.spm'))
        limit = json.loads((Path(model_dir) / 'config.json').read_text()).get('max_position_embeddings', 512)
        self._loaded = (revision, translator, source, target, int(limit))
        return self._loaded

    def _unload_locked(self):
        self._loaded = None
        if self._idle_timer is not None:
            self._idle_timer.cancel()
            self._idle_timer = None

    def unload(self):
        with self._lock:
            self._unload_locked()

    def _arm_idle(self):
        if self._idle_timer is not None:
            self._idle_timer.cancel()
        self._idle_timer = threading.Timer(self.idle_seconds, self.unload)
        self._idle_timer.daemon = True
        self._idle_timer.start()

    def translate(self, model_dir: Path, revision: str, prompt: str) -> dict:
        started = time.monotonic()
        with self._lock:
            _, translator, source, target, limit = self._load(model_dir, revision)
            tokens = source.encode(prompt, out_type=str) + ['</s>']
            if len(tokens) > limit:
                raise TranslationError('prompt_token_limit')
            maximum = min(512, limit - 1)
            result = translator.translate_batch([tokens], beam_size=BEAM_SIZE, patience=PATIENCE,
                                                max_decoding_length=maximum)[0]
            self._arm_idle()
        pieces = result.hypotheses[0]
        # Reaching the cap means the sentence was cut off; never pass a truncated prompt on.
        if not pieces or len(pieces) >= maximum:
            raise TranslationError('invalid_translation')
        english = target.decode(pieces).strip()
        if not english or english.casefold() == prompt.strip().casefold():
            raise TranslationError('invalid_translation')
        return {'english': english, 'translation_runtime': 'ctranslate2-cpu',
                'elapsed_seconds': time.monotonic() - started}

    def probe(self, model_dir: Path, revision: str) -> dict:
        """Prove the verified package converts, loads and translates before advertising it."""
        result = self.translate(model_dir, revision, 'Masaya kırmızı bir elma ekle.')
        if 'apple' not in result['english'].casefold():
            raise TranslationError('output_invalid')
        return {'translation_model_loaded': True, 'translation_runtime': 'ctranslate2-cpu'}
