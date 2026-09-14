"""Local-only comparison of conditional place lookups in the deployed graph RPC."""
import argparse,json,math,random
from pathlib import Path
from local import local_url,query

p=argparse.ArgumentParser(description=__doc__)
p.add_argument('--url',default='postgresql://127.0.0.1:55432/perf_read_after')
p.add_argument('--output',type=Path,required=True)
a=p.parse_args();local_url(a.url)
tree='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
roles={'owner':'11111111-1111-4111-8111-111111111111','editor':'22222222-2222-4222-8222-222222222222','viewer':'33333333-3333-4333-8333-333333333333'}
source=json.loads(query(a.url,"select to_json(prosrc) from pg_proc where oid='get_tree_payload_slim(uuid,boolean)'::regprocedure;").strip())
replacements={
 'then mp.name else null end':'then (select mp.name from places mp where mp.id = r.marriage_place_id) else null end',
 'coalesce(ep.name, r.end_place_text)':'coalesce((select ep.name from places ep where ep.id = r.end_place_id), r.end_place_text)',
 '        left join places mp on mp.id = r.marriage_place_id\n':'',
 '        left join places ep on ep.id = r.end_place_id\n':'',
}
candidate=source
for old,new in replacements.items():
 if candidate.count(old)!=1:raise RuntimeError('Unexpected deployed RPC shape')
 candidate=candidate.replace(old,new)
def body(value,hidden=False):return value.replace('p_tree_id',f"'{tree}'::uuid").replace('p_include_hidden',str(hidden).lower()).strip().rstrip(';')
samples=[];rng=random.Random(20260914)
for block in range(-1,30):
 work=[(role,name) for role in roles for name in ['original','conditional-places']];rng.shuffle(work)
 for role,name in work:
  sql=body(source if name=='original' else candidate)
  raw=query(a.url,f"begin read only; set local role authenticated;set local request.jwt.claim.sub='{roles[role]}';explain(analyze,buffers,format json) {sql};rollback;")
  plan=json.loads(raw[raw.index('[\n'):raw.rindex(']')+1])[0]
  if block>=0:samples.append({'block':block,'role':role,'read':name,'executionMs':plan['Execution Time'],'plan':plan})
equivalence=[]
for cross in [False,True]:
 for role in roles:
  for hidden in [False,True]:
   fixture=''
   if cross:fixture=f"""insert into trees(id,name,owner_id) values('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Synthetic cross-tree','{roles['owner']}');
insert into places(id,tree_id,name) values('dddddddd-dddd-4ddd-8ddd-dddddddddddd','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Synthetic external place');
insert into persons(id,tree_id,name,hidden) values('cccccccc-cccc-4ccc-8ccc-cccccccccccc','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Synthetic endpoint',true);
insert into relations(tree_id,person1_id,person2_id,kind,marriage_place_id,end_place_id,is_ended,end_place_text) values('{tree}','5d967033-e292-41c9-8a97-b0b59e3de4aa','cccccccc-cccc-4ccc-8ccc-cccccccccccc','partner','dddddddd-dddd-4ddd-8ddd-dddddddddddd','dddddddd-dddd-4ddd-8ddd-dddddddddddd',true,'Synthetic fallback');"""
   sql=f"""begin;{fixture} set local role authenticated;set local request.jwt.claim.sub='{roles[role]}';
with a as ({body(source,hidden)}), b as ({body(candidate,hidden)}) select json_build_object('exact',a.json_build_object::jsonb=b.json_build_object::jsonb,'persons',a.json_build_object::jsonb->'persons'=b.json_build_object::jsonb->'persons','relations',
 (select jsonb_agg(value order by value::text) from jsonb_array_elements(a.json_build_object::jsonb->'relations'))=
 (select jsonb_agg(value order by value::text) from jsonb_array_elements(b.json_build_object::jsonb->'relations'))) from a,b;rollback;"""
   result=json.loads(next(line for line in query(a.url,sql).splitlines() if line.startswith('{')))
   equivalence.append({'role':role,'includeHidden':hidden,'crossTree':cross,**result})
summary=[]
for role in roles:
 for name in ['original','conditional-places']:
  values=sorted(s['executionMs'] for s in samples if s['role']==role and s['read']==name)
  summary.append({'role':role,'read':name,'samples':len(values),'p50Ms':(values[14]+values[15])/2,'p95Ms':values[math.ceil(.95*len(values))-1]})
result={'environment':'Local synthetic fixture; authenticated RLS; original versus conditional unique place lookups; no hosted experiments','summary':summary,'equivalence':equivalence,'samples':samples}
a.output.write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps({'summary':summary,'equivalence':equivalence},indent=2))
if any(not row['exact'] for row in equivalence):raise SystemExit(1)
