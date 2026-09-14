"""Local-only nested SQL comparison and write-overhead review; all edits roll back."""
import argparse,json,math,random
from pathlib import Path
from local import query,local_url
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--url',default='postgresql://127.0.0.1:55432/postgres');p.add_argument('--output',type=Path,required=True)
p.add_argument('--writes-only',action='store_true')
a=p.parse_args();local_url(a.url)
tree='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
roles={'owner':'11111111-1111-4111-8111-111111111111','editor':'22222222-2222-4222-8222-222222222222','viewer':'33333333-3333-4333-8333-333333333333'}
source=json.loads(query(a.url,"select to_json(prosrc) from pg_proc where oid='get_tree_payload_slim(uuid,boolean)'::regprocedure;").strip())
original=source.replace('p_tree_id',f"'{tree}'::uuid").replace('p_include_hidden','false').strip().rstrip(';')
candidate=original.replace('  select json_build_object(',f"  , visible_people as materialized (select * from persons where tree_id='{tree}' and not hidden)\n  select json_build_object(",1)
candidate=candidate.replace('from persons\n          left join','from visible_people persons\n          left join')
candidate=candidate.replace('from relations r\n', 'from relations r\n        join visible_people v1 on v1.id=r.person1_id\n        join visible_people v2 on v2.id=r.person2_id\n')
reads={'graph-nested-original':original,'graph-visible-set-candidate':candidate,
 'photos-page':f"select id,person_id,storage_path from person_photos where tree_id='{tree}' order by created_at desc,id limit 48 offset 48",
 'photos-count':f"select count(*) from person_photos where tree_id='{tree}'",
 'records-count':f"select status,count(*) from record_hints where tree_id='{tree}' group by status",
 'changes-page':f"select * from list_tree_changes('{tree}')",
 'member-activity':f"select * from member_activity_days('{tree}','{roles['editor']}',now()-interval '365 days','UTC')",
 'inbox':f"select collaboration_api('{tree}','inbox','{{}}')"}
def plan(sql):
 raw=query(a.url,sql);start=raw.index('[\n');end=raw.rindex(']')+1
 return json.loads(raw[start:end])[0]
query(a.url,f"insert into collaboration_settings(tree_id,enabled) values('{tree}',true) on conflict(tree_id) do update set enabled=true")
if a.writes_only:reads={}
samples=[];rng=random.Random(20260914)
for block in range(-1,30):
 work=[(r,n) for r in roles for n in reads];rng.shuffle(work)
 for role,name in work:
  value=plan(f"begin read only; set local role authenticated;set local request.jwt.claim.sub='{roles[role]}'; explain(analyze,buffers,format json) {reads[name]};rollback;")
  if block>=0:samples.append({'block':block,'role':role,'read':name,'executionMs':value['Execution Time'],'plan':value})
# The candidate must also preserve allowed cross-tree endpoints. Compare
# normalized relation multisets (the RPC specifies no relation ordering).
equivalence=[]
for cross in [False,True]:
 for role in roles:
  fixture=''
  if cross:fixture=f"""insert into trees(id,name,owner_id) values('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Synthetic cross-tree','{roles['owner']}');
insert into persons(id,tree_id,name) values('cccccccc-cccc-4ccc-8ccc-cccccccccccc','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Synthetic endpoint');
insert into relations(tree_id,person1_id,person2_id,kind) values('{tree}','5d967033-e292-41c9-8a97-b0b59e3de4aa','cccccccc-cccc-4ccc-8ccc-cccccccccccc','parent_child');"""
  sql=f"""begin;{fixture} set local role authenticated;set local request.jwt.claim.sub='{roles[role]}';
with a as ({original}), b as ({candidate}) select json_build_object('persons',a.json_build_object::jsonb->'persons'=b.json_build_object::jsonb->'persons','relations',
 (select jsonb_agg(value order by value::text) from jsonb_array_elements(a.json_build_object::jsonb->'relations'))=
 (select jsonb_agg(value order by value::text) from jsonb_array_elements(b.json_build_object::jsonb->'relations'))) from a,b;rollback;"""
  raw=query(a.url,sql); value=json.loads(next(line for line in raw.splitlines() if line.startswith('{')))
  equivalence.append({'crossTreeEndpoint':cross,'role':role,**value})
# Compare with and without only the additive revision triggers. Original audit,
# recovery hashing and RLS all remain enabled in both arms. No writes commit.
writes=[]
for block in range(-1,30):
 work=[(enabled,bulk) for enabled in [False,True] for bulk in [False,True]];rng.shuffle(work)
 for enabled,bulk in work:
  disable='' if enabled else 'alter table persons disable trigger read_revision_update;'
  condition='source_id<=500' if bulk else 'source_id=13307'
  result=plan(f"begin;{disable} set local role authenticated;set local request.jwt.claim.sub='{roles['editor']}';explain(analyze,buffers,format json) update persons set name=name||' test' where tree_id='{tree}' and {condition};rollback;")
  if block>=0:writes.append({'block':block,'revisions':enabled,'bulk':bulk,'executionMs':result['Execution Time'],'plan':result})
def stats(rows):
 values=sorted(r['executionMs'] for r in rows);return {'samples':len(values),'p50Ms':(values[14]+values[15])/2,'p95Ms':values[math.ceil(.95*len(values))-1]}
summary=[{'role':r,'read':n,**stats([s for s in samples if s['role']==r and s['read']==n])} for r in roles for n in reads]
writeSummary=[{'revisions':enabled,'bulk':bulk,**stats([s for s in writes if s['revisions']==enabled and s['bulk']==bulk])} for enabled in [False,True] for bulk in [False,True]]
a.output.write_text(json.dumps({'environment':'local synthetic, authenticated RLS; rollback-only mutations; nested plans exclude HTTP','summary':summary,'equivalence':equivalence,'writeSummary':writeSummary,'samples':samples,'writes':writes},indent=2)+'\n')
print(json.dumps({'summary':summary,'equivalence':equivalence,'writeSummary':writeSummary},indent=2))
