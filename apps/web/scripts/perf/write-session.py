"""Sustained write latency: warm database sessions, original audit/RLS unchanged."""
import json,math,random,statistics
from pathlib import Path
from local import query,run,local_url
from urllib.parse import urlparse
import argparse
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--url',default='postgresql://127.0.0.1:55432/perf_review');p.add_argument('--output',type=Path,required=True);a=p.parse_args();local_url(a.url)
u=urlparse(a.url);source=u.path.lstrip('/');copy='perf_write_baseline'
if source==copy:raise SystemExit('Source must be the migrated review fixture')
# Never replace an existing database. This creates and removes only its own copy.
run('createdb','-h',u.hostname,'-p',str(u.port or 5432),'-T',source,copy)
rows=[]
try:
 before=a.url.rsplit('/',1)[0]+'/'+copy;query(before,'alter table persons disable trigger read_revision_update;')
 for enabled,url in [(False,before),(True,a.url)]:
  rng=random.Random(20260914);commands=[]
  for block in range(-1,30):
   order=[False,True];rng.shuffle(order)
   for bulk in order:
    tag={'block':block,'revisions':enabled,'bulk':bulk};condition='source_id<=500' if bulk else 'source_id=13307'
    commands.append(f"select '{json.dumps(tag)}'::json;begin;set local role authenticated;set local request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';explain(analyze,buffers,format json) update persons set name=name||' test' where tree_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and {condition};rollback;")
  raw=query(url,'\n'.join(commands));decoder=json.JSONDecoder();position=0;tag=None
  while position<len(raw):
   if raw[position] not in '[{':position+=1;continue
   try:obj,length=decoder.raw_decode(raw[position:]);position+=length
   except ValueError:position+=1;continue
   if isinstance(obj,dict):tag=obj
   elif isinstance(obj,list) and tag is not None:
    if tag['block']>=0:rows.append({**tag,'executionMs':obj[0]['Execution Time'],'plan':obj[0]})
    tag=None
 summary=[]
 for enabled in [False,True]:
  for bulk in [False,True]:
   values=sorted(r['executionMs'] for r in rows if r['revisions']==enabled and r['bulk']==bulk)
   assert len(values)==30
   summary.append({'revisions':enabled,'bulk':bulk,'samples':len(values),'p50Ms':statistics.median(values),'p95Ms':values[math.ceil(.95*len(values))-1]})
 a.output.write_text(json.dumps({'environment':'same local cluster and copied synthetic data; separate warmed psql sessions, one warmup each, rollback-only mutations; no per-sample trigger DDL or new connection','summary':summary,'samples':rows},indent=2)+'\n');print(json.dumps(summary,indent=2))
finally:run('dropdb','-h',u.hostname,'-p',str(u.port or 5432),copy)
