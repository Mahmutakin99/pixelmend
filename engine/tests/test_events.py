"""Idle state streams must sleep until a real change instead of polling."""

import asyncio
import threading
import time

from pixelmend_engine.events import ChangeSignal
from pixelmend_engine.model_manager import ModelManager


def test_wait_returns_on_change_from_another_thread():
    async def run():
        signal = ChangeSignal()
        seen = signal.version
        threading.Timer(.05, signal.notify).start()
        started = time.monotonic()
        version = await signal.wait(seen, 5)
        return version, time.monotonic() - started
    version, elapsed = asyncio.run(run())
    assert version == 1 and elapsed < 1


def test_wait_times_out_without_change():
    async def run():
        signal = ChangeSignal()
        started = time.monotonic()
        assert await signal.wait(signal.version, .1) == 0
        return time.monotonic() - started
    assert .09 <= asyncio.run(run()) < 1


def test_idle_model_stream_yields_only_initial_snapshot_until_change(tmp_path):
    async def run():
        manager = ModelManager(tmp_path, catalog=[])
        stream = manager.events(heartbeat=30)
        first = await stream.__anext__()
        assert first == {'models': []}
        pending = asyncio.ensure_future(stream.__anext__())
        await asyncio.sleep(.4)
        assert not pending.done()
        manager._version += 1
        manager.changes.notify()
        assert await asyncio.wait_for(pending, 1) == {'models': []}
        await stream.aclose()
    asyncio.run(run())
