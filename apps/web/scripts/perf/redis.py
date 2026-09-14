"""Ephemeral loopback Redis and HTTPS REST adapter for real cache/limiter Lua."""
import json,os,socket,ssl,subprocess,tempfile,signal
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer

def command(parts):
    with socket.create_connection(('127.0.0.1',55436),timeout=5) as sock:
        encoded=[str(p).encode() for p in parts]
        sock.sendall(b'*'+str(len(encoded)).encode()+b'\r\n'+b''.join(b'$'+str(len(p)).encode()+b'\r\n'+p+b'\r\n' for p in encoded))
        stream=sock.makefile('rb')
        def read():
            prefix=stream.read(1);line=stream.readline().removesuffix(b'\r\n')
            if prefix==b'+':return line.decode()
            if prefix==b'-':raise ValueError(line.decode())
            if prefix==b':':return int(line)
            if prefix==b'$':
                size=int(line)
                if size<0:return None
                value=stream.read(size);stream.read(2);return value.decode()
            if prefix==b'*':return [read() for _ in range(int(line))]
            raise ValueError('Invalid Redis reply')
        return read()

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_POST(self):
        if self.headers.get('authorization')!='Bearer fixture-only':self.send_error(401);return
        def run(parts):
            try:return {'result':command(parts)}
            except Exception as error:return {'error':str(error)}
        try:
            body=json.loads(self.rfile.read(int(self.headers['content-length'])))
            result=[run(p) for p in body] if self.path in ['/pipeline','/multi-exec'] else run(body)
            raw=json.dumps(result).encode();self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
        except Exception:self.send_error(500)

signal.signal(signal.SIGTERM,lambda *_:(_ for _ in ()).throw(KeyboardInterrupt()))
with tempfile.TemporaryDirectory(prefix='ft-perf-redis-') as temp:
    root=Path(temp);cert=root/'cert.pem';key=root/'key.pem'
    subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-keyout',str(key),'-out',str(cert),'-days','2','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    process=subprocess.Popen(['redis-server','--bind','127.0.0.1','--port','55436','--save','','--appendonly','no'],stdout=subprocess.DEVNULL)
    config=Path(__file__).with_name('fixture-redis.json')
    config.write_text(json.dumps({'UPSTASH_REDIS_REST_URL':'https://127.0.0.1:55435','UPSTASH_REDIS_REST_TOKEN':'fixture-only','NODE_EXTRA_CA_CERTS':str(cert)}))
    try:
        server=ThreadingHTTPServer(('127.0.0.1',55435),Handler);context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.load_cert_chain(cert,key);server.socket=context.wrap_socket(server.socket,server_side=True)
        print('Ephemeral Redis 55436; HTTPS REST 55435',flush=True);server.serve_forever()
    except KeyboardInterrupt:pass
    finally:process.terminate();process.wait();config.unlink(missing_ok=True)
