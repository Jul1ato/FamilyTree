"""Profile the bounded ancestor picker under authenticated RLS, locally only."""
import argparse,json,math,random
from pathlib import Path
from local import local_url,query
p=argparse.ArgumentParser(description=__doc__)
p.add_argument('--url',default='postgresql://127.0.0.1:55432/postgres')
p.add_argument('--output',type=Path,required=True)
a=p.parse_args();local_url(a.url)
roles={'owner':'11111111-1111-4111-8111-111111111111','editor':'22222222-2222-4222-8222-222222222222','viewer':'33333333-3333-4333-8333-333333333333'}
reads={'initial':"",'search':" and name ilike '%Synthetic%'"}
rng=random.Random(20260914);samples=[]
for block in range(-1,30):
 work=[(role,name) for role in roles for name in reads];rng.shuffle(work)
 for role,name in work:
  sql=f"begin read only;set local role authenticated;set local request.jwt.claim.sub='{roles[role]}';explain(analyze,buffers,format json) select id,name,birth_date from persons where tree_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and alive=false and hidden=false{reads[name]} order by source_id asc nulls last,id asc limit 30;rollback;"
  raw=query(a.url,sql);plan=json.loads(raw[raw.index('[\n'):raw.rindex(']')+1])[0]
  if block>=0:samples.append({'block':block,'role':role,'read':name,'executionMs':plan['Execution Time'],'plan':plan})
summary=[]
for role in roles:
 for name in reads:
  rows=sorted((s for s in samples if s['role']==role and s['read']==name),key=lambda s:s['executionMs']);values=[s['executionMs'] for s in rows]
  summary.append({'role':role,'read':name,'samples':len(rows),'p50Ms':(values[14]+values[15])/2,'p95Ms':values[28],'plan':rows[28]['plan']})
for sample in samples:sample.pop('plan')
a.output.write_text(json.dumps({'environment':'Local synthetic 13,307-person PostgreSQL 17 fixture; authenticated RLS; no hosted experiment','summary':summary,'samples':samples},indent=2)+'\n')
print(json.dumps([{k:v for k,v in s.items() if k!='plan'} for s in summary],indent=2))
