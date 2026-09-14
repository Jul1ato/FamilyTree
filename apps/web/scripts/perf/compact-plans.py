"""Keep every timing sample and one nearest-p95 full plan per query/role/arm."""
import json,math,sys
from pathlib import Path
for name in sys.argv[1:]:
 path=Path(name);data=json.loads(path.read_text());plans=data.get('plans',{})
 for collection in ['samples','writes']:
  rows=data.get(collection,[]);groups={}
  for row in rows:
   if 'plan' not in row:continue
   key=':'.join(str(row.get(k,'')) for k in ['role','read','revisions','bulk'])
   groups.setdefault(collection+':'+key,[]).append(row)
  for key,group in groups.items():
   example=sorted(group,key=lambda r:r['executionMs'])[math.ceil(.95*len(group))-1];plans[key]=example['plan']
   for row in group:
    plan=row.pop('plan');row['planRef']=key;row['planningMs']=plan.get('Planning Time');row['triggers']=plan.get('Triggers',[])
 if plans:data['plans']=plans;data['planContract']='Every execution sample retained. Full plans are the nearest-p95 representative per role/query/arm; trigger timings remain per sample.'
 path.write_text(json.dumps(data,indent=2)+'\n')
