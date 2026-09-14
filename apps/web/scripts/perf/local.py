"""Local-only native PostgreSQL harness. Never loads application environment files."""
import os
import shutil
import subprocess
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[4]
PG = Path(os.environ.get('RECORDS_PG_BIN', '/opt/homebrew/opt/postgresql@17/bin'))

def local_url(value):
    url = urlparse(value)
    if url.scheme not in ('postgres', 'postgresql', 'http', 'https') or url.hostname not in ('127.0.0.1', 'localhost', '::1') or url.query or url.fragment:
        raise ValueError('Performance tools require a literal loopback target without connection overrides')
    return value

def run(name, *args, **kwargs):
    return subprocess.run([str(PG / name) if (PG / name).exists() else shutil.which(name), *args], check=True, capture_output=True, text=True, **kwargs)

def query(url, sql):
    local_url(url)
    env = {k:v for k,v in os.environ.items() if not k.startswith('PG')}
    env.update(PGDATABASE=url, PGCONNECT_TIMEOUT='5')
    return run('psql', '-X', '-d', url, '-At', '-v', 'ON_ERROR_STOP=1', input=sql, env=env).stdout

def migrate(url):
    # Reuse exactly the Supabase platform stand-ins in the existing real-DB
    # regression harness; no copied production rows, secrets or remote URLs.
    source = (ROOT/'apps/web/scripts/test-records-db.py').read_text()
    bootstrap = source.split("run(psql, input='''", 1)[1].split("''')", 1)[0]
    query(url, bootstrap)
    def order(path):
        version = path.name.split('_')[0]
        return int(version)/10 if version in {'00085','00095','00215'} else int(version)
    for path in sorted((ROOT/'supabase/migrations').glob('*.sql'), key=order):
        if os.environ.get('PERF_MIGRATION_LIMIT') and int(path.name.split('_')[0])>int(os.environ['PERF_MIGRATION_LIMIT']):continue
        query(url, path.read_text())
    query(url, """create or replace function auth.uid() returns uuid language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),auth.jwt()->>'sub')::uuid$$;""")
