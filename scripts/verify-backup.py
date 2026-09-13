#!/usr/bin/env python3
"""Strictly restore a public/auth pg_dump into a disposable native PostgreSQL.

Usage: verify-backup.py backup.sql.gz --pg-bin /path/to/postgresql/17/bin
Never connects to the hosted database. Database contents and logs stay in a
private temporary directory and are removed when the cluster stops.
"""
import argparse
import gzip
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('archive', type=Path)
parser.add_argument('--pg-bin', type=Path, required=True)
args = parser.parse_args()
sql = gzip.open(args.archive, 'rt').read()
# Compare every restored table against its COPY section in the actual archive.
expected = {}
for match in re.finditer(r'^COPY ((?:public|auth)\.\w+) \([^\n]+\) FROM stdin;\n(.*?)^\\\.$', sql, re.M | re.S):
    expected[match[1]] = len(match[2].splitlines())
required = {'public.persons', 'public.trees', 'public.relations', 'auth.users',
            'public.research_investigations', 'public.research_jobs', 'public.research_evidence'}
if not required <= expected.keys():
    raise SystemExit('Backup is missing required table data sections')
if not all(expected[t] > 0 for t in ('public.persons', 'public.trees', 'auth.users')):
    raise SystemExit('Backup is missing core family data')

def run(name, *params, **kwargs):
    return subprocess.run([str(args.pg_bin / name), *params], text=True,
                          capture_output=True, check=True, **kwargs)

with tempfile.TemporaryDirectory(prefix='ft-restore-') as tmp:
    data = str(Path(tmp) / 'db')
    started = False
    try:
        run('initdb', '-D', data, '-A', 'trust', '-U', 'postgres')
        # Unix socket only; no TCP listener or hosted credentials.
        run('pg_ctl', '-D', data, '-l', str(Path(tmp) / 'postgres.log'),
            '-o', f"-k {tmp} -c listen_addresses=''", 'start')
        started = True
        def query(source):
            return run('psql', '-X', '-h', tmp, '-U', 'postgres', '-d', 'postgres',
                       '-v', 'ON_ERROR_STOP=1', '-At', input=source).stdout
        query('''
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role supabase_auth_admin nologin;
create role supabase_storage_admin nologin;
create schema extensions;
create extension "uuid-ossp" with schema extensions;
create extension pgcrypto with schema extensions;
create schema storage;
create function storage.foldername(text) returns text[] language sql immutable as
 $$select (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1]$$;
-- initdb creates an empty public schema; the archive creates its own.
drop schema public;
''')
        # pg_dump --schema omits extension creation, although indexes depend on it.
        # Install pg_trgm immediately after the archive creates its public schema.
        if sql.count('CREATE SCHEMA public;') != 1:
            raise RuntimeError('Unexpected public schema declaration')
        query(sql.replace('CREATE SCHEMA public;', 'CREATE SCHEMA public;\nCREATE EXTENSION pg_trgm WITH SCHEMA public;\nCREATE EXTENSION btree_gin WITH SCHEMA public;'))
        actual = json.loads(query('select json_object_agg(t,n) from (' + ' union all '.join(
            f"select '{table}' as t, count(*) as n from {table}" for table in expected
        ) + ') counts;'))
        if actual != expected:
            raise RuntimeError('Restored table counts differ from the archive')
        query('''
do $$begin
 if exists(select 1 from pg_constraint where connamespace='public'::regnamespace
   and contype='f' and not convalidated) then raise exception 'Unvalidated public foreign key';end if;
 if exists(select 1 from pg_class where relnamespace='public'::regnamespace
   and relname in ('persons','trees','relations','research_investigations','research_evidence','research_jobs','research_attempts')
   and not relrowsecurity) then raise exception 'Missing RLS';end if;
end$$;
-- Dumps deliberately omit ACLs. Grant test-only access so RLS, rather than a
-- missing table grant, must reject an unrelated authenticated principal.
grant usage on schema public,auth to authenticated;
grant select on all tables in schema public to authenticated;
grant execute on all functions in schema public,auth to authenticated;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000099',false);
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000099","role":"authenticated"}',false);
do $$begin
 if (select count(*) from persons)<>0 or (select count(*) from trees)<>0
   or (select count(*) from research_investigations)<>0
   then raise exception 'RLS exposed restored private data to outsider';end if;
end$$;
reset role;
''')
        print(f'PASS strict restore: {len(expected)} tables match archive row counts; foreign keys and RLS verified')
        print('Storage objects and hosted role grants are outside this public/auth backup; restore them separately.')
    except subprocess.CalledProcessError as error:
        # SQL failures may include family data. Keep diagnostics private and emit
        # only the first ERROR summary, never the failing COPY data or SQL text.
        summary = next((line for line in (error.stderr or '').splitlines() if 'ERROR:' in line), 'PostgreSQL operation failed')
        raise SystemExit(summary)
    finally:
        if started:
            run('pg_ctl', '-D', data, 'stop', '-m', 'fast')
