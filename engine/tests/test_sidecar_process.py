import json
import os
from pathlib import Path
import queue
import secrets
import subprocess
import sys
import threading
import urllib.request


def test_real_loopback_sidecar_startup_health_and_shutdown(tmp_path):
    token = secrets.token_hex(32)
    env = dict(os.environ, PIXELMEND_SESSION_TOKEN=token,
               PIXELMEND_MODELS_DIR=str(tmp_path / 'models'),
               PIXELMEND_SESSIONS_DIR=str(tmp_path / 'sessions'))
    process = subprocess.Popen([sys.executable, '-m', 'pixelmend_engine'], env=env,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        # select() accepts pipe file descriptors on Unix but not Windows.
        lines = queue.Queue()
        threading.Thread(target=lambda: lines.put(process.stdout.readline()), daemon=True).start()
        try:
            line = lines.get(timeout=15)
        except queue.Empty:
            raise AssertionError('startup timed out') from None
        assert token not in line
        startup = json.loads(line)
        request = urllib.request.Request(f"http://127.0.0.1:{startup['port']}/health",
                                         headers={'X-PixelMend-Token': token})
        import time
        for attempt in range(50):
            try:
                with urllib.request.urlopen(request, timeout=2) as response:
                    assert json.load(response) == {'status': 'ok'}
                break
            except OSError:
                if attempt == 49:
                    raise
                time.sleep(.05)
    finally:
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
            raise
    # Uvicorn restores SIGTERM on POSIX; Popen.terminate() maps to exit code 1
    # on Windows. Both mean the sidecar was deliberately shut down.
    assert process.returncode in ((0, 1) if os.name == 'nt' else (0, -15))


def test_real_sidecar_pushes_job_snapshots_over_one_stream(tmp_path):
    """The desktop app replaces 150 ms job polling with this single change-driven stream."""
    from io import BytesIO
    import httpx
    from PIL import Image
    token = secrets.token_hex(32)
    env = dict(os.environ, PIXELMEND_SESSION_TOKEN=token,
               PIXELMEND_MODELS_DIR=str(tmp_path / 'models'),
               PIXELMEND_SESSIONS_DIR=str(tmp_path / 'sessions'))
    process = subprocess.Popen([sys.executable, '-m', 'pixelmend_engine'], env=env,
                               stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    try:
        port = json.loads(process.stdout.readline())['port']
        with httpx.Client(base_url=f'http://127.0.0.1:{port}', headers={'X-PixelMend-Token': token},
                          timeout=30, trust_env=False) as client:
            client.get('/health').raise_for_status()
            data = BytesIO()
            Image.new('RGB', (32, 32), 'white').save(data, format='PNG')
            asset = client.post('/assets', files={'image': ('source.png', data.getvalue())}).json()
            strokes = [{'mode': 'draw', 'points': [{'x': 16, 'y': 16}], 'color': '#ff3b6b',
                        'opacity': 1, 'size': 8, 'hardness': 1}]
            statuses = []
            with client.stream('GET', '/jobs/events', params={'heartbeat': .2}) as response:
                lines = response.iter_lines()
                job_id = client.post('/jobs', data={'asset_id': asset['asset_id'], 'algorithms': '["opencv_telea"]',
                                                    'selection_strokes': json.dumps(strokes)}).json()['job_id']
                for line in lines:
                    if line.startswith('data: '):
                        snapshot = json.loads(line[6:])
                        assert snapshot['job_id'] == job_id
                        statuses.append(snapshot['status'])
                        if snapshot['status'] in ('completed', 'failed'):
                            break
            assert statuses[-1] == 'completed'
    finally:
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def test_supervised_sidecar_reads_secret_from_stdin_and_exits_when_parent_dies(tmp_path):
    token = secrets.token_hex(32)
    env = {k: v for k, v in os.environ.items() if k != 'PIXELMEND_SESSION_TOKEN'}
    env.update(PIXELMEND_MODELS_DIR=str(tmp_path / 'models'), PIXELMEND_SESSIONS_DIR=str(tmp_path / 'sessions'))
    process = subprocess.Popen([sys.executable, '-m', 'pixelmend_engine'], env=env, stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    try:
        process.stdin.write((json.dumps({'token': token}) + '\n').encode())
        process.stdin.flush()
        port = json.loads(process.stdout.readline())['port']
        request = urllib.request.Request(f'http://127.0.0.1:{port}/health', headers={'X-PixelMend-Token': token})
        import time
        for attempt in range(100):
            try:
                with urllib.request.urlopen(request, timeout=2) as response:
                    assert json.load(response) == {'status': 'ok'}
                break
            except OSError:
                if attempt == 99:
                    raise
                time.sleep(.05)
        process.stdin.close()  # What the OS does when Electron is force-quit.
        assert process.wait(timeout=8) is not None
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
