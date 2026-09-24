"""Matched photo-library comparison on one disposable CI runner. No hosted access."""
import argparse,collections,gzip,json,os,platform,signal,subprocess,sys,time,urllib.request,urllib.error
from pathlib import Path
from local import ROOT,query
p=argparse.ArgumentParser(description=__doc__)
p.add_argument('--output',type=Path,required=True);p.add_argument('--profiles',default='desktop,mobile');p.add_argument('--smoke-only',action='store_true');a=p.parse_args()
profiles=a.profiles.split(',')
if not profiles or any(x not in ['desktop','mobile'] for x in profiles):raise SystemExit('Invalid profiles')
out=a.output.resolve();out.mkdir(parents=True,exist_ok=True)
web=ROOT/'apps/web';scripts=web/'scripts/perf';before='04397ce11580b3b9847c19099829ecbea8a70fde';after=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
env={k:v for k,v in os.environ.items() if not any(s in k for s in ['SUPABASE','UPSTASH','OPENAI','ANTHROPIC','QSTASH','RESEND','CRON_SECRET','PERF_'])}
env.update(PERF_PROFILES=a.profiles,PERF_BASE_URL='http://127.0.0.1:3000')
processes=[];logs=[];status={'before':before,'after':after,'platform':platform.platform(),'profiles':profiles,'complete':False}
def stage(name):
 status['stage']=name;(out/'status.json').write_text(json.dumps(status,indent=2));print(name,flush=True)
def run(args,name,cwd=web,extra=None):
 with (out/(name+'.log')).open('w') as log:subprocess.run(args,cwd=cwd,env={**env,**(extra or {})},stdout=log,stderr=subprocess.STDOUT,check=True)
def start(args,name,extra=None):
 log=(out/(name+'.log')).open('w');logs.append(log);proc=subprocess.Popen(args,cwd=web,env={**env,**(extra or {})},stdout=log,stderr=subprocess.STDOUT,start_new_session=True);processes.append(proc);return proc
def ready(url,proc,allow404=False):
 for _ in range(120):
  if proc.poll() is not None:raise RuntimeError('Fixture exited: '+url)
  try:
   with urllib.request.urlopen(url,timeout=2) as response:
    if response.status<400:return
  except urllib.error.HTTPError as e:
   if allow404 and e.code<500:return
  except Exception:pass
  time.sleep(1)
 raise RuntimeError('Fixture readiness timeout: '+url)
try:
 stage('local correctness')
 run([sys.executable,str(web/'scripts/test-collaboration-db.py')],'database-correctness')
 stage('fixture')
 db=start([sys.executable,str(scripts/'environment.py')],'database');ready('http://127.0.0.1:55433/rest/v1/',db,True)
 query('postgresql://127.0.0.1:55432/postgres',(scripts/'seed-albums.sql').read_text())
 status['jit']=query('postgresql://127.0.0.1:55432/postgres','show jit').strip()
 if status['jit']!='off':raise RuntimeError('Fixture JIT changed')
 redis=start([sys.executable,str(scripts/'redis.py')],'redis')
 for _ in range(30):
  if (scripts/'fixture-redis.json').exists():break
  if redis.poll() is not None:raise RuntimeError('Redis exited')
  time.sleep(1)
 stage('build before and after')
 base=out/'before-worktree';run(['git','worktree','add','--detach',str(base),before],'checkout',cwd=ROOT)
 (base/'apps/web/node_modules').symlink_to(web/'node_modules',target_is_directory=True)
 run(['node',str(scripts/'app.mjs'),'build'],'build-before',cwd=base/'apps/web')
 run(['node',str(scripts/'app.mjs'),'build'],'build-after')
 # app.mjs uses the same local fixture for both worktrees.
 with (out/'before.log').open('w') as log:
  proc=subprocess.Popen(['node',str(scripts/'app.mjs'),'start'],cwd=base/'apps/web',env={**env,'PERF_APP_PORT':'3002'},stdout=log,stderr=subprocess.STDOUT,start_new_session=True);processes.append(proc)
  ready('http://127.0.0.1:3002/login',proc)
 app=start(['node',str(scripts/'app.mjs'),'start'],'after');ready('http://127.0.0.1:3001/login',app)
 proxy=start(['node',str(scripts/'transport.mjs')],'proxy',{'PERF_COMPARE_BEFORE_PORT':'3002'});ready('http://127.0.0.1:3000/login',proxy)
 stage('browser correctness')
 run(['node',str(scripts/'photo-library-correctness.mjs')],'correctness',extra={'PERF_ARTIFACTS':str(out)})
 manifest=str(scripts/'photo-library-journeys.json')
 extra={'PERF_JOURNEYS':manifest,'PERF_APP_COMMIT':f'before={before};after={after}'}
 stage('smoke')
 run(['npm','run','perf:journeys'],'smoke',extra={**extra,'PERF_SMOKE':'1','PERF_SMOKE_EXPIRE':'1','PERF_OUTPUT':str(out/'smoke.json')})
 if not a.smoke_only:
  stage('30 matched blocks')
  run(['npm','run','perf:journeys'],'comparison',extra={**extra,'PERF_OUTPUT':str(out/'comparison.json')})
  r=json.loads((out/'comparison.json').read_text());groups=collections.Counter((s['variant'],s['profile'],s['state']) for s in r['samples'])
  if not r['complete'] or r['journeyFailures'] or len(groups)!=2*len(profiles)*4 or set(groups.values())!={30}:raise RuntimeError('Incomplete benchmark groups')
  if any(s.get('errors') or s.get('httpErrorDetails') for s in r['samples']):raise RuntimeError('Required browser request failed')
 status['complete']=True;stage('complete')
finally:
 for proc in reversed(processes):
  if proc.poll() is None:
   os.killpg(proc.pid,signal.SIGTERM)
   try:proc.wait(timeout=15)
   except subprocess.TimeoutExpired:os.killpg(proc.pid,signal.SIGKILL)
 for log in logs:log.close()
 for path in out.iterdir():
  if path.suffix in ['.json','.log']:
   with gzip.open(str(path)+'.gz','wb') as target:target.write(path.read_bytes())
