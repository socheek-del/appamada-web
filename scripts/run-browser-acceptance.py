#!/usr/bin/env python3
"""Start a clean local API, PDF fixture server and preview for browser acceptance."""

from __future__ import annotations

import os
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def free_port() -> int:
    with socket.socket() as server:
        server.bind(("127.0.0.1", 0))
        return server.getsockname()[1]


def wait_for(url: str, process: subprocess.Popen, name: str) -> None:
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"{name} exited early with code {process.returncode}")
        try:
            with urllib.request.urlopen(url, timeout=1):
                return
        except (urllib.error.URLError, TimeoutError, OSError):
            time.sleep(0.1)
    raise TimeoutError(f"{name} did not become ready at {url}")


def stop(processes: list[tuple[str, subprocess.Popen]]) -> None:
    for _, process in reversed(processes):
        try:
            if os.name == "posix":
                os.killpg(process.pid, signal.SIGTERM)
            elif process.poll() is None:
                process.terminate()
        except ProcessLookupError:
            pass
    for name, process in reversed(processes):
        try:
            output, _ = process.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            try:
                if os.name == "posix":
                    os.killpg(process.pid, signal.SIGKILL)
                else:
                    process.kill()
            except ProcessLookupError:
                pass
            try:
                output, _ = process.communicate(timeout=5)
            except subprocess.TimeoutExpired:
                output = "Timed out while collecting server output."
                if process.stdout:
                    process.stdout.close()
        if process.returncode not in (0, -15, -2, 130, 143):
            print(f"{name} output:\n{output[-4000:]}", file=sys.stderr)


def main() -> None:
    processes: list[tuple[str, subprocess.Popen]] = []
    with tempfile.TemporaryDirectory(prefix="appamada-browser-") as temporary:
        database = str(Path(temporary) / "demo.sqlite3")
        ports: set[int] = set()
        while len(ports) < 3:
            ports.add(free_port())
        fixture_port, api_port, web_port = ports
        fixture_origin = f"http://127.0.0.1:{fixture_port}"
        api_origin = f"http://127.0.0.1:{api_port}"
        web_origin = f"http://127.0.0.1:{web_port}"
        environment = os.environ.copy()
        environment.update({
            "APPAMADA_ASSET_HOSTS": "127.0.0.1",
            "APPAMADA_WEB_ORIGIN": web_origin,
            "VITE_APPAMADA_API_ORIGIN": api_origin,
            "APPAMADA_TEST_WEB_ORIGIN": web_origin,
        })
        try:
            subprocess.run([sys.executable, "scripts/seed-demo-catalog.py", "--db", database,
                            "--fixture-origin", fixture_origin], cwd=ROOT, env=environment, check=True)
            fixture = subprocess.Popen([sys.executable, "-m", "http.server", str(fixture_port),
                                        "--bind", "127.0.0.1", "--directory", "fixtures/api"],
                                       cwd=ROOT, env=environment, stdout=subprocess.PIPE,
                                       stderr=subprocess.STDOUT, text=True,
                                       start_new_session=(os.name == "posix"))
            processes.append(("PDF fixture server", fixture))
            api = subprocess.Popen([sys.executable, "-m", "catalog.server", "--db", database,
                                    "--host", "127.0.0.1", "--port", str(api_port)],
                                   cwd=ROOT, env=environment, stdout=subprocess.PIPE,
                                   stderr=subprocess.STDOUT, text=True,
                                   start_new_session=(os.name == "posix"))
            processes.append(("catalog API", api))
            wait_for(f"{fixture_origin}/sample.pdf", fixture, "PDF fixture server")
            wait_for(f"{api_origin}/healthz", api, "catalog API")
            subprocess.run(["npm", "run", "build"], cwd=ROOT, env=environment, check=True)
            preview = subprocess.Popen(["node", "node_modules/vite/bin/vite.js", "preview",
                                        "--host", "127.0.0.1", "--port", str(web_port),
                                        "--strictPort", "--bypass-lock"],
                                       cwd=ROOT, env=environment, stdout=subprocess.PIPE,
                                       stderr=subprocess.STDOUT, text=True,
                                       start_new_session=(os.name == "posix"))
            processes.append(("Vite preview", preview))
            wait_for(web_origin, preview, "Vite preview")
            subprocess.run([sys.executable, "tests/browser_acceptance.py"], cwd=ROOT,
                           env=environment, check=True)
        finally:
            stop(processes)


if __name__ == "__main__":
    main()
