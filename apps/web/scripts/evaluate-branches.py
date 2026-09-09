#!/usr/bin/env python3
"""Summarize independently adjudicated branch tasks. Does not certify a release.
Input JSONL fields: task_id, family, product, split, completed, fully_correct,
new_people, wrong_people, unsupported_relationships, active_seconds, cost_cents,
reviewers (two distinct IDs), adjudicated, synthetic. Include failed tasks.
"""
import argparse,json,statistics
from collections import defaultdict

def evaluate(rows):
 groups=defaultdict(list);splits=defaultdict(set);keys=set()
 for r in rows:
  key=(r['task_id'],r['product'])
  if key in keys: raise ValueError('Duplicate task/product')
  keys.add(key)
  if r.get('synthetic') or not r.get('adjudicated') or len(set(r.get('reviewers',[])))<2:raise ValueError('Independent adjudication required')
  if r['fully_correct'] and not r['completed']:raise ValueError('Incomplete task cannot be fully correct')
  if any(r[k]<0 for k in ('new_people','wrong_people','unsupported_relationships','active_seconds','cost_cents')):raise ValueError('Negative measurement')
  if r['fully_correct'] and (r['wrong_people'] or r['unsupported_relationships']):raise ValueError('Incorrect branch labelled correct')
  splits[r['family']].add(r['split']);groups[(r['product'],r['split'])].append(r)
 if any(len(s)>1 for s in splits.values()):raise ValueError('Family leakage across evaluation splits')
 result=[]
 for (product,split),rs in sorted(groups.items()):
  correct=[r for r in rs if r['fully_correct']]
  result.append(dict(product=product,split=split,attempted=len(rs),completed=sum(bool(r['completed']) for r in rs),fully_correct=len(correct),
   fully_correct_fraction=len(correct)/len(rs),wrong_people=sum(r['wrong_people'] for r in rs),unsupported_relationships=sum(r['unsupported_relationships'] for r in rs),
   median_active_seconds_correct=statistics.median(r['active_seconds'] for r in correct) if correct else None,
   all_attempts_cost_per_correct_cents=sum(r['cost_cents'] for r in rs)/len(correct) if correct else None))
 return {'descriptive_only':True,'superiority_established':False,'groups':result}
if __name__=='__main__':
 parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('jsonl');args=parser.parse_args()
 with open(args.jsonl) as f:rows=[json.loads(line) for line in f if line.strip()]
 print(json.dumps(evaluate(rows),indent=2))
