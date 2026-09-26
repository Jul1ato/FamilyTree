"""Sequential, reproducible browser comparison on a disposable local runner.

No hosted credentials, migrations, genealogy, or deployment commands are used.
Requires the real PostgreSQL/PostgREST fixture tools and installed Playwright.
"""
import argparse
import collections
import gzip
import hashlib
import json
import os
from pathlib import Path
import platform
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request

from local import ROOT, query
from block_recovery import recover_blocks, collect_blocks

BASELINE = '6dbcaa745508829ab5526ca5f8a2213339b21826'
SOURCES_BASELINE = '4168cc9224b8b51472aaaba52410ae55aac47d11'
WEB = ROOT/'apps/web'
SCRIPTS = WEB/'scripts/perf'
p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--output', type=Path, required=True)
p.add_argument('--suite', choices=['all','main','sources','print'], default='all')
p.add_argument('--profiles', default='desktop,mobile')
p.add_argument('--smoke-only', action='store_true', help='Validate all setups/selectors without accepted timing samples')
p.add_argument('--resume-sources', type=Path, action='append', default=[], help='Original Sources raw JSON from this same machine; repeat for each prior fragment')
p.add_argument('--resume-main-before', type=Path, action='append', default=[], help='Original main-page baseline raw JSON from this same machine')
p.add_argument('--resume-main-after', type=Path, action='append', default=[], help='Original main-page after raw JSON from this same machine')
p.add_argument('--confirm-same-host', action='store_true', help='Attest that legacy fragments without a host fingerprint were captured on this machine')
a = p.parse_args()
if a.resume_sources and (a.suite != 'sources' or a.smoke_only):
 p.error('Sources recovery requires --suite sources and measured runs')
if (a.resume_main_before or a.resume_main_after) and (a.suite != 'main' or a.smoke_only):
 p.error('Main recovery requires --suite main and measured runs')
profiles = a.profiles.split(',')
if not profiles or len(set(profiles)) != len(profiles) or any(value not in ['desktop','mobile'] for value in profiles):
 p.error('Profiles must be distinct desktop/mobile values')
output = a.output.resolve()
output.mkdir(parents=True, exist_ok=True)
env = {key:value for key,value in os.environ.items() if not any(secret in key for secret in ['SUPABASE','UPSTASH','OPENAI','ANTHROPIC','QSTASH','RESEND','CRON_SECRET'])}
env['PERF_ARCHIVE_FIXTURE'] = '1'
env['PERF_PROFILES'] = a.profiles
processes = []
handles = []
after_commit = subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
status = {'startedAt':time.time(),'afterCommit':after_commit,'baselineCommit':BASELINE,'sourcesBaselineCommit':SOURCES_BASELINE,'platform':platform.platform(),'machine':platform.machine(),'smokeOnly':a.smoke_only,'suite':a.suite,'profiles':profiles,'complete':False}
status['hostFingerprint']=hashlib.sha256(platform.node().encode()).hexdigest()
resume_groups={'sources':[],'before':[],'after':[]}
resume_inputs=[(kind,path) for kind,paths in [('sources',a.resume_sources),('before',a.resume_main_before),('after',a.resume_main_after)] for path in paths]
if resume_inputs and subprocess.check_output(['git','status','--porcelain'],cwd=ROOT,text=True).strip():
 raise RuntimeError('Recovery requires a clean committed checkout')
