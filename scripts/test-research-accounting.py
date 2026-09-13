#!/usr/bin/env python3
"""Run the accounting migration/RPC tests on a disposable local PostgreSQL cluster.
Uses minimal surrounding tables and the repository's actual legacy job functions,
including the automatic-discovery wrapper. No hosted database or API is contacted.
Requires PostgreSQL 16+ binaries on PATH (or PG_BIN pointing to their directory).
"""
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor

ROOT = Path(__file__).resolve().parents[1]
PG = Path(os.environ.get("PG_BIN", "/opt/homebrew/opt/postgresql@16/bin"))
if not PG.exists():
    PG = Path(shutil.which("initdb") or "").parent

def block(source, start, end="end$$;"):
    a = source.index(start)
    return source[a:source.index(end, a) + len(end)]

with tempfile.TemporaryDirectory(prefix="research-accounting-") as tmp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    def run(*args):
        return subprocess.run(args, check=True, capture_output=True, text=True).stdout
    def sql(value):
        return run(str(PG / "psql"), "-h", "127.0.0.1", "-p", str(port), "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At", "-c", value)
    run(str(PG / "initdb"), "-D", tmp + "/data", "-A", "trust")
    run(str(PG / "pg_ctl"), "-D", tmp + "/data", "-l", tmp + "/postgres.log", "-o", f"-p {port} -h 127.0.0.1 -k {tmp}", "start")
    try:
        source = (ROOT / "supabase/migrations/202609090002_records_research.sql").read_text()
        bootstrap = """create role anon; create role authenticated; create role service_role bypassrls;
        create schema auth; create table auth.users(id uuid primary key);
        create table trees(id uuid primary key,name text,owner_id uuid);
        create table memberships(tree_id uuid,user_id uuid,role text);
        create table persons(id uuid primary key,tree_id uuid,hidden boolean default false,alive boolean default false);
        """
        bootstrap += block(source, "create table research_investigations", "\n);")
        bootstrap += block(source, "create table research_jobs", "\n);")
        bootstrap += block(source, "create unique index research_one_active", ";")
        bootstrap += "create table research_spend(day date,scope text,cents integer default 0,primary key(day,scope));"
        for name in ["research_start", "research_reserve", "research_claim_job", "research_cancel"]:
            bootstrap += block(source, "create function " + name, "$$;" if name == "research_claim_job" else "end$$;")
        bootstrap += """alter table research_jobs add column automatic boolean default false;
        create table branch_discovery_settings(tree_id uuid,enabled boolean);
        create table tree_ai_settings(tree_id uuid,hints_enabled boolean);
        create table branch_proposals(tree_id uuid,status text);
        alter function research_reserve(uuid,uuid,text,integer) rename to research_reserve_base;
        """
        automatic = (ROOT / "supabase/migrations/202609090008_automatic_discovery.sql").read_text()
        bootstrap += block(automatic,"create function research_reserve(")
        bootstrap += "grant all on all tables in schema public to service_role;"
        sql(bootstrap)
        sql((ROOT / "supabase/migrations/202609110001_research_run_accounting.sql").read_text())
        checks = (ROOT / "supabase/tests/research-accounting.sql").read_text().replace("\\set ON_ERROR_STOP on", "")
        sql(checks)
        # Reuse fixture setup, then race two jobs against the same daily allowance.
        setup = checks[:checks.index("select research_start_v2")]
        sql(setup + "commit;")
        sql("""insert into research_investigations(id,tree_id,created_by,person_id,title,context_ids)
        select 'cccccccc-2222-4333-8444-666666666666',tree_id,created_by,person_id,title,context_ids from research_investigations;
        insert into research_jobs(id,investigation_id,created_by,tier,status,lease_token,lease_until,accounting_version,budget_cents)
        select case when id='cccccccc-2222-4333-8444-555555555555' then 'dddddddd-2222-4333-8444-555555555555'::uuid else 'dddddddd-2222-4333-8444-666666666666'::uuid end,id,created_by,'standard','running','eeeeeeee-2222-4333-8444-555555555555',now()+interval '1 hour',2,50 from research_investigations;
        insert into research_usage_days(day,scope,nanos) values(current_date,'global',49900000000);
        """)
        def reserve(suffix):
            return sql(f"""begin;select research_attempt_reserve('dddddddd-2222-4333-8444-{suffix}','eeeeeeee-2222-4333-8444-555555555555','ffffffff-2222-4333-8444-{suffix}','openai','gpt-5.1-2025-11-13','fixture',100000000);select pg_sleep(0.1);commit;""")
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(reserve,["555555555555","666666666666"]))
        assert sum("\nok\n" in r for r in results) == 1, results
        assert sum("global_daily_budget_reached" in r for r in results) == 1, results
        assert sql("select nanos from research_usage_days where scope='global'").strip() == "50000000000"
        print("Accounting migration, settlement, cancellation, permissions, budgets and concurrent reservations passed.")
    finally:
        run(str(PG / "pg_ctl"), "-D", tmp + "/data", "-m", "fast", "stop")
