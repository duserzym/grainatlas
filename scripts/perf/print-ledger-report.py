#!/usr/bin/env python3
"""Join offline engine ledgers to the panel inventory; never invent UI timings."""
from pathlib import Path
import json
root=Path('target/print-functions')
paths=['baseline025-hard','start-functions-hard','complete-hard-functions']
ledgers=[{r['name']:r for r in json.loads((root/p/'functions.json').read_text())['records']} for p in paths]
def cell(records,name):
    row=records.get(name)
    if not row or row.get('error'): return 'unavailable'
    work=row.get('work')
    return f"{row['engine_ms']:.1f} / {row['bytes']:,} / {work['images_encoded'] if work else '?'}"
text=['## Offline engine function ledger', '',
'Cells are **engine ms / response bytes / PNG encoder calls**. `?` means not',
'instrumented, never zero. Request/worker transport bytes and UI-thread work were',
'not measured. Inputs are the same extreme 2,200-grain / 340-spot / 39-page mount.',
'0.1.25 opens full preview pages; start/current open metadata frames. These are',
'different amounts of work, deliberately stated. These captures overlapped offline',
'build activity and are not isolated latency certification. Old screen actions',
'which returned errors are unavailable, not fast successful calls. Direct item',
'API timings do not describe the old UI handler, which called full replay instead.', '',
'| Engine operation | 0.1.25 | Task start | After | UI thread / request bytes |',
'|---|---:|---:|---:|---|']
for name in ledgers[2]: text.append('| '+name+' | '+' | '.join(cell(v,name) for v in ledgers)+' | unmeasured / unmeasured |')
text+=['','All automatic picture requests now decode before publication and reject stale',
'lower densities. The publication sequence test checks failure/cancel/late rough',
'work. It is not a per-frame test of each UI operation.', '',
'## Every inventory row: evidence coverage', '',
'The engine operation is a **proxy boundary**, not an end-to-end measurement.',
'All three version measurements are in the ledger above when available. Every',
'row has unmeasured UI-thread work and worker request bytes; no browser was run.',
'For UI-only rows, elapsed time and decoded-frame behavior remain unmeasured.', '',
'| Panel function group | Engine boundary (all three versions above) | After picture behavior / remaining evidence |',
'|---|---|---|']
rows=[line.split('|')[1].strip() for line in Path('.refs/PRINT-FUNCTIONS.md').read_text().splitlines() if line.startswith('| **')]
# One explicit evidence mapping for every inventory row, including unmeasured ones.
mapping=[None,'open',None,'arrange',None,'open',None,'labelled page','band move',None,None,None,None,None,'open','open','open','open',None,'labelled page',None,'reset','rerun unlocked','repack','add page','remove empty page','reorder page','sheet lock','band move','crop','section scale','section scale','sample scale','split','hide','move grains','transform','transform','auto arrange','item move','item text','item font','item colour','item move','item hide','open','screen 3200px',None,'labelled page','screen 640px',None,None,None,None]
assert len(rows)==len(mapping),(len(rows),len(mapping))
for i,(name,op) in enumerate(zip(rows,mapping)):
    boundary=op or 'UI or export boundary: unmeasured'
    if i in [1,15,16,17]: behavior='Legacy/mode atomic swap not finished; sharpness unverified'
    elif i in [39,40,41,42,43,44]: behavior='Local item path preserves picture references; publication checks pass; per-frame UI unverified'
    elif i in [46,49]: behavior='Device-density requests; source-resolution stop; viewport-only crops still missing'
    elif op: behavior='Staged automatic pages retain decoded pictures; whole-function/per-frame guarantee unverified'
    else: behavior='Not measured in a browser; no universal sharpness claim'
    text.append('| '+name+' | '+boundary+' | '+behavior+' |')
text+=['','Inventory additions (export retry/cancel, native dialog changes, external tone',
'updates, pointer cancellation, input bursts, loading/provider transitions, idle',
'preparation) have **unmeasured** three-version UI/transport metrics. Engine',
'cancellation, input-burst coalescing, crop equivalence and preparation joining',
'have focused tests. Native print and full browser coverage remain NEEDS.','']
report=Path('.refs/PRINTFUNCTIONS-REPORT.md');s=report.read_text();marker='\n## Offline engine function ledger\n';s=s.split(marker)[0];report.write_text(s+'\n'+'\n'.join(text))
print(f'{len(ledgers[2])} engine rows; {len(rows)} inventory rows; UI measurements explicitly absent')
