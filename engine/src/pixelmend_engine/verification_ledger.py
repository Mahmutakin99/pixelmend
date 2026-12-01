"""Durable record of verified model files, so unchanged artifacts skip hashing and probing.

An entry is trusted only while the file identity recorded at verification time is
unchanged: device, inode, size, modification time and, on POSIX, the inode change
time. Any write to the file advances its change time, so different content cannot
sit under a matching entry without privileges that could equally replace the model
and this ledger together. Probe results are additionally bound to a runtime
fingerprint (ONNX Runtime, OS build, CPU), so an update re-measures providers.
A missing, unreadable or malformed ledger simply means "verify everything again".
"""

from __future__ import annotations

from collections.abc import Callable
from functools import lru_cache
import importlib.metadata
import json
import os
import platform
import subprocess
import tempfile
import threading
from pathlib import Path

LEDGER_NAME = '.verification-ledger.json'
SCHEMA = 1
# Bump when probe semantics change so cached provider choices are re-measured.
PROBE_SCHEMA = 1


def file_identity(info: os.stat_result) -> list[int]:
    identity = [info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns]
    # Windows reports creation time here, which can differ between a descriptor
    # and a path stat of the same untouched file; it is not a mutation signal.
    if os.name != 'nt':
        identity.append(info.st_ctime_ns)
    return identity


@lru_cache(maxsize=1)
def runtime_fingerprint() -> dict:
    """Identify everything that can change a provider probe without importing ONNX Runtime."""
    def version(name):
        try:
            return importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            return None
    cpu = platform.processor() or platform.machine()
    if platform.system() == 'Darwin':
        try:
            cpu = subprocess.run(['/usr/sbin/sysctl', '-n', 'machdep.cpu.brand_string'], capture_output=True,
                                 text=True, timeout=2, check=True).stdout.strip() or cpu
        except (OSError, subprocess.SubprocessError):
            pass
    return {'probe_schema': PROBE_SCHEMA, 'onnxruntime': version('onnxruntime'),
            'engine': version('pixelmend-engine'), 'os': platform.platform(), 'cpu': cpu}


class VerificationLedger:
    def __init__(self, root: Path, fingerprint: Callable[[], dict] = runtime_fingerprint):
        self.path = Path(root) / LEDGER_NAME
        self._fingerprint = fingerprint
        self._lock = threading.Lock()
        self._entries = self._load()

    def _load(self) -> dict:
        try:
            if self.path.is_symlink():
                return {}
            value = json.loads(self.path.read_text())
        except (OSError, ValueError):
            return {}
        if not isinstance(value, dict) or value.get('schema') != SCHEMA or not isinstance(value.get('models'), dict):
            return {}
        entries = {}
        for model_id, entry in value['models'].items():
            if (isinstance(entry, dict) and isinstance(entry.get('sha256'), str)
                    and isinstance(entry.get('revision'), str)
                    and isinstance(entry.get('identity'), list)
                    and all(type(part) is int for part in entry['identity'])):
                entries[model_id] = entry
        return entries

    def _save(self):
        if not self.path.parent.is_dir() or self.path.parent.is_symlink():
            return
        payload = json.dumps({'schema': SCHEMA, 'models': self._entries}, sort_keys=True)
        try:
            descriptor, temporary = tempfile.mkstemp(dir=self.path.parent, prefix='.ledger-', suffix='.tmp')
            try:
                with os.fdopen(descriptor, 'w') as stream:
                    stream.write(payload)
                    stream.flush()
                    os.fsync(stream.fileno())
                os.replace(temporary, self.path)
            except BaseException:
                Path(temporary).unlink(missing_ok=True)
                raise
        except OSError:
            # A read-only store only costs a re-verification next launch.
            pass

    def _matching(self, model_id, manifest, info):
        entry = self._entries.get(model_id)
        if (entry and entry['sha256'] == manifest.sha256 and entry['revision'] == manifest.revision
                and entry['identity'] == file_identity(info)):
            return entry
        return None

    def verified(self, model_id, manifest, info) -> bool:
        with self._lock:
            return self._matching(model_id, manifest, info) is not None

    def probe(self, model_id, manifest, info) -> dict | None:
        """Return a cached successful probe for this exact file and runtime, if any."""
        with self._lock:
            entry = self._matching(model_id, manifest, info)
            cached = entry.get('probe') if entry else None
        if not isinstance(cached, dict) or cached.get('fingerprint') != self._fingerprint():
            return None
        result = cached.get('result')
        return result if isinstance(result, dict) else None

    def record_verified(self, model_id, manifest, info):
        with self._lock:
            previous = self._matching(model_id, manifest, info)
            self._entries[model_id] = {'sha256': manifest.sha256, 'revision': manifest.revision,
                                       'identity': file_identity(info),
                                       **({'probe': previous['probe']} if previous and 'probe' in previous else {})}
            self._save()

    def record_probe(self, model_id, manifest, info, result: dict):
        with self._lock:
            entry = self._matching(model_id, manifest, info)
            if entry is None:
                return
            entry['probe'] = {'fingerprint': self._fingerprint(), 'result': result}
            self._save()

    def forget(self, model_id):
        with self._lock:
            if self._entries.pop(model_id, None) is not None:
                self._save()
