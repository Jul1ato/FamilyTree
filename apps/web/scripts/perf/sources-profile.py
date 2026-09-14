"""Profile a representative isolated source library; never accepts hosted targets."""
import argparse,json,math,os,random,socket,tempfile
from pathlib import Path
from local import local_url,query,run,migrate
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--url');p.add_argument('--output',type=Path,required=True);a=p.parse_args()
roles={'owner':'11111111-1111-4111-8111-111111111111','editor':'22222222-2222-4222-8222-222222222222','viewer':'33333333-3333-4333-8333-333333333333'}
def profile(url):
 local_url(url)
 tree='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';source=query(url,"select perf_fixture_uuid('source-500');").strip()
 # Nested SQL plans expose costs hidden by the outer PL/pgSQL call.
 body=json.loads(query(url,"select to_json(prosrc) from pg_proc where oid='get_tree_source_library(uuid,text,text,integer,uuid,integer)'::regprocedure;").strip())
 body=body[body.index(' with candidates'):body.index(' into result;')]+';'
 cases={'initial':("",'all',1,None,1),'next-page':("",'all',2,None,1),'documents':("",'documents',1,None,1),'person-search':('Synthetic Person 101','all',1,None,1),'detail-relatives':("",'all',1,source,2)}
 samples=[];rng=random.Random(20260914)
 for block in range(-1,30):
  work=[(role,name) for role in roles for name in cases];rng.shuffle(work)
  for role,name in work:
   term,kind,page,source_id,people_page=cases[name]
   constants={'p_people_page':str(people_page),'people_page':str(people_page),'page_number':str(page),'query_text':"'"+term.lower()+"'",'p_kind':"'"+kind+"'",'p_tree':"'"+tree+"'::uuid",'p_source':"'"+source_id+"'::uuid" if source_id else 'null::uuid'}
   sql=body
   for old,new in constants.items():sql=sql.replace(old,new)
   raw=query(url,f"begin read only;set local statement_timeout='15s';set local role authenticated;set local request.jwt.claim.sub='{roles[role]}';explain(analyze,buffers,format json) {sql} rollback;")
   plan=json.loads(raw[raw.index('[\n'):raw.rindex(']')+1])[0]
   if block>=0:samples.append({'block':block,'role':role,'read':name,'executionMs':plan['Execution Time'],'plan':plan})
  print('Source SQL block',block,'complete',flush=True)
 summary=[]
 for role in roles:
  for name in cases:
   rows=sorted((s for s in samples if s['role']==role and s['read']==name),key=lambda s:s['executionMs']);values=[s['executionMs'] for s in rows]
   summary.append({'role':role,'read':name,'samples':len(rows),'p50Ms':(values[14]+values[15])/2,'p95Ms':values[28],'plan':rows[28]['plan']})
 for row in samples:row.pop('plan')
 a.output.write_text(json.dumps({'environment':'Isolated authenticated PostgreSQL; 13,307 synthetic people, 500 sources and 10,000 person links; no hosted data','summary':summary,'samples':samples},indent=2)+'\n')
 print(json.dumps([{k:v for k,v in row.items() if k!='plan'} for row in summary],indent=2))
if a.url:profile(a.url)
else:
 with tempfile.TemporaryDirectory(prefix='familytree-source-profile-') as temp:
  with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
  directory=str(Path(temp)/'db');run('initdb','-D',directory,'-A','trust');run('pg_ctl','-D',directory,'-l',str(Path(temp)/'postgres.log'),'-o',f'-p {port} -k {temp} -h 127.0.0.1','start')
  try:
   url=f'postgresql://127.0.0.1:{port}/postgres';migrate(url)
   query(url,Path(__file__).with_name('seed.sql').read_text());query(url,Path(__file__).with_name('seed-sources.sql').read_text());profile(url)
  finally:run('pg_ctl','-D',directory,'stop','-m','fast')
