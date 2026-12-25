#!/usr/bin/env python3
"""Local dev server for mandolin-tools. Same as `python3 -m http.server`,
except it tells the browser never to cache anything - plain http.server's
lack of Cache-Control headers means edited .js/.css files can keep loading
stale from the browser's disk cache even in a brand new tab, which is
exactly the kind of thing that wastes an afternoon during active
development."""
import argparse
import errno
import http.client
import http.server
import webbrowser
from pathlib import Path


HEALTH_PATH = "/.well-known/jam-tools"
HEALTH_REPLY = b"Jam Tools"


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(Path(__file__).resolve().parent), **kwargs)

    def do_GET(self):
        if self.path != HEALTH_PATH:
            return super().do_GET()
        # A file:// page can identify this server before switching to HTTP.
        # Only this constant response is readable across origins.
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "null")
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", str(len(HEALTH_REPLY)))
        self.end_headers()
        self.wfile.write(HEALTH_REPLY)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        super().end_headers()


def already_running(port):
    connection = http.client.HTTPConnection("localhost", port, timeout=2)
    try:
        connection.request("GET", HEALTH_PATH)
        response = connection.getresponse()
        return response.status == 200 and response.read(len(HEALTH_REPLY) + 1) == HEALTH_REPLY
    except (OSError, http.client.HTTPException):
        return False
    finally:
        connection.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run the Jam Tools development server")
    parser.add_argument("port", type=int, nargs="?", default=8420)
    parser.add_argument("--bind", default="", help="Address to listen on")
    parser.add_argument("--open", action="store_true", help="Open Jam Tools in the browser")
    args = parser.parse_args()
    url = f"http://localhost:{args.port}/"
    try:
        server = http.server.ThreadingHTTPServer((args.bind, args.port), NoCacheHandler)
    except OSError as error:
        if error.errno != errno.EADDRINUSE:
            raise
        if args.open and already_running(args.port):
            webbrowser.open(url)
            raise SystemExit(0)
        parser.error(f"Port {args.port} is occupied. Try another port with python3 serve.py {args.port + 1}")
    with server:
        print(f"Jam Tools is running at {url}\nKeep this window open. Press Ctrl+C to stop.", flush=True)
        if args.open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
