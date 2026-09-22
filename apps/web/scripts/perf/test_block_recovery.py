import copy,unittest
from block_recovery import recover_blocks,collect_blocks,STATES
JOURNEYS=[{'name':'sources','variant':variant} for variant in ['before','after']]
def report(blocks,complete=True):
 rows=[{'profile':'desktop','block':block,'journey':'sources','variant':variant,'state':state,
  'visitStartedAt':'2026-09-22T10:00:00Z','visitEndedAt':'2026-09-22T10:00:01Z','errors':[],
  'startUsable':999999 if block==0 else 1} for block in blocks for variant in ['before','after'] for state in sorted(STATES)]
 return {'complete':complete,'journeyFailures':0,'smoke':False,'browser':'fixed','viewport':{},
  'expirationWaitMs':31000,'manifestSha256':'fixed','samples':rows,'continuity':{'interruption':None if complete else {'from':'2026-09-22T10:00:02Z','to':'2026-09-22T10:20:00Z','gapMs':1198000}}}
class RecoveryTests(unittest.TestCase):
 def recover(self,*runs):return recover_blocks([(str(i),r) for i,r in enumerate(runs)],JOURNEYS,['desktop'],count=2)
 def test_repeats_whole_partial_block_and_keeps_slow_complete_samples(self):
  first=report([0,1],False);first['samples']=first['samples'][:-2]
  result=self.recover(first,report([1]));self.assertTrue(result['complete']);self.assertEqual(len(result['samples']),16)
  self.assertEqual(result['samples'][0]['startUsable'],999999)
  self.assertEqual(result['recovery'][0]['excludedBlocks'][0]['sampleCount'],6)
 def test_missing_blocks_never_claim_complete(self):
  self.assertEqual(self.recover(report([0],False))['missing'],{'desktop':[1]})
 def test_duplicate_complete_blocks_are_rejected(self):
  with self.assertRaisesRegex(ValueError,'Duplicate complete'):self.recover(report([0]),report([0,1]))
 def test_actual_failures_cannot_be_discarded(self):
  for field,value in [('error','journey_failed'),('errorDelta',['pageerror']),('httpErrorDetails',[{'status':502}]),('errors',['pageerror'])]:
   broken=report([0,1],False);broken['samples'][-1][field]=value
   with self.assertRaisesRegex(ValueError,'browser/HTTP'):self.recover(broken,report([1]))
 def test_unknown_interruption_is_rejected(self):
  broken=report([0],False);broken['continuity']['interruption']=None
  with self.assertRaisesRegex(ValueError,'no recorded'):self.recover(broken)
 def test_different_browser_or_manifest_is_rejected(self):
  for field in ['browser','manifestSha256']:
   second=report([1]);second[field]='changed'
   with self.assertRaisesRegex(ValueError,'contract or browser'):self.recover(report([0]),second)
 def test_complete_block_crossing_gap_is_repeated_whole(self):
  broken=report([0,1],False);broken['samples'][-1]['visitEndedAt']='2026-09-22T10:30:00Z'
  result=self.recover(broken,report([1]));self.assertTrue(result['complete'])
  self.assertEqual(result['recovery'][0]['excludedBlocks'][0]['sampleCount'],8)
 def test_duplicate_samples_are_rejected(self):
  broken=report([0]);broken['samples'].append(copy.deepcopy(broken['samples'][0]))
  with self.assertRaisesRegex(ValueError,'Duplicate samples'):self.recover(broken)
 def test_only_the_documented_synthetic_briefing_failure_is_retained(self):
  data=report([0,1]);journeys=[{**row,'name':'insights-topic-evidence'} for row in JOURNEYS]
  for row in data['samples']:
   row.update(journey='insights-topic-evidence',errors=['http_500'],errorDelta=['http_500'],
    httpErrorDetails=[{'path':'/api/trees/:id/insights/briefing','status':500}])
  result=recover_blocks([('fixture',data)],journeys,['desktop'],count=2,allow_briefing_failure=True)
  self.assertTrue(result['complete']);self.assertEqual(len(result['samples']),16)
  self.assertEqual(result['samples'][0]['errors'],['http_500'])
  data['samples'][0]['httpErrorDetails'][0]['path']='/api/trees/:id/payload'
  with self.assertRaisesRegex(ValueError,'browser/HTTP'):
   recover_blocks([('fixture',data)],journeys,['desktop'],count=2,allow_briefing_failure=True)
 def test_briefing_exception_never_allows_a_page_error(self):
  data=report([0]);data['samples'][0].update(journey='insights-topic-evidence',errors=['pageerror'])
  with self.assertRaisesRegex(ValueError,'browser/HTTP'):
   recover_blocks([('fixture',data)],[{'name':'insights-topic-evidence','variant':'before'}],['desktop'],count=2,allow_briefing_failure=True)
class AutomaticRecoveryTests(unittest.TestCase):
 def test_sleep_repeats_only_incomplete_blocks_without_rebuilding(self):
  calls=[]
  first=report([0,1],False);first['samples']=first['samples'][:-2]
  def capture(profile,blocks,attempt):
   calls.append((profile,blocks,attempt))
   return str(attempt),first if attempt==0 else report(blocks)
  result,originals=collect_blocks(capture,JOURNEYS,['desktop'],count=2)
  self.assertEqual(calls,[('desktop',[0,1],0),('desktop',[1],1)])
  self.assertTrue(result['complete']);self.assertEqual(len(originals),2)
  self.assertEqual(result['samples'][0]['startUsable'],999999)
 def test_a_real_failure_stops_without_retrying(self):
  calls=[]
  def capture(profile,blocks,attempt):
   calls.append(attempt);data=report([0],False);data['samples'][0]['error']='journey_failed'
   return str(attempt),data
  with self.assertRaisesRegex(ValueError,'browser/HTTP'):
   collect_blocks(capture,JOURNEYS,['desktop'],count=2)
  self.assertEqual(calls,[0])
 def test_external_fragments_do_not_repeat_complete_blocks(self):
  calls=[]
  def capture(profile,blocks,attempt):
   calls.append(blocks);return str(attempt),report(blocks)
  result,_=collect_blocks(capture,JOURNEYS,['desktop'],[('previous',report([0],False))],count=2)
  self.assertEqual(calls,[[1]]);self.assertTrue(result['complete'])
if __name__=='__main__':unittest.main()
