"""Recover whole randomized blocks; never select samples by their speed."""
from collections import defaultdict
from datetime import datetime

STATES = {'cold', 'warm', 'within30', 'expired'}

def instant(value):
 return datetime.fromisoformat(value.replace('Z', '+00:00'))

def recover_blocks(reports, journeys, profiles, count=30, allow_briefing_failure=False):
 expected={(row['name'],row.get('variant'),state) for row in journeys for state in STATES}
 blocks={};provenance=[];reference=None
 for label,report in reports:
  if report.get('smoke') or report.get('journeyFailures') != 0:
   raise ValueError('Cannot recover smoke or a run with journey failures')
  signature={key:report.get(key) for key in ['browser','viewport','expirationWaitMs','manifestSha256']}
  if reference is None:reference=signature
  elif signature != reference:raise ValueError('Measurement contract or browser changed')
  interruption=report.get('continuity',{}).get('interruption')
  if not report.get('complete') and not interruption:
   raise ValueError('Incomplete run has no recorded external scheduling interruption')
  if report.get('complete') and interruption:
   raise ValueError('Interrupted run incorrectly marked complete')
  cutoff=instant(interruption['from']) if interruption else None
  grouped=defaultdict(list)
  for sample in report['samples']:
   errors=sample.get('errors',[]);delta=sample.get('errorDelta',[]);http=sample.get('httpErrorDetails',[])
   expected_briefing=(allow_briefing_failure and sample.get('journey')=='insights-topic-evidence'
    and all(error=='http_500' for error in errors+delta) and len(delta)==len(http)
    and all(row.get('path')=='/api/trees/:id/insights/briefing' and row.get('status')==500 for row in http))
   if sample.get('error') or ((errors or delta or http) and not expected_briefing):
    raise ValueError('Cannot discard or recover around browser/HTTP failures')
   profile=sample['profile'];block=sample['block']
   if profile not in profiles or type(block) is not int or not 0<=block<count:
    raise ValueError('Unexpected profile or block')
   identity=(sample['journey'],sample.get('variant'),sample['state'])
   if identity not in expected:raise ValueError('Unexpected journey, variant or state')
   if instant(sample['visitEndedAt']) < instant(sample['visitStartedAt']):raise ValueError('Invalid visit timestamps')
   grouped[(profile,block)].append(sample)
  retained=[];excluded=[]
  for key,rows in grouped.items():
   identities={(r['journey'],r.get('variant'),r['state']) for r in rows}
   if len(identities)!=len(rows):raise ValueError('Duplicate samples inside a block')
   finished=identities==expected
   before_gap=cutoff is None or all(instant(r['visitEndedAt'])<=cutoff for r in rows)
   if not finished or not before_gap:
    if not interruption:raise ValueError('Completed run contains an incomplete block')
    excluded.append({'profile':key[0],'block':key[1],'sampleCount':len(rows),'reason':'Repeat the entire interrupted or incomplete block'})
    continue
   if key in blocks:raise ValueError('Duplicate complete blocks; choosing between runs is prohibited')
   blocks[key]=[{**r,'measurementRun':label} for r in rows]
   retained.append({'profile':key[0],'block':key[1]})
  provenance.append({'run':label,'applicationCommit':report.get('applicationCommit'),
   'harnessCommit':report.get('harnessCommit'),'interruption':interruption,'retainedBlocks':retained,'excludedBlocks':excluded})
 missing={profile:[block for block in range(count) if (profile,block) not in blocks] for profile in profiles}
 return {'complete':not any(missing.values()),'missing':missing,
  'samples':[sample for key in sorted(blocks) for sample in blocks[key]],'recovery':provenance}


def collect_blocks(capture, journeys, profiles, reports=None, count=30, allow_briefing_failure=False):
 """Resume only missing whole blocks on the still-running, unchanged fixture.

 `capture` must return the original report even after a detected sleep, and
 must raise for process failures without a recorded continuity interruption.
 Recovery validates every result before deciding whether another run is safe.
 """
 reports=list(reports or [])
 recovered=recover_blocks(reports,journeys,profiles,count,allow_briefing_failure)
 for profile in profiles:
  while recovered['missing'][profile]:
   reports.append(capture(profile,recovered['missing'][profile],len(reports)))
   recovered=recover_blocks(reports,journeys,profiles,count,allow_briefing_failure)
 return recovered,reports
