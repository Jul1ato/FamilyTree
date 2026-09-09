#!/usr/bin/env python3
"""Bounded, resumable CC0 metadata harvesting. Never downloads linked images.
Dry-run (default) selects the eligible collection with most unresolved cases,
then the smallest estimated size. --apply checkpoints one page atomically.
Configuration/rights assessment lives in archive_index_collections; no collection
is enabled or invented by this script. Requires Supabase URL and service key.
"""
import argparse
import datetime as dt
import json
import os
import re
import urllib.request
import urllib.parse
import xml.etree.ElementTree as ET

OAI = 'https://api.openarchieven.nl/oai-pmh/'
NS = {'o': 'http://www.openarchives.org/OAI/2.0/'}

def local(tag):
    return tag.split('}')[-1]

def node_json(node):
    value = {'@' + local(k): v for k,v in node.attrib.items()}
    for child in node:
        key = local(child.tag)
        item = node_json(child)
        if key in value:
            if not isinstance(value[key], list): value[key] = [value[key]]
            value[key].append(item)
        else: value[key] = item
    text = (node.text or '').strip()
    if not value: return text
    if text: value['#text'] = text
    return value

def descendants(node, name):
    return [n for n in node.iter() if local(n.tag) == name]

def first(node, name):
    values = descendants(node, name)
    return (values[0].text or '').strip() if values else ''

def parse_page(raw):
    if len(raw)>15000000 or b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():
        raise ValueError('Unsafe or oversized XML')
    root = ET.fromstring(raw)
    error = root.find('o:error', NS)
    if error is not None:
        if error.attrib.get('code') == 'noRecordsMatch': return [], None
        raise ValueError('OAI error: ' + error.attrib.get('code', 'unknown'))
    records = []
    for record in root.findall('o:ListRecords/o:record', NS):
        header = record.find('o:header', NS)
        external_id = header.findtext('o:identifier', namespaces=NS)
        if not external_id or not re.fullmatch(r'[a-z0-9]+:[a-fA-F0-9-]{36}', external_id):
            raise ValueError('Unexpected record identifier')
        row = {'external_id':external_id,'changed_at':header.findtext('o:datestamp',namespaces=NS),
               'deleted':header.attrib.get('status')=='deleted','data':None,'names':'','event_year':None,'event_type':'','place':''}
        if not row['deleted']:
            metadata = record.find('o:metadata', NS)
            if metadata is None or len(metadata)!=1: raise ValueError('Missing A2A metadata')
            a2a = metadata[0]
            row['data'] = node_json(a2a)
            row['names'] = ' '.join(' '.join((n.text or '').strip() for n in person.iter() if local(n.tag).startswith('PersonName') and len(n)==0) for person in descendants(a2a,'Person'))
            events = descendants(a2a,'Event')
            if events:
                year=first(events[0],'Year')
                row.update(event_year=int(year) if year.isdigit() else None,event_type=first(events[0],'EventType'),place=first(events[0],'Place'))
        records.append(row)
    token = root.find('o:ListRecords/o:resumptionToken', NS)
    return records, ((token.text or '').strip() or None) if token is not None else None

def choose_collection(rows):
    eligible=[r for r in rows if r['enabled'] and r['license']=='CC0' and r['participant_fields'] and r['relationship_fields'] and r['unresolved_cases']>0]
    return min(eligible,key=lambda r:(-r['unresolved_cases'],r['estimated_records'],r['id'])) if eligible else None

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply',action='store_true')
    args=parser.parse_args()
    base=os.environ['NEXT_PUBLIC_SUPABASE_URL'].rstrip('/')
    key=os.environ['SUPABASE_SERVICE_ROLE_KEY']
    def api(path,body=None):
        req=urllib.request.Request(base+'/rest/v1/'+path,data=json.dumps(body).encode() if body is not None else None,
          headers={'apikey':key,'Authorization':'Bearer '+key,'Content-Type':'application/json'})
        with urllib.request.urlopen(req,timeout=30) as res: return json.load(res)
    collection=choose_collection(api('archive_index_collections?select=*'))
    if not collection:
        print('No enabled collection with documented coverage gaps and eligible metadata.');return
    # An interrupted harvest retains its fixed until boundary and original cursor.
    until=collection.get('run_until') or str(dt.date.today()-dt.timedelta(days=1))
    params={'verb':'ListRecords','resumptionToken':collection['cursor']} if collection.get('cursor') else {
      'verb':'ListRecords','metadataPrefix':'oai_a2a','set':collection['set_spec'],'until':until}
    if not collection.get('cursor') and collection.get('watermark'):
        params['from']=str(dt.date.fromisoformat(collection['watermark'])-dt.timedelta(days=1))
    with urllib.request.urlopen(urllib.request.Request(OAI+'?'+urllib.parse.urlencode(params),headers={'User-Agent':'Stamboom bounded metadata pilot (https://app.stamboom.xyz)'}),timeout=30) as res:
        raw=res.read(15000001)
    rows,cursor=parse_page(raw)
    print(json.dumps({'collection':collection['id'],'records':len(rows),'bytes':len(raw),'has_more':cursor is not None,'applied':False}))
    if args.apply:
        api('rpc/archive_index_page',{'p_collection':collection['id'],'p_revision':collection['revision'],'p_rows':rows,'p_cursor':cursor,'p_until':until})
        print('Page and continuation committed. Run again for the next bounded page.')
if __name__=='__main__':
    main()
