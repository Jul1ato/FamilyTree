"""Seed only a disposable local database already migrated by the isolated harness."""
import argparse
from pathlib import Path
from local import local_url, query

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--url',default='postgresql://127.0.0.1:55432/postgres')
args=parser.parse_args()
local_url(args.url)
# Refuse to add fixtures to an existing archive, even on localhost.
if query(args.url,'select count(*) from trees;').strip()!='0':
    raise SystemExit('Refusing to seed a nonempty database')
query(args.url,'begin;\n'+Path(__file__).with_name('seed.sql').read_text()+'\ncommit;')
print('Seeded dedicated owner/editor/viewer accounts and 13,307 synthetic people')