source_journeys=json.loads((SCRIPTS/'sources-journeys.json').read_text())
for kind,raw_path in resume_inputs:
 raw_path=raw_path.resolve()
 prior=json.loads((raw_path.parent/'status.json').read_text())
 report=json.loads(raw_path.read_text())
 if report.get('recoveredBlocks'):raise RuntimeError('Supply original raw fragments, not an already-combined report')
 if prior.get('platform')!=status['platform'] or prior.get('machine')!=status['machine'] or prior.get('databaseJit')!='off':
  raise RuntimeError('Recovery requires the same machine/platform and JIT-off fixture')
 prior_host=prior.get('hostFingerprint')
 if prior_host!=status['hostFingerprint'] and (prior_host or not a.confirm_same_host):
  raise RuntimeError('Host differs, or legacy host provenance needs --confirm-same-host')
 previous_commit=prior['afterCommit']
 expected_commit=f'before={SOURCES_BASELINE};after={previous_commit}' if kind=='sources' else BASELINE if kind=='before' else previous_commit
 manifest_name={'sources':'sources-journeys.json','before':'baseline-6dbcaa7-journeys.json','after':'all-journeys.json'}[kind]
 if report.get('applicationCommit')!=expected_commit:raise RuntimeError('Unexpected baseline/application provenance')
 if prior.get('baselineCommit')!=BASELINE or prior.get('sourcesBaselineCommit')!=SOURCES_BASELINE:
  raise RuntimeError('Frozen comparison revisions changed')
 if report.get('manifestSha256')!=hashlib.sha256((SCRIPTS/manifest_name).read_bytes()).hexdigest():
  raise RuntimeError('Journey manifest changed')
 changed=subprocess.check_output(['git','diff','--name-only',previous_commit,after_commit],cwd=ROOT,text=True).splitlines()
 allowed={'AGENTS.md','apps/web/scripts/perf/compare.py','apps/web/scripts/perf/block_recovery.py','apps/web/scripts/perf/test_block_recovery.py'}
 if any(path not in allowed and not path.startswith('docs/') for path in changed):
  raise RuntimeError('Application, fixture or measurement engine changed; recovery prohibited')
 label=f'{raw_path.parent.name}/{raw_path.name}'
 resume_groups[kind].append((label,report))
 status.setdefault('recoveryInputs',[]).append({'kind':kind,'rawReport':str(raw_path),'sha256':hashlib.sha256(raw_path.read_bytes()).hexdigest(),
  'afterCommit':previous_commit,'sameHostAttested':not bool(prior_host),'verifiedNonApplicationChanges':changed})
for kind,reports in resume_groups.items():
 if reports:
  manifest_name={'sources':'sources-journeys.json','before':'baseline-6dbcaa7-journeys.json','after':'all-journeys.json'}[kind]
  recover_blocks(reports,json.loads((SCRIPTS/manifest_name).read_text()),profiles,allow_briefing_failure=kind!='sources')
resume_reports=resume_groups['sources']

def stage(name):
 status.update(stage=name,updatedAt=time.time())
 (output/'status.json').write_text(json.dumps(status,indent=2)+'\n')
 print(name,flush=True)

def run(args, name, extra=None, cwd=WEB):
 attempt=0
 while True:
  try:
   with (output/(name+'.log')).open('w') as log:
    subprocess.run(args,cwd=cwd,env={**env,**(extra or {})},stdout=log,stderr=subprocess.STDOUT,check=True)
   return
  except subprocess.CalledProcessError:
   # These read-only setup checks restart in full after sleep. Timed runs
   # are recovered separately, preserving every completed block.
   report_path=Path((extra or {}).get('PERF_OUTPUT',''))
   retryable=name in ['sources-correctness','state-correctness'] or (extra or {}).get('PERF_SMOKE')=='1'
   if not retryable or not report_path.is_file():raise
   report=json.loads(report_path.read_text())
   if not report.get('continuity',{}).get('interruption') or report.get('journeyFailures',0):raise
   attempt+=1
   saved=f'{name}-sleep-{attempt}'
   report_path.rename(output/(saved+'.json'))
   (output/(name+'.log')).rename(output/(saved+'.log'))
   status.setdefault('interruptedSetupChecks',[]).append(saved)
   stage(name+'_resuming_after_sleep')

