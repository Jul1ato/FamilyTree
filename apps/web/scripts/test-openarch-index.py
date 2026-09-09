#!/usr/bin/env python3
import importlib.util
from pathlib import Path
import unittest
spec=importlib.util.spec_from_file_location('harvest',Path(__file__).with_name('index-openarch.py'))
harvest=importlib.util.module_from_spec(spec);spec.loader.exec_module(harvest)
class IndexTests(unittest.TestCase):
 def test_deleted_and_continuation(self):
  rows,cursor=harvest.parse_page(b'''<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"><ListRecords><record><header status="deleted"><identifier>abc:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa</identifier><datestamp>2026-09-01</datestamp></header></record><resumptionToken>next-token</resumptionToken></ListRecords></OAI-PMH>''')
  self.assertTrue(rows[0]['deleted']);self.assertIsNone(rows[0]['data']);self.assertEqual(cursor,'next-token')
 def test_no_records_is_success_but_bad_token_is_error(self):
  self.assertEqual(harvest.parse_page(b'<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"><error code="noRecordsMatch"/></OAI-PMH>'),([],None))
  with self.assertRaisesRegex(ValueError,'badResumptionToken'):harvest.parse_page(b'<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"><error code="badResumptionToken"/></OAI-PMH>')
 def test_entities_rejected(self):
  with self.assertRaises(ValueError):harvest.parse_page(b'<!DOCTYPE foo [<!ENTITY x "bad">]><foo/>')
 def test_preserves_names_and_participant_keys(self):
  xml=b'''<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"><ListRecords><record><header><identifier>abc:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa</identifier><datestamp>2026-09-01</datestamp></header><metadata><A2A xmlns="http://Mindbus.nl/A2A"><Person pid="p1"><PersonName><PersonNameFirstName>Jan</PersonNameFirstName><PersonNameLastName>Example</PersonNameLastName></PersonName></Person><Event><EventDate><Year>1850</Year></EventDate><EventPlace><Place>Delft</Place></EventPlace></Event></A2A></metadata></record></ListRecords></OAI-PMH>'''
  rows,_=harvest.parse_page(xml);self.assertEqual(rows[0]['names'],'Jan Example');self.assertEqual(rows[0]['data']['Person']['@pid'],'p1');self.assertEqual(rows[0]['event_year'],1850)
 def test_collection_choice_requires_coverage_evidence(self):
  base=dict(enabled=True,license='CC0',participant_fields=True,relationship_fields=True,unresolved_cases=5,estimated_records=100)
  rows=[dict(base,id='b'),dict(base,id='a',estimated_records=10),dict(base,id='c',unresolved_cases=0,estimated_records=1)]
  self.assertEqual(harvest.choose_collection(rows)['id'],'a')
  self.assertIsNone(harvest.choose_collection([dict(base,id='disabled',enabled=False)]))
if __name__=='__main__':unittest.main()
