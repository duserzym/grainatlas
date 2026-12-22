// Run after: CARGO_NET_OFFLINE=true cargo test -p grainatlas-core --test page_items seven_sheet_240
// Actual wasm/JSON boundary; all geometry and all 240 registered records are invented.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initSync,Session} from '../../ui/src/lib/core/pkg/grainatlas.js';
const plan=JSON.parse(readFileSync(new URL('../../target/browser-round2/seven-sheet-plan.json',import.meta.url)));
assert.equal(plan.sheet_bodies.length,7);assert.equal(plan.print_spots.length,240);
assert.equal(plan.item_context.spot_pages.reduce((n,p)=>n+p.markers.length,0),240);
initSync({module:readFileSync(new URL('../../ui/src/lib/core/pkg/grainatlas_bg.wasm',import.meta.url))});
const session=new Session('Invented round 2 performance');
try {
 const source=JSON.stringify(plan),raw=JSON.stringify({version:1,all:{title:{style:{bold:true}}}}),times=[];
 for(let i=0;i<10;i++)session.print_page_items(source,raw,1);
 for(let i=0;i<40;i++){
  const begin=performance.now(),page=JSON.parse(session.print_page_items(source,raw,1));times.push(performance.now()-begin);
  assert.equal(page.sheet,1);assert.ok(page.items.some(i=>i.id==='title'&&i.style.bold));assert.ok(!page.svg.includes('<image'));
 }
 const ordered=times.toSorted((a,b)=>a-b),mean=times.reduce((a,b)=>a+b,0)/times.length;
 console.log(JSON.stringify({sheets:7,spots:240,samples:40,min_ms:ordered[0],median_ms:ordered[20],mean_ms:mean,max_ms:ordered.at(-1),budget_ms:16}));
 assert.ok(times.every(ms=>ms<16),'Every warmed item-only redraw must finish under 16 ms');
} finally {session.free();}
