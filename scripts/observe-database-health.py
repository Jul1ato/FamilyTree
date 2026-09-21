#!/usr/bin/env python3
"""Continuous read-only release observation using the existing CI backup connection.

This captures counters/capacity only. Supabase ERROR/FATAL logs for the exact
window must still be audited before accepting the release gate.
"""
import json
import os
from pathlib import Path
import subprocess
import time
from urllib.parse import parse_qs, unquote, urlsplit

connection=urlsplit(os.environ['SUPABASE_DB_URL'].strip())
if connection.scheme not in ('postgres','postgresql') or not connection.hostname:
 raise SystemExit('A database connection URI is required')
options=parse_qs(connection.query)
env={**os.environ,'PGHOST':connection.hostname,'PGPORT':str(connection.port or 5432),
 'PGUSER':unquote(connection.username or 'postgres'),'PGPASSWORD':unquote(connection.password or ''),
 'PGDATABASE':unquote(connection.path.lstrip('/') or 'postgres'),
 'PGSSLMODE':options.get('sslmode',['require'])[0],'PGCONNECT_TIMEOUT':'10',
 'PGOPTIONS':'-c default_transaction_read_only=on -c statement_timeout=5000'}
query="""select json_build_object('at',clock_timestamp(),'rollbacks',xact_rollback,
 'reset',stats_reset,'connections',(select count(*) from pg_stat_activity),
 'capacity',current_setting('max_connections')::integer)
 from pg_stat_database where datname=current_database();"""
output=Path(os.environ.get('HEALTH_OUTPUT','health-observation.json'))
result={'complete':False,'logAuditRequired':True,'samples':[],'sampleFailures':0}
started=time.monotonic()
try:
 while True:
  try:
   response=subprocess.run(['psql','-X','-At','-v','ON_ERROR_STOP=1'],input=query,
    text=True,capture_output=True,env=env,timeout=15)
   if response.returncode:raise RuntimeError('Read-only health sample failed')
   row=json.loads(response.stdout)
   result['samples'].append(row)
   print(json.dumps(row),flush=True)
  except Exception:
   result['sampleFailures']+=1
   print('Health sample unavailable',flush=True)
  output.write_text(json.dumps(result,indent=2)+'\n')
  if time.monotonic()-started>=3600:break
  time.sleep(min(55,max(0,3600-(time.monotonic()-started))))
 from datetime import datetime
 samples=result['samples']
 times=[datetime.fromisoformat(row['at']) for row in samples]
 gaps=[(b-a).total_seconds() for a,b in zip(times,times[1:])]
 duration=(times[-1]-times[0]).total_seconds() if len(times)>1 else 0
 rates=[max(0,b['rollbacks']-a['rollbacks'])/gap for a,b,gap in zip(samples,samples[1:],gaps) if gap>0]
 result.update(complete=True,startedAt=samples[0]['at'] if samples else None,
  endedAt=samples[-1]['at'] if samples else None,durationSeconds=duration,
  maxSampleGapSeconds=max(gaps,default=0),maxRollbackRate=max(rates,default=0),
  statsReset=any(row['reset']!=samples[0]['reset'] for row in samples),
  connectionPressure=any(row['connections']>=row['capacity']*.85 for row in samples))
 result['observationPassed']=bool(samples) and duration>=3595 and result['maxSampleGapSeconds']<=120 and not result['sampleFailures'] and not result['statsReset'] and not result['connectionPressure'] and result['maxRollbackRate']<=10
finally:
 output.write_text(json.dumps(result,indent=2)+'\n')
if not result.get('observationPassed'):raise SystemExit(1)
