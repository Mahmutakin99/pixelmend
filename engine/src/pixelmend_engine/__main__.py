"""Launch the sidecar on an OS-selected IPv4 loopback port."""

import json
import os
import socket
import sys
import threading


def read_handshake():
    """Electron main sends the session secret as the first stdin line, never via the environment."""
    token = os.environ.pop('PIXELMEND_SESSION_TOKEN', '')
    if token:
        return token, False
    line = sys.stdin.buffer.readline(4096)
    try:
        token = json.loads(line)['token']
    except (ValueError, KeyError, TypeError):
        raise SystemExit('invalid launch handshake') from None
    if not isinstance(token, str):
        raise SystemExit('invalid launch handshake')
    return token, True


def watch_parent(shutdown):
    """The parent holds our stdin open; EOF means it died (even by SIGKILL), so stop too."""
    def run():
        try:
            while sys.stdin.buffer.read(4096):
                pass
        except OSError:
            pass
        shutdown()
        # Native inference cannot be interrupted; never linger as an orphan.
        threading.Timer(5, lambda: os._exit(0)).start()
    threading.Thread(target=run, name='parent-watchdog', daemon=True).start()


def main():
    token, supervised = read_handshake()
    diagnostics = os.environ.pop('PIXELMEND_DIAGNOSTICS', '') == '1'
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(('127.0.0.1', 0))
        listener.listen(128)
        listener.setblocking(False)
        # Report the port before heavy native imports; the parent waits on /health anyway.
        print(json.dumps({'port': listener.getsockname()[1]}), flush=True)
        import uvicorn
        from pixelmend_engine.main import create_app
        app = create_app(session_token=token, diagnostics=diagnostics)
        server = uvicorn.Server(uvicorn.Config(app, log_level='warning', access_log=False))
        app.state.request_shutdown = lambda: setattr(server, 'should_exit', True)
        if supervised:
            watch_parent(app.state.request_shutdown)
        server.run(sockets=[listener])


if __name__ == '__main__':
    main()
