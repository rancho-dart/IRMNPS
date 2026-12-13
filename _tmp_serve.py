#!/usr/bin/env python3
"""临时预览服务：静态提供 diagram/，并接收交互页「导出 PNG」的 POST 回写。"""
import http.server
import os
import socketserver
import sys
import urllib.parse

ROOT = os.path.dirname(os.path.abspath(__file__))
os.chdir(ROOT)
os.makedirs('images', exist_ok=True)


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_POST(self):
        if not self.path.startswith('/__save/'):
            self.send_response(404)
            self.end_headers()
            return
        name = os.path.basename(urllib.parse.unquote(self.path[len('/__save/'):])) or 'export.png'
        length = int(self.headers.get('Content-Length') or 0)
        data = self.rfile.read(length)
        with open(os.path.join('images', name), 'wb') as f:
            f.write(data)
        self.send_response(200)
        self.send_header('Content-Type', 'text/plain')
        self.end_headers()
        self.wfile.write(b'ok')


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(('127.0.0.1', port), Handler) as srv:
    print(f'serving http://127.0.0.1:{port}/', flush=True)
    srv.serve_forever()
