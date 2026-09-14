"""Imported by the isolated records DB harness; never reads hosted credentials."""
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import socket
import subprocess
import time
import urllib.error
import urllib.request


def verify_http(psql, run, temp, db_port):
    binary = os.environ.get('RECORDS_POSTGREST_BIN')
    if not binary:
        print('SKIP HTTP regression (set RECORDS_POSTGREST_BIN to PostgREST 14.5)')
        return
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    secret = 'local-regression-test-secret-not-a-production-key'
    def token(role):
        def enc(value):
            return base64.urlsafe_b64encode(json.dumps(value).encode()).rstrip(b'=')
        raw = enc({'alg': 'HS256', 'typ': 'JWT'}) + b'.' + enc({
            'role': role, 'sub': '11111111-1111-4111-8111-111111111111', 'exp': int(time.time())+120})
        return (raw+b'.'+base64.urlsafe_b64encode(hmac.new(secret.encode(),raw,hashlib.sha256).digest()).rstrip(b'=')).decode()
    env = {**os.environ, 'PGRST_DB_URI': f'postgresql://127.0.0.1:{db_port}/postgres',
           'PGRST_DB_SCHEMAS': 'public', 'PGRST_DB_ANON_ROLE': 'anon',
           'PGRST_SERVER_HOST': '127.0.0.1', 'PGRST_SERVER_PORT': str(port),
           'PGRST_JWT_SECRET': secret, 'PGRST_DB_POOL': '2', 'PGRST_OPENAPI_MODE': 'disabled'}
    run(psql, input="""
create or replace function auth.uid() returns uuid language sql stable as $$
select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),auth.jwt()->>'sub')::uuid$$;
insert into branch_proposals(id,investigation_id,tree_id,actor_id,status,version,tree_revision,evidence_revision,proposal,selections,operations)
select 'dddddddd-0000-4000-8000-000000000019',investigation_id,tree_id,actor_id,'review',1,tree_revision,evidence_revision,proposal,selections,operations
from branch_proposals where id='dddddddd-0000-4000-8000-000000000009';
insert into collaboration_settings(tree_id,enabled) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab',true)
 on conflict(tree_id) do update set enabled=true;
""")
    def request(route, payload, role='service_role'):
        req=urllib.request.Request(f'http://127.0.0.1:{port}/rpc/{route}', data=json.dumps(payload).encode(),
              headers={'Content-Type':'application/json','Authorization':'Bearer '+token(role)})
        started=time.monotonic()
        try:
            with urllib.request.urlopen(req,timeout=2) as response:
                return response.status,json.load(response),time.monotonic()-started
        except urllib.error.HTTPError as response:
            return response.code,json.load(response),time.monotonic()-started
    with open(Path(temp)/'postgrest.log','w') as log:
        process=subprocess.Popen([binary],env=env,stdout=log,stderr=log)
        try:
            for _ in range(100):
                if 'Schema cache loaded' in Path(temp,'postgrest.log').read_text(): break
                if process.poll() is not None: raise RuntimeError('PostgREST startup failed')
                time.sleep(.05)
            else: raise RuntimeError('PostgREST schema cache did not load')
            tree='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab'
            investigation='bbbbbbbb-0000-4000-8000-000000000009'
            proposal='dddddddd-0000-4000-8000-000000000019'
            tests=[
              ('research_start',{'p_id':investigation,'p_revision':-1,'p_job':'cccccccc-0000-4000-8000-000000000019','p_user':'11111111-1111-4111-8111-111111111111','p_tier':'standard'},'service_role'),
              ('research_checkpoint',{'p_id':investigation,'p_revision':-1,'p_state':{},'p_context':[],'p_step':{}},'service_role'),
              ('records_assert_draft',{'p_tree':tree,'p_id':'dddddddd-0000-4000-8000-000000000099','p_plan':{},'p_selections':{}},'authenticated'),
              ('records_commit',{'p_tree':tree,'p_key':'http-stale','p_input':{'persons':[{'ref':'p1','kind':'match','id':'aaaaaaaa-0000-4000-8000-000000000009','expectedUpdatedAt':'2000-01-01T00:00:00Z','fields':{'name':'Anchor'},'overwrite':[]}],'source':{'title':'Regression'}}},'authenticated'),
              ('branch_save',{'p_id':proposal,'p_investigation':investigation,'p_version':0,'p_tree_revision':'stale','p_evidence_revision':'stale','p_proposal':{},'p_selections':{},'p_operations':[]},'service_role'),
              ('branch_commit',{'p_id':proposal,'p_version':-1},'authenticated'),
              ('branch_defer',{'p_id':proposal,'p_version':-1},'authenticated'),
              ('save_person_research',{'p_tree':tree,'p_person':'aaaaaaaa-0000-4000-8000-000000000009','p_operation':'cccccccc-0000-4000-8000-000000000029','p_expected_updated_at':'2000-01-01T00:00:00Z','p_notes':'Stale synthetic research','p_explanation':'Synthetic conflict check'},'authenticated'),
            ]
            for route,payload,role in tests:
                before=Path(temp,'postgres.log').read_text().count('ERROR:')
                status,body,elapsed=request(route,payload,role)
                assert status==409 and body['code']=='PT409',(route,status,body)
                assert elapsed<2,(route,elapsed)
                time.sleep(.05)
                after=Path(temp,'postgres.log').read_text().count('ERROR:')
                assert after-before==1,(route,'unexpected duplicate errors',after-before)
                print(f'PASS HTTP {route}: one PT409 in {elapsed:.3f}s')
            # The losing requests must leave no approval, evidence, job or charge.
            run(psql,input="""
do $$begin
 if exists(select 1 from records_approvals where key='http-stale')
 or exists(select 1 from research_jobs where id='cccccccc-0000-4000-8000-000000000019')
 or exists(select 1 from collaboration_operations where id='cccccccc-0000-4000-8000-000000000029')
 then raise exception 'Failed HTTP conflict left data';end if;
end$$;
""")
        except Exception:
            print(Path(temp,'postgrest.log').read_text()[-6000:])
            print(Path(temp,'postgres.log').read_text()[-3000:])
            raise
        finally:
            process.terminate()
            try:process.wait(timeout=5)
            except subprocess.TimeoutExpired:process.kill();process.wait()
