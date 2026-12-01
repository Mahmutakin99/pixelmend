"""Wake asyncio stream consumers only when state changes, never on a polling timer."""

from __future__ import annotations

import asyncio
import threading


def _resolve(future: asyncio.Future):
    if not future.done():
        future.set_result(None)


class ChangeSignal:
    """A version counter that any thread may bump and event-loop consumers may await.

    Consumers remember the version they rendered and sleep until it differs or a
    heartbeat interval passes. Idle streams therefore cost zero wakeups between
    heartbeats, instead of rebuilding and comparing snapshots several times a second.
    """

    def __init__(self):
        self._lock = threading.Lock()
        self._version = 0
        self._waiters: set[tuple[asyncio.AbstractEventLoop, asyncio.Future]] = set()

    @property
    def version(self) -> int:
        with self._lock:
            return self._version

    def notify(self):
        with self._lock:
            self._version += 1
            waiters, self._waiters = self._waiters, set()
        for loop, future in waiters:
            try:
                loop.call_soon_threadsafe(_resolve, future)
            except RuntimeError:
                pass  # The consumer's loop already closed.

    async def wait(self, seen: int, timeout: float) -> int:
        """Return the current version once it differs from ``seen`` or ``timeout`` elapses."""
        loop = asyncio.get_running_loop()
        with self._lock:
            if self._version != seen:
                return self._version
            entry = (loop, loop.create_future())
            self._waiters.add(entry)
        try:
            await asyncio.wait({entry[1]}, timeout=timeout)
        finally:
            with self._lock:
                self._waiters.discard(entry)
        return self.version
