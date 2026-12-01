"""Measure sidecar startup, model readiness, idle CPU and resident memory.

The runner starts the engine exactly like Electron main (session token in the
launch contract, port read from the first stdout line), optionally installs
published models into a private models directory, then measures a warm launch.

Example (from ``engine/``)::

    PIXELMEND_MODELS_DIR=$PWD/models_cache uv run python bench/run_startup.py \
        --install lama migan-512-places2 realesrgan-x4plus realesrgan-general-x4v3 \
        --out ../docs/verification/2.0-engine-startup.json
"""

from __future__ import annotations

import argparse
import json
import os
import secrets
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

import psutil

PREPARING = {'waiting', 'downloading', 'verifying', 'probing', 'installing', 'cancelling', 'deleting'}


class Engine:
    def __init__(self, command: list[str]):
        self.token = secrets.token_hex(32)
        env = {**os.environ, 'PIXELMEND_SESSION_TOKEN': self.token}
        self.started = time.monotonic()
        self.process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.DEVNULL, env=env)
        line = self.process.stdout.readline()
        self.port_seconds = time.monotonic() - self.started
        self.port = json.loads(line)['port']

    def request(self, path: str, *, method='GET', timeout=600):
        request = urllib.request.Request(f'http://127.0.0.1:{self.port}{path}', method=method,
                                         headers={'X-PixelMend-Token': self.token})
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read()
        return json.loads(body) if body else None

    def subscribe_models(self, stop: threading.Event):
        """Hold the model event stream open as the desktop app does for its lifetime."""
        def run():
            request = urllib.request.Request(f'http://127.0.0.1:{self.port}/models/events',
                                             headers={'X-PixelMend-Token': self.token})
            try:
                with urllib.request.urlopen(request, timeout=3600) as response:
                    while not stop.is_set() and response.read1(65536):
                        pass
            except OSError:
                pass
        thread = threading.Thread(target=run, daemon=True)
        thread.start()
        return thread

    def tree(self):
        try:
            root = psutil.Process(self.process.pid)
            return [root, *root.children(recursive=True)]
        except psutil.NoSuchProcess:
            return []

    def close(self):
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(10)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()


def wait_ready(engine: Engine, model_ids: set[str] | None, limit: float):
    deadline = time.monotonic() + limit
    while time.monotonic() < deadline:
        models = engine.request('/models')['models']
        relevant = [m for m in models if model_ids is None or m['id'] in model_ids]
        if not any(m['state'] in PREPARING for m in relevant):
            return time.monotonic() - engine.started, {m['id']: m['state'] for m in relevant}
        time.sleep(.1)
    raise TimeoutError('models did not settle')


def idle_profile(engine: Engine, seconds: float):
    processes = engine.tree()
    for process in processes:
        process.cpu_percent(None)
    time.sleep(seconds)
    cpu = rss = 0.0
    for process in processes:
        try:
            cpu += process.cpu_percent(None)
            rss += process.memory_info().rss
        except psutil.NoSuchProcess:
            pass
    return {'cpu_percent': round(cpu, 2), 'rss_mib': round(rss / 2**20, 1), 'processes': len(processes)}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--engine', nargs='+', default=[sys.executable, '-m', 'pixelmend_engine'])
    parser.add_argument('--install', nargs='*', default=[], help='published model ids to install first')
    parser.add_argument('--idle-seconds', type=float, default=20)
    parser.add_argument('--launches', type=int, default=3)
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    if not os.environ.get('PIXELMEND_MODELS_DIR'):
        parser.error('set PIXELMEND_MODELS_DIR so measurements never touch the user model cache')

    if args.install:
        engine = Engine(args.engine)
        try:
            engine.request('/health')
            for model_id in args.install:
                engine.request(f'/models/{model_id}/install', method='POST')
            wait_ready(engine, set(args.install), 1800)
        finally:
            engine.close()

    launches = []
    for _ in range(args.launches):
        engine = Engine(args.engine)
        try:
            engine.request('/health')
            health_seconds = time.monotonic() - engine.started
            ready_seconds, states = wait_ready(engine, None, 600)
            stop = threading.Event()
            engine.subscribe_models(stop)
            time.sleep(1)
            idle = idle_profile(engine, args.idle_seconds)
            stop.set()
            launches.append({'port_seconds': round(engine.port_seconds, 3),
                             'health_seconds': round(health_seconds, 3),
                             'models_ready_seconds': round(ready_seconds, 3),
                             'model_states': states, 'idle_with_model_events': idle})
        finally:
            engine.close()

    report = {'kind': 'engine-startup', 'python': sys.version.split()[0],
              'measured_at': time.strftime('%Y-%m-%dT%H:%M:%S%z'), 'launches': launches}
    text = json.dumps(report, indent=2, ensure_ascii=False)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text + '\n')
    print(text)


if __name__ == '__main__':
    main()
