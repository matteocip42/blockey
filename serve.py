#!/usr/bin/env python3
"""Petit serveur local pour tester Blockey : python3 serve.py  →  http://localhost:5175"""
import functools, http.server, os, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 5175

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()
    def log_message(self, *a):
        pass

Handler.extensions_map.update({'.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml'})
with http.server.ThreadingHTTPServer(('0.0.0.0', PORT), functools.partial(Handler, directory=ROOT)) as srv:
    print(f'Blockey : http://localhost:{PORT}', flush=True)
    srv.serve_forever()
