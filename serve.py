#!/usr/bin/env python3
"""Local dev server for mandolin-tools. Same as `python3 -m http.server`,
except it tells the browser never to cache anything - plain http.server's
lack of Cache-Control headers means edited .js/.css files can keep loading
stale from the browser's disk cache even in a brand new tab, which is
exactly the kind of thing that wastes an afternoon during active
development."""
import http.server
import sys


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8420
    http.server.test(HandlerClass=NoCacheHandler, port=port)
