"""Repeated read-only SQL plans against the representative local fixture."""
import argparse
import json
import math
import random
from pathlib import Path
from local import local_url, query

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--url',default='postgresql://127.0.0.1:55432/postgres')
parser.add_argument('--output',type=Path,required=True)
parser.add_argument('--person-page',action='store_true')
parser.add_argument('--samples',type=int,default=30)
args=parser.parse_args();local_url(args.url)
if args.samples<30:raise SystemExit('At least 30 measured samples are required')
tree='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
reads={'version':f"select get_tree_version('{tree}')",'graph':f"select get_tree_payload_slim('{tree}',false)",
 'print':f"select get_tree_print_payload('{tree}')",'members':f"select list_tree_member_profiles('{tree}')"}
if args.person_page:reads['person-page']=f"select get_person_page_payload('{tree}','5d967033-e292-41c9-8a97-b0b59e3de4aa',false)"
roles={'owner':'11111111-1111-4111-8111-111111111111','editor':'22222222-2222-4222-8222-222222222222','viewer':'33333333-3333-4333-8333-333333333333'}
samples=[];rng=random.Random(20260913)
for block in range(-1,args.samples):
    work=[(role,sql_name) for role in roles for sql_name in reads];rng.shuffle(work)
    for role,name in work:
        result=query(args.url,f"begin read only; set local role authenticated; set local request.jwt.claim.sub='{roles[role]}'; explain(analyze,buffers,format json) {reads[name]}; rollback;")
        start=result.index('[\n');end=result.rindex(']')+1;plan=json.loads(result[start:end])[0]
        if block>=0:samples.append({'block':block,'role':role,'read':name,'executionMs':plan['Execution Time'],'planningMs':plan['Planning Time'],'plan':plan})
summary=[]
for role in roles:
 for name in reads:
    values=sorted(r['executionMs'] for r in samples if r['role']==role and r['read']==name)
    summary.append({'role':role,'read':name,'samples':len(values),'medianMs':(values[(len(values)-1)//2]+values[len(values)//2])/2,'p95Ms':values[math.ceil(.95*len(values))-1]})
args.output.parent.mkdir(parents=True,exist_ok=True)
args.output.write_text(json.dumps({'environment':'local synthetic fixture; SQL execution excludes HTTP','summary':summary,'samples':samples},indent=2)+'\n')
print(json.dumps(summary,indent=2))