def start(args,name,extra=None,cwd=WEB):
 log=(output/(name+'.log')).open('w');handles.append(log)
 process=subprocess.Popen(args,cwd=cwd,env={**env,**(extra or {})},stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
 processes.append(process)
 return process

def stop(process):
 if process.poll() is not None:return
 os.killpg(process.pid,signal.SIGTERM)
 try:process.wait(timeout=20)
 except subprocess.TimeoutExpired:
  os.killpg(process.pid,signal.SIGKILL);process.wait(timeout=5)

def ready(url,process,allow_http_error=False):
 for _ in range(120):
  if process.poll() is not None:raise RuntimeError(f'Fixture process exited before {url} was ready')
  try:
   with urllib.request.urlopen(url,timeout=2) as response:
    if response.status<400:return
  except urllib.error.HTTPError as error:
   # PostgREST's disabled OpenAPI root returns 404 even when ready.
   if allow_http_error and error.code<500:return
   time.sleep(1)
  except Exception:time.sleep(1)
 raise RuntimeError(f'Fixture readiness timeout: {url}')

def worktree(ref,name):
 path=output/name
 run(['git','worktree','add','--detach',str(path),ref],name+'-checkout',cwd=ROOT)
 (path/'apps/web/node_modules').symlink_to(WEB/'node_modules',target_is_directory=True)
 return path/'apps/web'

def apply_local(names):
 for name in names:query('postgresql://127.0.0.1:55432/postgres',(ROOT/'supabase/migrations'/f'{name}.sql').read_text())
 query('postgresql://127.0.0.1:55432/postgres',"notify pgrst, 'reload schema';")

def sweep(manifest,name,commit,smoke=False):
 run(['npm','run','perf:journeys'],name,{'PERF_JOURNEYS':str(SCRIPTS/manifest),'PERF_OUTPUT':str(output/(name+'.json')),'PERF_APP_COMMIT':commit,**({'PERF_SMOKE':'1','PERF_SMOKE_EXPIRE':'1'} if smoke else {})})
 data=json.loads((output/(name+'.json')).read_text())
 if not data['complete'] or data['journeyFailures']:raise RuntimeError(name+' incomplete or failed')
 if not smoke:
  groups=collections.Counter((sample.get('variant'),sample['profile'],sample['journey'],sample['state']) for sample in data['samples'])
  expected=len(json.loads((SCRIPTS/manifest).read_text()))*len(profiles)*4
  if len(groups)!=expected or set(groups.values())!={30}:raise RuntimeError(name+' must have thirty repetitions in every group')
 return data

def measured_sweep(manifest,name,commit,reports):
 journeys=json.loads((SCRIPTS/manifest).read_text())
 allow_briefing=manifest!='sources-journeys.json'
 def capture(profile,blocks,attempt):
  fragment=f'{name}-{profile}-part{attempt}'
  status.setdefault('rawRunFiles',{}).setdefault(name,[]).append(fragment+'.json')
  stage(fragment)
  try:
   run(['npm','run','perf:journeys'],fragment,{'PERF_PROFILES':profile,'PERF_BLOCKS':','.join(map(str,blocks)),
    'PERF_SAMPLES':'30','PERF_JOURNEYS':str(SCRIPTS/manifest),'PERF_OUTPUT':str(output/(fragment+'.json')),'PERF_APP_COMMIT':commit})
  except subprocess.CalledProcessError:
   path=output/(fragment+'.json')
   if not path.exists() or not json.loads(path.read_text()).get('continuity',{}).get('interruption'):raise
   # collect_blocks rejects actual journey/HTTP/page failures and contract
   # changes. Only the recorded scheduling interruption permits continuation.
   stage(fragment+'_interrupted_by_sleep')
  return f'{output.name}/{fragment}.json',json.loads((output/(fragment+'.json')).read_text())
 recovered,originals=collect_blocks(capture,journeys,profiles,reports,allow_briefing_failure=allow_briefing)
 data={**originals[-1][1],'complete':True,'selectedBlocks':None,'recoveredBlocks':True,'applicationCommit':commit,
  'samples':recovered['samples'],'recovery':recovered['recovery'],
  'continuity':{'wholeBlockRecovery':True,'allRetainedBlocksFinishBeforeAnyRecordedInterruption':True}}
 (output/(name+'.json')).write_text(json.dumps(data,indent=2)+'\n')
 status.setdefault('blockRecovery',{})[name]=recovered['recovery']
 return data

try:
 stage('checking_streamed_hydration')
 run(['npx','tsx',str(SCRIPTS/'hydration-correctness.mts')],'hydration-correctness',{'PERF_OUTPUT':str(output/'hydration-correctness.json')})
 run(['npx','tsx',str(SCRIPTS/'cache-upgrade-correctness.mts')],'cache-upgrade-correctness',{'PERF_OUTPUT':str(output/'cache-upgrade-correctness.json')})
 stage('starting_disposable_fixture')
 database=start([sys.executable,str(SCRIPTS/'environment.py')],'database',{'PERF_MIGRATION_LIMIT':'202609130002'})
 ready('http://127.0.0.1:55433/rest/v1/',database,allow_http_error=True)
 status['databaseJit']=query('postgresql://127.0.0.1:55432/postgres','show jit;').strip()
 if status['databaseJit']!='off':raise RuntimeError('Browser fixture must match production JIT-off setting')
 redis=start([sys.executable,str(SCRIPTS/'redis.py')],'redis')
 for _ in range(30):
  if redis.poll() is not None:raise RuntimeError('Redis fixture exited')
  if (SCRIPTS/'fixture-redis.json').exists():break
  time.sleep(1)
 else:raise RuntimeError('Redis fixture did not create its local configuration')
 apply_local(['202609140001_archived_source_pdfs','202609140002_sourced_person_updates','202609141000_polish_locale'])
 stage('building_after')
 run(['node',str(SCRIPTS/'app.mjs'),'build'],'build-after')
 proxy=start(['node',str(SCRIPTS/'transport.mjs')],'transport')
 if a.suite in ['all','main']:
  baseline=worktree(BASELINE,'baseline-worktree')
  stage('building_baseline')
  run(['node',str(SCRIPTS/'app.mjs'),'build'],'build-baseline',cwd=baseline)
  app=start(['node',str(SCRIPTS/'app.mjs'),'start'],'app-baseline',cwd=baseline)
  ready('http://127.0.0.1:3001/login',app)
  ready('http://127.0.0.1:3000/login',proxy)
  stage('baseline_smoke')
  sweep('baseline-6dbcaa7-journeys.json','baseline-smoke',BASELINE,smoke=True)
  if not a.smoke_only:
   stage('baseline_measured_sweep')
   measured_sweep('baseline-6dbcaa7-journeys.json','journeys-before',BASELINE,resume_groups['before'])
  stop(app)
 stage('applying_local_performance_migrations')
 apply_local(['202609141001_tree_read_revisions','202609141002_person_page_projection','202609141003_conditional_payload_places','202609142001_family_story_research','202609142002_tree_source_library','202609149001_research_note_conflict_code','202609149002_source_library_visibility','202609149003_source_library_person_search'])
 # The current app includes the separately released albums/photo-library work.
 # Apply its schema only to this disposable fixture, after the frozen baseline.
 apply_local(['202609230001_shared_albums','202609230002_photo_library_albums'])
 apply_local(['202609260001_scalar_tree_snapshots'])
 app=start(['node',str(SCRIPTS/'app.mjs'),'start'],'app-after')
 ready('http://127.0.0.1:3001/login',app)
 if a.suite == 'print':
  stage('print_error_diagnostic')
  manifest=output/'print-journey.json'
  manifest.write_text(json.dumps([journey for journey in json.loads((SCRIPTS/'all-journeys.json').read_text()) if journey['name']=='print-style-download']))
  sweep(str(manifest),'print-diagnostic',after_commit,smoke=a.smoke_only)
 if a.suite in ['all','main']:
  stage('state_correctness_and_after_smoke')
  run(['npx','tsx','scripts/perf/state-correctness.mts'],'state-correctness',{'PERF_OUTPUT':str(output/'state-correctness.json')})
  sweep('all-journeys.json','after-smoke',after_commit,smoke=True)
  if not a.smoke_only:
   stage('after_measured_sweep')
   measured_sweep('all-journeys.json','journeys-after',after_commit,resume_groups['after'])
   run(['python3','scripts/perf/summarize.py',str(output/'journeys-after.json'),'--compare',str(output/'journeys-before.json'),'--output',str(output/'main-comparison.json')],'summarize-main')
   comparison=json.loads((output/'main-comparison.json').read_text())
   if any(row.get('treeRegressionStop') for row in comparison['comparison']):raise RuntimeError('Warm tree regression stop condition')
 if a.suite in ['all','sources']:
  stage('setting_up_sources_comparison')
  query('postgresql://127.0.0.1:55432/postgres','begin;'+(SCRIPTS/'seed-sources.sql').read_text()+'commit;')
  original=(ROOT/'supabase/migrations/202609142002_tree_source_library.sql').read_text()
  query('postgresql://127.0.0.1:55432/postgres',original.replace('get_tree_source_library','get_tree_source_library_before'))
  query('postgresql://127.0.0.1:55432/postgres',"notify pgrst, 'reload schema';")
  sources_before=worktree(SOURCES_BASELINE,'sources-baseline-worktree')
  run(['node',str(SCRIPTS/'app.mjs'),'build'],'build-sources-before',cwd=sources_before)
  source_app=start(['node',str(SCRIPTS/'app.mjs'),'start'],'app-sources-before',{'PERF_APP_PORT':'3002','PERF_SOURCE_BEFORE':'1'},sources_before)
  ready('http://127.0.0.1:3002/login',source_app)
  stop(proxy)
  proxy=start(['node',str(SCRIPTS/'transport.mjs')],'sources-transport',{'PERF_COMPARE_BEFORE_PORT':'3002'})
  ready('http://127.0.0.1:3000/login',proxy)
  stage('sources_correctness_and_smoke')
  run(['npx','tsx','scripts/perf/sources-correctness.mts'],'sources-correctness',{'PERF_OUTPUT':str(output/'sources-correctness.json')})
  sweep('sources-journeys.json','sources-smoke',f'before={SOURCES_BASELINE};after={after_commit}',smoke=True)
  if 'PERF: original Sources RPC alias active' not in (output/'app-sources-before.log').read_text():raise RuntimeError('Original Sources RPC alias was not selected')
  if not a.smoke_only:
   stage('sources_measured_sweep')
   data=measured_sweep('sources-journeys.json','journeys-sources',f'before={SOURCES_BASELINE};after={after_commit}',resume_reports)
   for variant in ['before','after']:
    (output/f'sources-{variant}.json').write_text(json.dumps({**data,'samples':[sample for sample in data['samples'] if sample['variant']==variant]},indent=2)+'\n')
   run(['python3','scripts/perf/summarize.py',str(output/'sources-after.json'),'--compare',str(output/'sources-before.json'),'--output',str(output/'sources-comparison.json')],'summarize-sources')
 status['complete']=True
 stage('complete')
except Exception as error:
 status['error']=str(error)
 stage('failed')
 raise
finally:
 for process in reversed(processes):stop(process)
 for handle in handles:handle.close()
 # Archive only synthetic results/logs, never worktrees or fixture session files.
 for path in output.iterdir():
  if path.is_file() and path.suffix in ['.json','.log']:
   with gzip.open(str(path)+'.gz','wb') as archive:archive.write(path.read_bytes())
