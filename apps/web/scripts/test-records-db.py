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
PG = os.environ.get("RECORDS_PG_BIN", "/opt/homebrew/opt/postgresql@16/bin")
def binary(name):
    return shutil.which(name) or str(Path(PG) / name)

def run(args, **kwargs):
    return subprocess.run(args, check=True, text=True, capture_output=True, **kwargs)

with tempfile.TemporaryDirectory(prefix="familytree-records-") as temp:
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
alter default privileges in schema public grant all on functions to anon,authenticated,service_role;
''')
        def order(path):
            # Three legacy "half-step" migrations precede later consumers.
            version = path.name.split("_")[0]
            return int(version)/10 if version in {"00085", "00095", "00215"} else int(version)
        tracked = run(["git", "ls-files", "supabase/migrations"], cwd=ROOT).stdout.splitlines()
        paths = {ROOT / name for name in tracked}
        paths.add(ROOT/"supabase/migrations/202609130001_records_conflict_codes.sql")
        paths.add(ROOT/"supabase/migrations/202609130002_branch_revision_memory.sql")
        paths.add(ROOT/"supabase/migrations/202609141001_tree_read_revisions.sql")
        paths.add(ROOT/"supabase/migrations/202609141002_person_page_projection.sql")
        paths.add(ROOT/"supabase/migrations/202609141003_conditional_payload_places.sql")
        paths.add(ROOT/"supabase/migrations/202609149001_research_note_conflict_code.sql")
        paths.add(ROOT/"supabase/migrations/202609149002_source_library_visibility.sql")
        paths.add(ROOT/"supabase/migrations/202609149003_source_library_person_search.sql")
        paths.add(ROOT/"supabase/migrations/202609260001_scalar_tree_snapshots.sql")
        paths.add(ROOT/"supabase/migrations/202609090002_records_research.sql")
        paths.add(ROOT/"supabase/migrations/202609090003_records_function_permissions.sql")
        paths.add(ROOT/"supabase/migrations/202609090007_branch_discovery.sql")
        paths.add(ROOT/"supabase/migrations/202609090008_automatic_discovery.sql")
        paths.add(ROOT/"supabase/migrations/202609090009_archive_index.sql")
        for path in sorted(paths, key=order):
            run(psql + ["-f", str(path)])
        for name in ("records-research.sql", "branch-discovery.sql", "branch-scheduling-index.sql", "research-accounting.sql", "sourced-updates.sql", "source-library.sql", "polish-locale.sql", "tree-read-revisions.sql", "person-page-projection.sql"):
            run(psql + ["-f", str(ROOT/"supabase/tests"/name)])
            print(f"PASS {name}")
        run(psql, input="""
insert into auth.users(id) values('11111111-1111-4111-8111-111111111111');
insert into trees(id,name,owner_id) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Concurrent fixture','11111111-1111-4111-8111-111111111111');
""")
        def approve(_):
            return run(psql,input="""
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select records_commit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','simultaneous',
'{"persons":[{"ref":"p1","kind":"create","fields":{"name":"One new person"}}],"source":{"title":"One source"}}');
""")
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(approve,range(4)))
        run(psql,input="""
do $$begin
 if (select count(*) from persons)<>1 or (select count(*) from sources)<>1 or (select count(*) from person_sources)<>1 then raise exception 'duplicate concurrent approval';end if;
end$$;
""")
        print("PASS four concurrent approval retries")
        run(psql,input="""
insert into trees(id,name,owner_id) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab','Branch concurrency','11111111-1111-4111-8111-111111111111');
insert into persons(id,tree_id,name,alive) values('aaaaaaaa-0000-4000-8000-000000000009','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab','Anchor',false);
insert into research_investigations(id,tree_id,created_by,person_id,title,context_ids) values('bbbbbbbb-0000-4000-8000-000000000009','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab','11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000009','Concurrent branch',array['aaaaaaaa-0000-4000-8000-000000000009'::uuid]);
insert into research_evidence(id,investigation_id,source_key,data) values('eeeeeeee-0000-4000-8000-000000000009','bbbbbbbb-0000-4000-8000-000000000009','concurrent-source','{}');
select branch_save('dddddddd-0000-4000-8000-000000000009','bbbbbbbb-0000-4000-8000-000000000009',0,branch_tree_revision('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab'),branch_evidence_revision('bbbbbbbb-0000-4000-8000-000000000009'),'{}','{}','[{"evidenceId":"eeeeeeee-0000-4000-8000-000000000009","version":1,"input":{"persons":[{"ref":"new","kind":"create","fields":{"name":"One branch person","alive":false}}],"source":{"title":"One branch source"}},"relationClaims":[]}]');
""")
        def approve_branch(_):
            return run(psql,input="""
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select branch_commit('dddddddd-0000-4000-8000-000000000009',1);
""")
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(approve_branch,range(4)))
        run(psql,input="""
do $$begin
 if (select count(*) from persons where tree_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab')<>2
 or (select count(*) from sources where tree_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab')<>1 then raise exception 'duplicate concurrent branch';end if;
end$$;
""")
        print("PASS four concurrent branch approvals")
        # Disjoint person rows spanning the same two trees contend only on
        # shared revision/hash rows. Every statement must finish without a
        # deadlock or a lost counter increment, even with concurrent imports.
        run(psql,input="""
insert into persons(id,tree_id,name,source_id)
 select md5('concurrency-'||t||'-'||w)::uuid,case when t=1 then 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid else 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab'::uuid end,'Concurrent synthetic',900000+w
 from generate_series(1,2) t cross join generate_series(1,4) w;
create table perf_revision_before as select * from tree_read_revisions;
""")
        def edit_both(worker):
            for _ in range(30):
                run(psql,input=f"""begin;set local statement_timeout='10s';set local lock_timeout='5s';
set local role authenticated;set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
update persons set name=name||'.' where source_id={900001+worker};commit;""")
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(edit_both,range(4)))
        run(psql,input="""do $$begin
 if exists(select 1 from tree_read_revisions r join perf_revision_before b using(tree_id) where r.graph_revision<>b.graph_revision+120) then raise exception 'Lost concurrent revision increment';end if;
end$$;drop table perf_revision_before;""")
        print("PASS 120 concurrent multi-tree edits; no deadlocks or lost revision increments")
        import runpy
        runpy.run_path(str(ROOT/"apps/web/scripts/test-snapshot-consistency.py"))["verify_snapshot_consistency"](psql, run)
        runpy.run_path(str(ROOT/"apps/web/scripts/test-records-http.py"))["verify_http"](psql, run, temp, port)
    except subprocess.CalledProcessError as error:
        print(error.stdout[-4000:] if error.stdout else "")
        print(error.stderr or "")
        raise SystemExit(1)
    finally:
        run([binary("pg_ctl"), "-D", pgdata, "stop", "-m", "fast"])
