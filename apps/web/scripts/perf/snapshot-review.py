"""Compare SQL scalar tuplestores with direct scalar returns on a local fixture.

Run environment.py with current migrations, then this script once against its
disposable database. Never reads credentials or accepts a remote database URL.
"""
import argparse
import hashlib
import json
import math
import random
import time
from pathlib import Path
from local import local_url, query

p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--url', default='postgresql://127.0.0.1:55432/postgres')
p.add_argument('--output', type=Path, required=True)
a = p.parse_args()
local_url(a.url)
roles = {'owner': '11111111-1111-4111-8111-111111111111',
         'editor': '22222222-2222-4222-8222-222222222222',
         'viewer': '33333333-3333-4333-8333-333333333333'}
tree = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
expected = {'get_tree_payload_slim': 'bef8d52bac25b3763181e7c769e5dd82',
            'get_tree_payload_snapshot': '8c32470980ab49589378d8a45a1b64b6'}
definitions = {}
for name, digest in expected.items():
    row = json.loads(query(a.url, f"select row_to_json(p) from (select prosrc,provolatile,prosecdef from pg_proc where oid='{name}(uuid,boolean)'::regprocedure) p;").strip())
    body = row['prosrc']
    if not body.startswith('BEGIN RETURN (') or not body.endswith('); END;') or row['provolatile'] != 's' or row['prosecdef']:
        raise RuntimeError('Expected migrated STABLE invoker scalar function')
    original = body[len('BEGIN RETURN ('):-len('); END;')] + ';\n'
    if hashlib.md5(original.encode()).hexdigest() != digest:
        raise RuntimeError('Unrecognized pre-migration scalar expression')
    definitions[name] = original
if query(a.url, "show jit;").strip() != 'off':
    raise RuntimeError('Fixture must match production JIT off')
query(a.url, 'begin;' + Path(__file__).with_name('seed-snapshot.sql').read_text() + 'commit;')
query(a.url, 'create schema snapshot_review; grant usage on schema snapshot_review to authenticated;')
result = {'complete': False, 'contract': '30 randomized matched SQL executions per arm/role; synthetic mixed relations; real RLS; JIT off; work_mem 2184kB; not browser latency', 'samples': [], 'equivalence': []}
a.output.parent.mkdir(parents=True, exist_ok=True)


def save():
    a.output.write_text(json.dumps(result, indent=2) + '\n')


def context(role):
    return f"begin read only;set local role authenticated;set local work_mem='2184kB';set local request.jwt.claim.sub='{roles[role]}';"


try:
    for name, source in definitions.items():
        source = source.replace('public.get_tree_payload_slim', 'snapshot_review.get_tree_payload_slim')
        query(a.url, f"create function snapshot_review.{name}(p_tree_id uuid,p_include_hidden boolean default false) returns json language sql stable set search_path=public as $body${source}$body$;revoke all on function snapshot_review.{name}(uuid,boolean) from public;grant execute on function snapshot_review.{name}(uuid,boolean) to authenticated;")
    rng = random.Random(20260926)
    last = time.monotonic()
    for block in range(-1, 30):
        work = [(role, arm) for role in roles for arm in ['before', 'after']]
        rng.shuffle(work)
        for role, arm in work:
            if time.monotonic() - last > 10:
                raise RuntimeError('Timing interrupted; retain failed evidence')
            schema = 'snapshot_review' if arm == 'before' else 'public'
            raw = query(a.url, context(role) + f"explain(analyze,buffers,format json) select {schema}.get_tree_payload_snapshot('{tree}',false);rollback;")
            plan = json.loads(raw[raw.index('[\n'):raw.rindex(']') + 1])[0]
            if time.monotonic() - last > 10:
                raise RuntimeError('Timing interrupted or query failed; retain evidence')
            last = time.monotonic()
            if block >= 0:
                result['samples'].append({'block': block, 'role': role, 'arm': arm, 'executionMs': plan['Execution Time'], 'tempReadBlocks': plan['Plan']['Temp Read Blocks'], 'tempWrittenBlocks': plan['Plan']['Temp Written Blocks'], 'plan': plan})
                save()
    for role in roles:
        for hidden in ['false', 'true']:
            raw = query(a.url, context(role) + f"select json_build_object('equal',snapshot_review.get_tree_payload_snapshot('{tree}',{hidden})::text=public.get_tree_payload_snapshot('{tree}',{hidden})::text);rollback;")
            equal = json.loads(next(line for line in raw.splitlines() if line.startswith('{')))['equal']
            result['equivalence'].append({'role': role, 'includeHidden': hidden == 'true', 'exactOrderedJson': equal})
            if not equal:
                raise RuntimeError('Snapshot output differs')
    result['summary'] = []
    for role in roles:
        for arm in ['before', 'after']:
            samples = [s for s in result['samples'] if s['role'] == role and s['arm'] == arm]
            values = sorted(s['executionMs'] for s in samples)
            result['summary'].append({'role': role, 'arm': arm, 'samples': len(values), 'p50Ms': (values[14] + values[15]) / 2, 'p95Ms': values[math.ceil(.95 * len(values)) - 1], 'tempReadBlocks': max(s['tempReadBlocks'] for s in samples), 'tempWrittenBlocks': max(s['tempWrittenBlocks'] for s in samples)})
    result['complete'] = True
except Exception as error:
    result['error'] = str(error)
    raise
finally:
    save()
    query(a.url, 'drop schema snapshot_review cascade;')
print(json.dumps({'summary': result['summary'], 'equivalence': result['equivalence']}, indent=2))
