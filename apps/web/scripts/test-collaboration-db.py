#!/usr/bin/env python3
"""Run real PostgreSQL migrations/RLS tests in an isolated native PG16 cluster.
Supabase-owned auth/storage surfaces are minimal test stand-ins. No remote DB
or environment credentials are read. Requires initdb, pg_ctl and psql on PATH.
"""
from pathlib import Path
import os
import shutil
import socket
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor

ROOT = Path(__file__).resolve().parents[3]
PG = os.environ.get("COLLABORATION_PG_BIN", "/opt/homebrew/opt/postgresql@16/bin")
def binary(name):
    return shutil.which(name) or str(Path(PG) / name)

def run(args, **kwargs):
    return subprocess.run(args, check=True, text=True, capture_output=True, **kwargs)

with tempfile.TemporaryDirectory(prefix="familytree-collaboration-") as temp:
    pgdata = str(Path(temp) / "db")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = str(sock.getsockname()[1])
    run([binary("initdb"), "-D", pgdata, "-A", "trust"])
    run([binary("pg_ctl"), "-D", pgdata, "-l", str(Path(temp)/"postgres.log"), "-o", f"-p {port} -k {temp} -h 127.0.0.1", "start"])
    psql = [binary("psql"), "-h", temp, "-p", port, "-d", "postgres", "-v", "ON_ERROR_STOP=1"]
    try:
        run(psql, input='''
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create schema storage; create schema extensions;
create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',created_at timestamptz default now(),last_sign_in_at timestamptz);
create table auth.mfa_factors(id uuid primary key,user_id uuid,status text);
create table auth.sessions(id uuid primary key,user_id uuid);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create function auth.email() returns text language sql stable as $$select auth.jwt()->>'email'$$;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid primary key,bucket_id text,name text,owner uuid);
create function storage.foldername(text) returns text[] language sql as $$select string_to_array($1,'/')$$;
grant usage on schema public,auth,storage,extensions to authenticated,anon,service_role;
grant all on all tables in schema auth,storage to service_role;
alter default privileges in schema public grant all on tables to authenticated,service_role;
alter default privileges in schema public grant all on sequences to authenticated,service_role;
''')
        def order(path):
            # Three legacy "half-step" migrations precede later consumers.
            version = path.name.split("_")[0]
            return int(version)/10 if version in {"00085", "00095", "00215"} else int(version)
        for path in sorted((ROOT/"supabase/migrations").glob("*.sql"), key=order):
            run(psql + ["-f", str(path)])
        for name in ("collaboration.sql", "collaboration-permissions.sql", "collaboration-hosted-uuid.sql", "sourced-updates.sql", "source-library.sql", "shared-albums.sql", "photo-library.sql"):
            run(psql + ["-f", str(ROOT/"supabase/tests"/name)])
            print(f"PASS {name}")
        # Two simultaneous writes must never exchange their explanations;
        # two retries of the same deletion must commit only once.
        run(psql, input="""
insert into auth.users(id) values('11111111-1111-4111-8111-111111111111');
insert into trees(id,name,owner_id) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Concurrent fixture','11111111-1111-4111-8111-111111111111');
insert into collaboration_settings values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
insert into persons(id,tree_id,name) select ('aaaaaaaa-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Person '||i from generate_series(1,3)i;
""")
        def mutation(index, delete=False):
            person = f"aaaaaaaa-0000-4000-8000-{index:012}"
            operation = f"bbbbbbbb-0000-4000-8000-{index:012}"
            payload = (f"jsonb_build_object('id','{person}')" if delete else
                       f"jsonb_build_object('id','{person}','expectedUpdatedAt',(select updated_at from persons where id='{person}'),'patch',jsonb_build_object('name','Updated {index}'))")
            return run(psql, input=f"""
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select collaboration_mutate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','{operation}','person.{'delete' if delete else 'update'}',{payload},jsonb_build_object('body','Reason {index}'));
""")
        with ThreadPoolExecutor(max_workers=4) as pool:
            jobs = [pool.submit(mutation, 1), pool.submit(mutation, 2),
                    pool.submit(mutation, 3, True), pool.submit(mutation, 3, True)]
            for job in jobs:
                job.result()
        run(psql, input="""
do $$ begin
 if (select count(*) from collaboration_posts where body like 'Reason %')<>3 then raise exception 'duplicate concurrent explanation'; end if;
 if (select count(*) from change_log where action='delete' and entity_type='person')<>1 then raise exception 'duplicate concurrent deletion'; end if;
 if exists(select 1 from collaboration_posts p join collaboration_changes cc on cc.discussion_id=p.discussion_id join change_log cl on cl.id=cc.change_id where right(cl.person_id::text,1)<>right(p.body,1)) then raise exception 'explanation attached to another operation'; end if;
end $$;
""")
        print("PASS concurrent edits and duplicate deletion requests")
    except subprocess.CalledProcessError as error:
        print(error.stdout[-4000:] if error.stdout else "")
        print(error.stderr or "")
        raise SystemExit(1)
    finally:
        run([binary("pg_ctl"), "-D", pgdata, "stop", "-m", "fast"])
