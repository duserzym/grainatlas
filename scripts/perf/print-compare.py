#!/usr/bin/env python3
"""Compare generated print contracts and decoded PDF page streams, offline."""
import json, pathlib, re, sys, hashlib
from pypdf import PdfReader
old,new=map(pathlib.Path,sys.argv[1:3])
checks={}
a,b=(json.loads((p/'full.json').read_text()) for p in (old,new))
for key in ['plan','pages','registration','ownership','items','stats','audit','left_off']:
    checks[key]=a.get(key)==b.get(key)
    if not checks[key]:
        (new/f'difference-{key}.txt').write_text(f'before sha256 {hashlib.sha256(json.dumps(a.get(key),sort_keys=True).encode()).hexdigest()}\nafter sha256 {hashlib.sha256(json.dumps(b.get(key),sort_keys=True).encode()).hexdigest()}\n')
a,b=(PdfReader(p/'full.pdf') for p in (old,new))
# Compare decompressed operators: metadata, document IDs and timestamps are not page operators.
checks['pdf_page_streams']=len(a.pages)==len(b.pages) and all(x.get_contents().get_data()==y.get_contents().get_data() for x,y in zip(a.pages,b.pages))
checks['pdf_media_boxes']=[list(p.mediabox) for p in a.pages]==[list(p.mediabox) for p in b.pages]
report={'before':str(old),'after':str(new),'pages':len(a.pages),'checks':checks}
(new/'identity.json').write_text(json.dumps(report,indent=2));print(json.dumps(report))
if not all(checks.values()):sys.exit(1)
