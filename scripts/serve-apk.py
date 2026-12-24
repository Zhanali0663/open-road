# Serves the game straight out of the APK, with the exact-name lookup Android uses. For checking a build.
import http.server, mimetypes, sys, urllib.parse, zipfile
z = zipfile.ZipFile(sys.argv[1])
files = {i.orig_filename: i for i in z.infolist()}
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        path = urllib.parse.unquote(self.path.split('?')[0]).lstrip('/') or 'index.html'
        info = files.get('assets/' + path)
        self.send_response(200 if info else 404)
        if path.endswith('.js'): kind = 'text/javascript'
        else: kind = mimetypes.guess_type(path)[0] or 'application/octet-stream'
        self.send_header('Content-Type', kind)
        self.end_headers()
        if info: self.wfile.write(z.read(info))
        else: print('MISSING', path, flush=True)
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', 4318), H).serve_forever()
