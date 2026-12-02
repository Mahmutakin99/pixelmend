"""Client for the optional Mac helper (Swift: ImageIO, Vision, Core ML).

The helper is launched lazily, exits on its own after 120 s idle or when our pipe
closes, and is restarted on demand. Any failure means "feature unavailable": callers
fall back or report an unsupported format, never crash the engine.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
from pathlib import Path
from uuid import uuid4

HELPER_ENV = 'PIXELMEND_NATIVE_HELPER'


def helper_path() -> Path | None:
    override = os.environ.get(HELPER_ENV)
    if override:
        candidate = Path(override)
        if not candidate.is_absolute():
            return None
    elif getattr(sys, 'frozen', False) and sys.platform == 'darwin':
        # Contents/Resources/engine/pixelmend-engine -> Contents/Helpers/pixelmend-native
        candidate = Path(sys.executable).resolve().parents[2] / 'Helpers' / 'pixelmend-native'
    else:
        return None
    return candidate if candidate.is_file() and not candidate.is_symlink() and os.access(candidate, os.X_OK) else None


class NativeHelperError(RuntimeError):
    pass


class NativeHelper:
    def __init__(self, executable: Path | None, session_dir: Path):
        self.executable = executable
        self.session_dir = Path(session_dir)
        self._process: subprocess.Popen | None = None
        self._lock = threading.Lock()
        self._next_id = 0
        self._failures = 0

    @property
    def available(self) -> bool:
        return self.executable is not None and self._failures < 3

    def _ensure(self):
        if self._process is not None and self._process.poll() is None:
            return self._process
        if not self.available:
            raise NativeHelperError('native_unavailable')
        self.session_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        self._process = subprocess.Popen([str(self.executable), str(self.session_dir)], stdin=subprocess.PIPE,
                                         stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        return self._process

    def call(self, op: str, args: dict | None = None, timeout: float = 120) -> dict:
        with self._lock:
            process = self._ensure()
            self._next_id += 1
            request = {'id': self._next_id, 'op': op, 'args': args or {}}
            result: dict = {}

            def exchange():
                try:
                    process.stdin.write((json.dumps(request) + '\n').encode())
                    process.stdin.flush()
                    result['line'] = process.stdout.readline(1024 * 1024)
                except OSError as error:
                    result['error'] = error
            worker = threading.Thread(target=exchange, daemon=True)
            worker.start()
            worker.join(timeout)
            line = result.get('line')
            if worker.is_alive() or not line:
                # Hung or exited (idle timeout races are fine: retry once on a fresh process).
                self._stop_locked()
                if not result.get('retried') and not worker.is_alive() and op != 'shutdown':
                    self._failures += 1
                raise NativeHelperError('native_failed')
            try:
                response = json.loads(line)
            except ValueError:
                self._stop_locked()
                raise NativeHelperError('native_failed') from None
            if response.get('id') != request['id']:
                self._stop_locked()
                raise NativeHelperError('native_failed')
            if not response.get('ok'):
                raise NativeHelperError(str((response.get('error') or {}).get('code', 'native_failed')))
            self._failures = 0
            return response.get('result') or {}

    def scratch(self, suffix: str) -> Path:
        self.session_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        return self.session_dir / f'{uuid4().hex}{suffix}'

    def decode(self, data: bytes) -> bytes:
        """Decode a container Pillow cannot read (HEIC/HEIF) into TIFF bytes."""
        source, target = self.scratch('.heic'), self.scratch('.tiff')
        try:
            descriptor = os.open(source, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(descriptor, 'wb') as stream:
                stream.write(data)
            try:
                self.call('decode', {'input': str(source), 'output': str(target)})
            except NativeHelperError:
                # One retry covers the helper exiting on its idle timer between calls.
                target.unlink(missing_ok=True)
                self.call('decode', {'input': str(source), 'output': str(target)})
            return target.read_bytes()
        finally:
            source.unlink(missing_ok=True)
            target.unlink(missing_ok=True)

    def encode_heic(self, png: bytes, quality: float) -> bytes:
        source, target = self.scratch('.png'), self.scratch('.heic')
        try:
            descriptor = os.open(source, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(descriptor, 'wb') as stream:
                stream.write(png)
            self.call('encode', {'input': str(source), 'output': str(target), 'format': 'heic', 'quality': float(quality)})
            return target.read_bytes()
        finally:
            source.unlink(missing_ok=True)
            target.unlink(missing_ok=True)

    def _subject(self, op: str, rgb_png: bytes):
        source, target = self.scratch('.png'), self.scratch('.png')
        try:
            descriptor = os.open(source, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(descriptor, 'wb') as stream:
                stream.write(rgb_png)
            result = self.call(op, {'input': str(source), 'output': str(target)})
            return result, (target.read_bytes() if result.get('instances') else None)
        finally:
            source.unlink(missing_ok=True)
            target.unlink(missing_ok=True)

    def subject_matte(self, rgb_png: bytes):
        """Soft matte (8-bit PNG at image size) of every salient subject, or None if there is none."""
        return self._subject('matte', rgb_png)[1]

    def subject_instances(self, rgb_png: bytes):
        """(instance count, label-map PNG at the model's resolution) or (0, None)."""
        result, data = self._subject('instances', rgb_png)
        return int(result.get('instances') or 0), data

    def _stop_locked(self):
        process, self._process = self._process, None
        if process is not None and process.poll() is None:
            process.kill()
            process.wait()

    def close(self):
        with self._lock:
            self._stop_locked()
