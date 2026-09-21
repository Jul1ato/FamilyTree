"""Run an isolated native PG/PostgREST fixture and minimal local auth/storage gateway.

The gateway is test infrastructure, not deployed app code. Auth/storage transport
is emulated; application queries use real PostgREST and PostgreSQL RLS.
"""
import base64
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import time
import urllib.request
import urllib.error
from local import run, migrate, query

SECRET='isolated-familytree-performance-fixture-only-secret'
USER='11111111-1111-4111-8111-111111111111'
def token(role='authenticated', user=USER):
    enc=lambda v:base64.urlsafe_b64encode(json.dumps(v).encode()).rstrip(b'=')
    raw=enc({'alg':'HS256','typ':'JWT'})+b'.'+enc({'role':role,'sub':user,'exp':int(time.time())+86400,'iat':int(time.time()),'aal':'aal2','email':'owner@perf.invalid'})
    return (raw+b'.'+base64.urlsafe_b64encode(hmac.new(SECRET.encode(),raw,hashlib.sha256).digest()).rstrip(b'=')).decode()

class Gateway(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_OPTIONS(self):self.reply(204,b'')
    def reply(self,status,body,headers=None):
        self.send_response(status)
        for k,v in (headers or {'Content-Type':'application/json'}).items():
            if k.lower() not in ('transfer-encoding','connection','content-length','server','date','access-control-allow-origin','access-control-allow-headers'):self.send_header(k,v)
        self.send_header('Access-Control-Allow-Origin','http://127.0.0.1:3000')
        self.send_header('Access-Control-Allow-Headers',self.headers.get('Access-Control-Request-Headers','authorization,apikey,content-type,x-client-info'))
        self.send_header('Access-Control-Allow-Methods','GET,HEAD,POST,PATCH,DELETE,OPTIONS')
        self.send_header('Content-Length',str(len(body)));self.end_headers()
        if self.command!='HEAD':self.wfile.write(body)
    def handle_request(self):
        if self.path.startswith('/storage/v1/object/sign/') and self.command=='POST':
            self.rfile.read(int(self.headers.get('Content-Length','0')))
            self.reply(200,b'{"signedURL":"/object/sign/perf-fixture.jpg?token=local"}');return
        if self.path.startswith('/storage/v1/object/sign/'):
            self.reply(200,Path(__file__).with_name('fixture.jpg').read_bytes(),{'Content-Type':'image/jpeg'});return
        if self.path.startswith('/auth/v1/'):
            auth=self.headers.get('Authorization','').removeprefix('Bearer ')
            try:
                head,payload,sig=auth.split('.')
                expected=base64.urlsafe_b64encode(hmac.new(SECRET.encode(),(head+'.'+payload).encode(),hashlib.sha256).digest()).rstrip(b'=').decode()
                if not hmac.compare_digest(sig,expected):raise ValueError()
                claims=json.loads(base64.urlsafe_b64decode(payload+'='*(-len(payload)%4)))
                if claims['exp']<time.time():raise ValueError()
                user={'id':claims['sub'],'aud':'authenticated','role':'authenticated','email':'owner@perf.invalid','app_metadata':{'provider':'email','providers':['email']},'user_metadata':{},'factors':[],'created_at':'2020-01-01T00:00:00Z'}
                self.reply(200,json.dumps(user).encode());return
            except Exception:self.reply(401,b'{"error":"unauthorized"}');return
        if self.path.startswith('/rest/v1/'):
            body=self.rfile.read(int(self.headers.get('Content-Length','0'))) or None
            headers={k:v for k,v in self.headers.items() if k.lower() not in ('host','connection','content-length')}
            req=urllib.request.Request('http://127.0.0.1:55434/'+self.path.removeprefix('/rest/v1/'),data=body,headers=headers,method=self.command)
            try:
                with urllib.request.urlopen(req,timeout=60) as r:self.reply(r.status,r.read(),dict(r.headers))
            except urllib.error.HTTPError as r:self.reply(r.code,r.read(),dict(r.headers))
            return
        self.reply(404,b'{"error":"fixture_endpoint_not_implemented"}')
    do_GET=do_POST=do_PATCH=do_DELETE=do_HEAD=handle_request

if __name__=='__main__':
    binary=os.environ.get('RECORDS_POSTGREST_BIN')
    if not binary:raise SystemExit('Set RECORDS_POSTGREST_BIN to a local PostgREST binary')
    signal.signal(signal.SIGTERM,lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    with tempfile.TemporaryDirectory(prefix='ft-perf-') as temp:
        data=Path(temp)/'db';started=False;process=None
        try:
            run('initdb','-D',str(data),'-A','trust')
            # Production has JIT disabled. Set it at disposable server startup
            # so every pooled PostgREST connection and both comparison arms
            # inherit the same setting, including the original Sources alias.
            run('pg_ctl','-D',str(data),'-l',str(Path(temp)/'postgres.log'),'-o',f'-p 55432 -h 127.0.0.1 -k {temp} -c jit=off','start');started=True
            url='postgresql://127.0.0.1:55432/postgres';migrate(url)
            query(url,'begin;'+Path(__file__).with_name('seed.sql').read_text()+'commit;')
            if os.environ.get('PERF_ARCHIVE_FIXTURE')=='1':query(url,Path(__file__).with_name('seed-review.sql').read_text())
            env={k:v for k,v in os.environ.items() if not k.startswith(('PGRST_','PG'))}
            env.update(PGRST_DB_URI=url,PGRST_DB_SCHEMAS='public',PGRST_DB_ANON_ROLE='anon',PGRST_SERVER_HOST='127.0.0.1',PGRST_SERVER_PORT='55434',PGRST_JWT_SECRET=SECRET,PGRST_DB_POOL='5',PGRST_OPENAPI_MODE='disabled')
            with (Path(temp)/'postgrest.log').open('w') as log:
                process=subprocess.Popen([binary],env=env,stdout=log,stderr=log)
                config={'NEXT_PUBLIC_SUPABASE_URL':'http://127.0.0.1:55433','NEXT_PUBLIC_SUPABASE_ANON_KEY':token('anon'),'SUPABASE_SERVICE_ROLE_KEY':token('service_role'),'NEXT_PUBLIC_SITE_URL':'http://127.0.0.1:3000'}
                Path(__file__).with_name('fixture-env.json').write_text(json.dumps(config))
                session={'access_token':token(),'refresh_token':'fixture-only','expires_at':int(time.time())+86400,'expires_in':86400,'token_type':'bearer','user':{'id':USER,'email':'owner@perf.invalid','app_metadata':{},'user_metadata':{}}}
                cookie='base64-'+base64.urlsafe_b64encode(json.dumps(session).encode()).decode().rstrip('=')
                Path(__file__).with_name('fixture-session.json').write_text(json.dumps({'cookies':[{'name':'sb-127-auth-token','value':cookie,'domain':'127.0.0.1','path':'/','expires':int(time.time())+86400,'httpOnly':False,'secure':False,'sameSite':'Lax'}],'origins':[]}))
                print('Local fixture ready: PostgreSQL 55432, gateway 55433, PostgREST 55434',flush=True)
                ThreadingHTTPServer(('127.0.0.1',55433),Gateway).serve_forever()
        except KeyboardInterrupt:pass
        except subprocess.CalledProcessError as error:
            print((error.stderr or '')[-2500:]);raise SystemExit(1)
        finally:
            if process:process.terminate();process.wait(timeout=10)
            if started:run('pg_ctl','-D',str(data),'stop','-m','fast')
