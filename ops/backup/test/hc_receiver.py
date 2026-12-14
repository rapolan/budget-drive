"""Stand-in for Healthchecks.io in the CI backup tests.

Listens on 127.0.0.1 only and appends one line per request to a log file:
    METHOD PATH BODY
Never contacts the internet. Usage: python3 hc_receiver.py PORT LOGFILE
"""
import http.server
import sys

PORT = int(sys.argv[1])
LOG = sys.argv[2]


class Handler(http.server.BaseHTTPRequestHandler):
    def _handle(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length).decode("utf-8", "replace") if length else ""
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(f"{self.command} {self.path} {body}\n")
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"OK")

    do_GET = _handle
    do_POST = _handle
    do_HEAD = _handle

    def log_message(self, *args):
        pass


http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
