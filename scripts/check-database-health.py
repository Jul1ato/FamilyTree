#!/usr/bin/env python3
"""Bounded, read-only checks using the existing backup database connection.
GitHub Actions reports a failed run on excessive rollback rate, unsafe custom
conflict codes, connection pressure or loss of connectivity. No personal data
or credentials are printed. Scheduling can be delayed by GitHub Actions.
"""
import json
import os
import subprocess
import time
from urllib.parse import parse_qs, unquote, urlsplit

url=os.environ['SUPABASE_DB_URL']
query="""
select json_build_object(
 'rollbacks',xact_rollback,'reset',stats_reset,
 'connections',(select count(*) from pg_stat_activity),
 'max_connections',current_setting('max_connections')::integer,
 'unsafe_conflicts',(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.prokind='f' and p.prosrc ~ 'errcode[[:space:]]*=[[:space:]]*''40001''')
) from pg_stat_database where datname=current_database();
"""
def sample():
    # PGDATABASE is a database name, not a reliable URI connection interface.
    # Split the existing backup URI into libpq environment variables so its
    # password stays out of command arguments and diagnostic output.
    connection=urlsplit(url.strip())
    if connection.scheme not in ('postgres', 'postgresql') or not connection.hostname:
        raise RuntimeError('Database health requires a PostgreSQL connection URI')
    options=parse_qs(connection.query)
    env={**os.environ,
         'PGHOST':connection.hostname,'PGPORT':str(connection.port or 5432),
         'PGUSER':unquote(connection.username or 'postgres'),
         'PGPASSWORD':unquote(connection.password or ''),
         'PGDATABASE':unquote(connection.path.lstrip('/') or 'postgres'),
         'PGSSLMODE':options.get('sslmode',['require'])[0],
         'PGCONNECT_TIMEOUT':'10',
         'PGOPTIONS':'-c default_transaction_read_only=on -c statement_timeout=5000'}
    r=subprocess.run(['psql','-X','-At','-v','ON_ERROR_STOP=1'],input=query,text=True,
                     capture_output=True,env=env,timeout=15)
    if r.returncode:raise RuntimeError('Database health query failed')
    return json.loads(r.stdout)
try:
    first=sample();started=time.monotonic();time.sleep(10);last=sample()
    if first['reset']!=last['reset']:raise RuntimeError('Database stats reset during measurement; rerun check')
    rate=max(0,last['rollbacks']-first['rollbacks'])/(time.monotonic()-started)
    if rate>10:raise RuntimeError(f'Database rollback storm: {rate:.1f} per second')
    if last['unsafe_conflicts']:raise RuntimeError('Application functions raise retryable 40001 conflicts')
    if last['connections']>=last['max_connections']*.85:raise RuntimeError('Database connections exceed 85% of capacity')
    print(f"PASS database health: {rate:.2f} rollbacks/s; {last['connections']}/{last['max_connections']} connections; safe conflict codes")
except Exception as error:
    # Never print libpq diagnostics, which may contain connection credentials.
    if isinstance(error,RuntimeError):print(f'::error::{error}')
    else:print('::error::Database health check failed or timed out')
    raise SystemExit(1)
