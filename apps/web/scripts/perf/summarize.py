"""Nearest-rank browser percentiles, complete sample/error accounting and budgets."""
import argparse,json,math,statistics
from pathlib import Path
p=argparse.ArgumentParser(description=__doc__);p.add_argument('input',type=Path);p.add_argument('--compare',type=Path);p.add_argument('--output',type=Path,required=True);a=p.parse_args()
def summarize(path):
 data=json.loads(path.read_text());groups={}
 for s in data['samples']:
  for step in [{'name':'entry','usableMs':s.get('startUsable')},*s.get('transitions',[])]:
   key=(s['profile'],s['journey'],s['state'],step['name']);g=groups.setdefault(key,{'profile':key[0],'journey':key[1],'state':key[2],'step':key[3],'samples':0,'failures':0,'values':{}})
   g['samples']+=1;g['failures']+=bool(s.get('error'))
   for metric,value in step.items():
    if metric.endswith('Ms') and isinstance(value,(int,float)) and math.isfinite(value):g['values'].setdefault(metric,[]).append(value)
   if step['name']=='entry':
    for metric in ['bytes','requests']:
     if isinstance(s.get(metric),(int,float)):g['values'].setdefault(metric,[]).append(s[metric])
    for metric in ['lcp']:
     if isinstance(s.get('metrics',{}).get(metric),(int,float)):g['values'].setdefault(metric,[]).append(s['metrics'][metric])
 result=[]
 for key,g in sorted(groups.items()):
  values=g.pop('values');g['metrics']={metric:{'samples':len(v),'p50':statistics.median(v),'p95':sorted(v)[math.ceil(.95*len(v))-1]} for metric,v in values.items()}
  budget=1500 if g['state']=='cold' and g['profile']=='desktop' else 2500 if g['state']=='cold' else 300
  g['usableTargetMs']=budget;g['usableTargetMet']=g['metrics'].get('usableMs',{}).get('p95',float('inf'))<=budget
  feedback=g['metrics'].get('clickToFeedbackMs',g['metrics'].get('feedbackMs'))
  g['feedbackTargetMet']=None if not feedback else feedback['p95']<=100
  result.append(g)
 return {'browser':data['browser'],'viewport':data['viewport'],'journeyRuns':len(data['samples']),'failedRuns':sum(bool(s.get('error')) for s in data['samples']),'httpErrorRuns':sum(bool(s.get('errorDelta',s.get('errors'))) for s in data['samples']),'groups':result}
result=summarize(a.input)
if a.compare:
 before=summarize(a.compare);by={(s['profile'],s['journey'],s['state'],s['step']):s for s in before['groups']};comparisons=[]
 for s in result['groups']:
  b=by.get((s['profile'],s['journey'],s['state'],s['step']))
  if b and 'usableMs' in b['metrics'] and 'usableMs' in s['metrics']:
   old=b['metrics']['usableMs']['p95'];new=s['metrics']['usableMs']['p95'];row={k:s[k] for k in ['profile','journey','state','step']};row.update(beforeP95Ms=old,afterP95Ms=new,deltaMs=new-old)
   if s['journey']=='trees-person-navigation' and s['step']=='tree' and s['state'] in ['warm','within30']:row['treeRegressionStop']=new-old>max(.1*old,50)
   comparisons.append(row)
 result['comparison']=comparisons
result['notes']=['p95 is nearest-rank ceil(.95*n); failures remain counted; no network-idle readiness.','Entry times cover the document/app start route; transition times cover each explicit interaction.','feedbackMs includes Playwright actionability overhead; clickToFeedbackMs, where present, starts at the browser click.','Null/missing optional or refresh milestones are unmeasured, not zero.','Budgets are unchanged; long-running archive/AI/PDF completion is reported separately from immediate feedback.']
a.output.write_text(json.dumps(result,indent=2)+'\n')
print(f"{result['journeyRuns']} runs, {result['failedRuns']} failed runs; {len(result['groups'])} groups")
