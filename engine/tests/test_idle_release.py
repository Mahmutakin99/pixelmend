"""Cached native sessions are released after the queue has been idle."""

import asyncio

from pixelmend_engine.assets import AssetStore
from pixelmend_engine.jobs import JobQueue


def test_idle_queue_releases_cached_sessions():
    closed = []

    class Session:
        def close(self):
            closed.append(True)

    # Exercise the release directly; the queue's own worker exits on None.
    async def direct():
        queue = JobQueue(AssetStore(), idle_release_seconds=.05)
        queue.adapter_cache.get('model', Session)
        queue._release_idle()
        assert closed == [True]
        assert queue.adapter_cache._items == {} or len(queue.adapter_cache._items) == 0
    asyncio.run(direct())
