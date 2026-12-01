"""Unchanged verified models skip hashing and probing on later launches; any change re-verifies."""

import asyncio
import hashlib
import os
import time

from pixelmend_engine.model_catalog import ModelCatalogEntry
from pixelmend_engine.model_manager import ModelManager
from pixelmend_engine.model_store import ModelManifest, model_file_path
from pixelmend_engine.verification_ledger import LEDGER_NAME, VerificationLedger

PAYLOAD = b'ledger model fixture'
FINGERPRINT = {'probe_schema': 1, 'onnxruntime': '1.0', 'engine': 'test', 'os': 'test-os', 'cpu': 'test-cpu'}


def entry():
    manifest = ModelManifest('fixture', 'owner/repo', 'b' * 40, 'model.onnx', len(PAYLOAD),
                             hashlib.sha256(PAYLOAD).hexdigest(), 'Apache-2.0', 'https://example.org/license')
    return ModelCatalogEntry('fixture', 'Fixture', manifest)


class Counting(ModelManager):
    hashes = 0

    def _verify(self, path, manifest, cancel):
        type(self).hashes += 1
        return super()._verify(path, manifest, cancel)


async def settle(manager):
    for _ in range(400):
        state = manager.list_models()['models'][0]['state']
        if state not in {'waiting', 'downloading', 'verifying', 'probing', 'deleting', 'cancelling'}:
            return state
        await asyncio.sleep(.01)
    raise AssertionError('model lifecycle did not settle')


def launch(root, probes, fingerprint=FINGERPRINT):
    def prober(manifest, path):
        probes.append(path)
        return {'selected_provider': 'CPUExecutionProvider', 'providers': ['CPUExecutionProvider']}

    async def run():
        manager = Counting(root, catalog=[entry()], prober=prober, fingerprint=lambda: fingerprint)
        await manager.start()
        state = await settle(manager)
        view = manager.list_models()['models'][0]
        await manager.close()
        return state, view
    return asyncio.run(run())


def installed(tmp_path):
    target = model_file_path(tmp_path, entry().manifest)
    target.parent.mkdir(parents=True)
    target.write_bytes(PAYLOAD)
    return target


def test_second_launch_reuses_hash_and_probe(tmp_path):
    installed(tmp_path)
    Counting.hashes = 0
    probes = []
    assert launch(tmp_path, probes)[0] == 'ready'
    assert (Counting.hashes, len(probes)) == (1, 1)
    state, view = launch(tmp_path, probes)
    assert state == 'ready'
    assert (Counting.hashes, len(probes)) == (1, 1)
    assert view['probe']['status'] == 'passed' and view['probe']['selected_provider'] == 'CPUExecutionProvider'
    assert oct((tmp_path / LEDGER_NAME).stat().st_mode & 0o777) == '0o600'


def test_changed_file_is_hashed_again_and_rejected(tmp_path):
    target = installed(tmp_path)
    Counting.hashes = 0
    launch(tmp_path, [])
    time.sleep(.01)
    target.write_bytes(b'X' * len(PAYLOAD))
    state, view = launch(tmp_path, [])
    assert Counting.hashes == 2
    assert state == 'error' and view['error']['code'] == 'hash_mismatch'


def test_runtime_change_reprobes_without_rehashing(tmp_path):
    installed(tmp_path)
    Counting.hashes = 0
    probes = []
    launch(tmp_path, probes)
    assert launch(tmp_path, probes, {**FINGERPRINT, 'onnxruntime': '2.0'})[0] == 'ready'
    assert (Counting.hashes, len(probes)) == (1, 2)


def test_explicit_probe_always_measures_again(tmp_path):
    installed(tmp_path)
    probes = []
    launch(tmp_path, probes)

    def prober(manifest, path):
        probes.append(path)
        return {'selected_provider': 'CPUExecutionProvider', 'providers': ['CPUExecutionProvider']}

    async def run():
        manager = ModelManager(tmp_path, catalog=[entry()], prober=prober, fingerprint=lambda: FINGERPRINT)
        await manager.start()
        await settle(manager)
        await manager.probe('fixture')
        assert await settle(manager) == 'ready'
        await manager.close()
    asyncio.run(run())
    assert len(probes) == 2


def test_delete_forgets_and_corrupt_ledger_falls_back_to_hashing(tmp_path):
    installed(tmp_path)
    Counting.hashes = 0
    launch(tmp_path, [])
    (tmp_path / LEDGER_NAME).write_text('{not json')
    assert launch(tmp_path, [])[0] == 'ready'
    assert Counting.hashes == 2

    async def delete():
        manager = ModelManager(tmp_path, catalog=[entry()], prober=lambda m, p: {
            'selected_provider': 'CPUExecutionProvider', 'providers': ['CPUExecutionProvider']}, fingerprint=lambda: FINGERPRINT)
        await manager.start()
        await settle(manager)
        await manager.delete('fixture')
        assert await settle(manager) == 'absent'
        await manager.close()
    asyncio.run(delete())
    assert 'fixture' not in VerificationLedger(tmp_path, lambda: FINGERPRINT)._entries


def test_symlinked_ledger_is_ignored(tmp_path):
    outside = tmp_path / 'outside.json'
    outside.write_text('{"schema": 1, "models": {}}')
    root = tmp_path / 'models'
    root.mkdir()
    os.symlink(outside, root / LEDGER_NAME)
    assert VerificationLedger(root, lambda: FINGERPRINT)._entries == {}
