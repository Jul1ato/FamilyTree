"""Deterministically commit an edit between a snapshot's version and payload.

Invoked only by test-records-db.py against its disposable native cluster.
"""
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor


def verify_snapshot_consistency(psql, run):
    # The test hook waits inside the payload function, after the snapshot read
    # has begun. Keep STABLE and the actual payload query/security unchanged.
    run(psql, input="""
create table snapshot_test_saved as
 select pg_get_functiondef('get_tree_payload_slim(uuid,boolean)'::regprocedure) definition;
do $$declare definition text;begin
 select snapshot_test_saved.definition into definition from snapshot_test_saved;
 if position('BEGIN RETURN (' in definition)=0 then raise exception 'Unexpected scalar wrapper';end if;
 execute replace(definition,'BEGIN RETURN (',
   'BEGIN PERFORM pg_advisory_xact_lock(20260926,1); RETURN (');
end$$;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
create table snapshot_test_expected as
 select get_tree_version('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') version,
 name from persons where id=md5('concurrency-1-1')::uuid;
grant select on snapshot_test_expected to authenticated;
""")
    writer = subprocess.Popen(psql + ["-X", "-At"], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    reader_sql = """begin read only;
set local role authenticated;
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
do $$declare snapshot json; expected snapshot_test_expected; actual_name text;begin
 select * into expected from snapshot_test_expected;
 snapshot:=get_tree_payload_snapshot('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
 select p->>'name' into actual_name from json_array_elements(snapshot->'payload'->'persons') p
 where p->>'id'=md5('concurrency-1-1')::uuid::text;
 if snapshot->>'version'<>expected.version or actual_name<>expected.name then
   raise exception 'Snapshot mixed versions across a concurrent commit';
 end if;
end$$;commit;
"""
    try:
        writer.stdin.write("begin;select pg_advisory_xact_lock(20260926,1);select 'locked';\n")
        writer.stdin.flush()
        while writer.stdout.readline().strip() != "locked":
            if writer.poll() is not None:
                raise RuntimeError("Snapshot writer exited before acquiring its test lock")
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(run, psql, input=reader_sql)
            try:
                deadline = time.monotonic() + 10
                while time.monotonic() < deadline:
                    waiting = run(psql + ["-At"], input="select count(*) from pg_locks where locktype='advisory' and classid=20260926 and objid=1 and not granted;").stdout.strip()
                    if waiting == "1":
                        break
                    if pending.done():
                        pending.result()
                        raise RuntimeError("Reader did not wait inside the payload")
                    time.sleep(.02)
                else:
                    raise RuntimeError("Snapshot reader never reached the test barrier")
                writer.stdin.write("update persons set name='Committed during snapshot' where id=md5('concurrency-1-1')::uuid;commit;\n")
                writer.stdin.flush()
                writer.communicate(timeout=10)
                if writer.returncode:
                    raise RuntimeError("Concurrent snapshot writer failed")
                pending.result(timeout=10)
            finally:
                if writer.poll() is None:
                    writer.terminate()
                    writer.wait(timeout=5)
        run(psql, input="""do $$begin
 if not exists(select 1 from persons where id=md5('concurrency-1-1')::uuid and name='Committed during snapshot') then
   raise exception 'Concurrent edit did not commit';
 end if;
end$$;""")
    finally:
        if writer.poll() is None:
            writer.terminate()
            writer.wait(timeout=5)
        run(psql, input="""do $$begin execute (select definition from snapshot_test_saved);end$$;
drop table snapshot_test_saved,snapshot_test_expected;""")
    print("PASS atomic snapshot across a concurrent committed edit")
