"""Read-only release health observation. No query text or family data is recorded."""
import argparse,base64,json,os,re,subprocess,time,urllib.request,urllib.parse
from datetime import datetime,timezone
from pathlib import Path
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--project',required=True);p.add_argument('--minutes',type=int,default=60);p.add_argument('--output',type=Path,required=True);a=p.parse_args()
if not re.fullmatch('[a-z0-9]{20}',a.project) or a.minutes<60:raise SystemExit('Project ref and at least 60 minutes required')
def credential():
 if os.environ.get('SUPABASE_ACCESS_TOKEN'):return os.environ['SUPABASE_ACCESS_TOKEN']
 for account in ['supabase','access-token']:
  r=subprocess.run(['security','find-generic-password','-s','Supabase CLI','-a',account,'-w'],capture_output=True,text=True)
  if r.returncode==0:
   value=r.stdout.strip()
   if value.startswith('go-keyring-base64:'):return base64.b64decode(value.split(':',1)[1]).decode()
   if value.startswith('go-keyring-encoded:'):return bytes.fromhex(value.split(':',1)[1]).decode()
   return value
 raise RuntimeError('Set SUPABASE_ACCESS_TOKEN or sign into Supabase CLI')
token=credential()
def api(path,data=None):
 request=urllib.request.Request('https://api.supabase.com/v1/projects/'+a.project+path,data=None if data is None else json.dumps(data).encode(),headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'})
 with urllib.request.urlopen(request,timeout=40) as response:return json.load(response)
start=datetime.now(timezone.utc);deadline=time.monotonic()+a.minutes*60;samples=[];failures=0
while True:
 now=datetime.now(timezone.utc)
 try:
  health=api('/database/query',{'query':"select xact_rollback,numbackends,current_setting('max_connections')::int capacity from pg_stat_database where datname=current_database()",'read_only':True})[0]
  row={'at':now.isoformat(),**health}
  if samples:row['rollbacksSincePrevious']=max(0,health['xact_rollback']-samples[-1]['xact_rollback'])
  samples.append(row);print(json.dumps(row),flush=True)
 except Exception:failures+=1;print('Health sample unavailable',flush=True)
 a.output.write_text(json.dumps({'startedAt':start.isoformat(),'samples':samples,'sampleFailures':failures,'complete':False},indent=2)+'\n')
 if time.monotonic()>=deadline:break
 time.sleep(min(55,max(0,deadline-time.monotonic())))
end=datetime.now(timezone.utc)
sql="SELECT log_attributes['parsed.application_name'] application,log_attributes['parsed.sql_state_code'] code,count() count,max(timestamp) last_seen FROM logs WHERE source='postgres_logs' AND log_attributes['parsed.error_severity'] IN ('ERROR','FATAL') GROUP BY application,code"
params=urllib.parse.urlencode({'sql':sql,'iso_timestamp_start':start.strftime('%Y-%m-%dT%H:%M:%SZ'),'iso_timestamp_end':end.strftime('%Y-%m-%dT%H:%M:%SZ')})
try:
 errors=api('/analytics/endpoints/logs?'+params);complete=True
except Exception:errors=None;complete=False
stop=any(r.get('application')=='postgrest' and r.get('code') in ['57014','40001','40P01','PT503'] for r in (errors or {}).get('result',[]))
sample_times=[start,*[datetime.fromisoformat(row['at']) for row in samples],end]
max_gap=max((later-earlier).total_seconds() for earlier,later in zip(sample_times,sample_times[1:]))
interrupted=max_gap>120
result={'databaseStopCondition':stop,'observationInterrupted':interrupted,'maxSampleGapSeconds':max_gap,'startedAt':start.isoformat(),'endedAt':end.isoformat(),'samples':samples,'sampleFailures':failures,'errors':errors,'complete':complete}
a.output.write_text(json.dumps(result,indent=2)+'\n');print(json.dumps({'complete':complete,'errors':errors,'sampleFailures':failures}),flush=True)
if not complete or failures or stop or interrupted:raise SystemExit(1)
