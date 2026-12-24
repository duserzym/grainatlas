import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const hash=s=>createHash('sha256').update(s).digest('hex');
import * as wasm from './core/pkg/grainatlas.js';
const {printSpeedMount}=await import('./print-speed-mount.ts');
const {defaultPrintSheet}=await import('./print-defaults.ts');
const {makePrintEdits}=await import('./strip-edit.ts');
const {placement,groupScale}=await import('./arrange.ts');
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});

// The supplied counts/quantiles, wholly invented coordinates, six samples, 341
// spots and the real automatic Strip template. Do not repack before testing:
// that concealed first-piece failures and relocated the untouched pages.
function fixture() {
 const project=printSpeedMount(JSON.parse(wasm.default_params())),ui=project.grainatlas_ui;
 const session=new wasm.Session('Invented Arrange header');session.load_project(JSON.stringify(project));
 const grains=JSON.stringify(ui.grains),tones=JSON.stringify(ui.tone),params={...defaultPrintSheet(project),printed:'fixed'};
 const opened=JSON.parse(session.print_sheets_lazy(JSON.stringify(params),grains,tones,'',0)),base=opened.plan;
 const render=(edits,plan=base)=>JSON.parse(session.print_plan_lazy(JSON.stringify(plan),JSON.stringify(makePrintEdits(plan,edits,plan,[],true)),grains,tones,0));
 return {project,session,base,render,grains,tones,params};
}
const pageBytes=(plan,page)=>JSON.stringify({body:plan.sheet_bodies[page],strips:plan.strips.filter(s=>s.sheet===page),key:plan.sheet_keys?.[page]});
function accepted(r,name) {assert.deepEqual(r.dropped??[],[],name);assert.deepEqual(r.problems??[],[],name);}

test('ARR1: first-piece operations on the automatic 33-page mount keep every other page byte-identical',async t=>{
 const f=fixture();
 try {
  assert.equal(f.base.sheet_bodies.length,33);assert.equal(f.project.grainatlas_ui.spots.length,341);
  const s=f.base.strips[0],p=placement(s),small=groupScale([s],Math.min(.5,40/Math.max(...s.size_mm)))[0];
  const actions=[
   ['drag',{...small,origin_mm:[small.origin_mm[0]+8,small.origin_mm[1]+6]}],
   ['corner resize',{...small,scale:small.scale*1.05}],
   ['X',{...small,origin_mm:[small.origin_mm[0]+1,small.origin_mm[1]]}],
   ['Y',{...small,origin_mm:[small.origin_mm[0],small.origin_mm[1]+1]}],
   ['W',{...small,scale:small.scale*.9}],['H',{...small,scale:small.scale*.95}],
   ['scale',{...small,scale:small.scale*.8}],['rotation',{...small,rotation_deg:5}],
   ['Fit width',p],['Reset size',p],['rotate 90',{...small,rotation_deg:90}],
  ];
  for(const [name,piece] of actions)await t.test(name,()=>{
   const r=f.render([{op:'transform_page',pieces:[small]},{op:'transform_page',pieces:[piece]}]);accepted(r,name);
   for(let page=1;page<33;page++)assert.equal(pageBytes(r.plan,page),pageBytes(f.base,page),`${name}: untouched page ${page+1}`);
   const actual=r.plan.strips.find(s=>s.key.grains_hash===piece.strip.grains_hash);
   assert.equal(actual.transform?.scale??1,piece.scale);assert.equal(actual.transform?.rotation_deg??0,piece.rotation_deg);
  });
  await t.test('first piece on every page',()=>{
   for(let page=0;page<33;page++) {
    const s=f.base.strips.find(s=>s.sheet===page),piece={...placement(s),scale:.5};
    const r=f.render([{op:'transform_page',pieces:[piece]}]);accepted(r,`page ${page+1}`);
    for(let other=0;other<33;other++)if(other!==page)assert.equal(pageBytes(r.plan,other),pageBytes(f.base,other));
   }
  });
 } finally {f.session.free();}
});

test('ARR1: automatic packing is below each real template header before the next first-piece edit',()=>{
 const f=fixture();try {
  const arranged=f.render([{op:'arrange'}]);accepted(arranged,'Arrange');
  for(const s of arranged.plan.strips)assert.ok(s.origin_mm[1]>=arranged.plan.sheet_bodies[s.sheet].body_rect_mm[1]-1e-7,`page ${s.sheet+1} piece under its header`);
  const s=arranged.plan.strips[0];accepted(f.render([{op:'arrange'},{op:'transform_page',pieces:[{...placement(s),scale:.5}]}]),'edit after Arrange');
 }finally{f.session.free();}
});

test('ARR1: multi-page moves, Reset, save/reopen and Make keep exact registrations and untouched SVG pages',()=>{
 const f=fixture();try {
  for(const a of f.project.areas)f.session.load_bundle_area(a.id,a.mosaic.w,a.mosaic.h,new Uint8Array(a.mosaic.w*a.mosaic.h).fill(127));
  const {session:s,base}=f,decode=v=>JSON.parse(new TextDecoder().decode(v));
  const full=r=>{s.print_task(r.job_id,'accept',0);for(let p=0;p<r.pages.length;p++)s.print_task(r.job_id,'quality',p);return decode(s.print_task(r.job_id,'full',0));};
  const original=full(f.render([]));
  const picked=base.strips.filter(strip=>strip.bands.some(b=>b.grains.some(id=>f.project.grainatlas_ui.spots.some(spot=>spot.grain_id===id)))).slice(0,2);
  assert.equal(picked.length,2);
  const dest=picked[1].sheet;
  const pieces=picked.map((strip,i)=>({...placement(strip),sheet:dest,origin_mm:[30+i*100,100],scale:.2,rotation_deg:17.5+i*72.5}));
  const edits=[{op:'transform_page',pieces}];
  const result=f.render(edits);accepted(result,'multi page move');const output=full(result);
  const changed=new Set([...picked.map(s=>s.sheet),dest]);
  for(let page=0;page<original.pages.length;page++)if(!changed.has(page)){
   assert.equal(hash(output.pages[page]),hash(original.pages[page]),`untouched SVG including labels ${page+1}`);
   assert.equal(pageBytes(output.plan,page),pageBytes(original.plan,page));
  }
  for(const piece of pieces)assert.deepEqual(result.plan.strips.find(s=>JSON.stringify(s.key)===JSON.stringify(piece.strip)).origin_mm,piece.origin_mm);
  const owners=new Map();for(const b of output.registration.bands)for(const grain of b.grains){const id=b.area+'/'+grain.id;owners.set(id,(owners.get(id)??0)+1);}
  for(const [area,ids] of Object.entries(base.targets))for(const id of ids)assert.equal(owners.get(area+'/'+id),1,'every target grain prints exactly once');
  const affine=(m,[x,y])=>[m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5]];
  let checked=0;
  for(const band of output.registration.bands.filter(b=>b.sheet===dest+1)){
   assert.ok(band.transform);const {mount_to_paper:m,paper_to_mount:inverse}=band.transform;
   const strip=result.plan.strips.find(s=>s.bands.some(b=>JSON.stringify(b.key)===JSON.stringify(band.key))) ?? result.plan.strips.find(s=>s.sheet===dest && s.area===band.area && s.bands.some(b=>b.grains.some(id=>band.grains.some(g=>g.id===id))));
   assert.ok(strip);
   for(const spot of f.project.grainatlas_ui.spots.filter(spot=>band.grains.some(g=>g.id===spot.grain_id))){
    const grain=f.project.grainatlas_ui.grains[band.area].find(g=>g.id===spot.grain_id),paper=affine(m,[spot.x_um,spot.y_um]),back=affine(inverse,paper);
    assert.ok(Math.abs(back[0]-spot.x_um)<1e-8 && Math.abs(back[1]-spot.y_um)<1e-8);
    const corners=grain.polygon_um.map(p=>affine(m,p));
    // The same affine map preserves containment and the grain/spot relationship.
    assert.ok(paper[0]>=Math.min(...corners.map(p=>p[0]))-1e-7 && paper[0]<=Math.max(...corners.map(p=>p[0]))+1e-7);
    assert.ok(paper[1]>=Math.min(...corners.map(p=>p[1]))-1e-7 && paper[1]<=Math.max(...corners.map(p=>p[1]))+1e-7);checked++;
   }
  }
  assert.ok(checked>0);
  const recipe=makePrintEdits(base,edits,result.plan,[],true),saved=JSON.parse(JSON.stringify({...f.project,print_sheets:recipe}));
  s.load_project(JSON.stringify(saved));
  const made=JSON.parse(s.print_sheets_lazy(JSON.stringify(f.params),f.grains,f.tones,JSON.stringify(recipe),0));
  assert.deepEqual(full(made).registration,output.registration,'Make print sheets replays the saved edit');
  assert.deepEqual(full(f.render([])).pages,original.pages,'Reset restores exact automatic pages');
 }finally{f.session.free();}
});

test('ARR1: marked suffixes reuse checkpoints and materialize only changed pages',()=>{
 const f=fixture();try {
  const s=f.session,strip=f.base.strips[0],small={...placement(strip),scale:.5};
  const render=edits=>{const r=f.render(edits);accepted(r,'suffix');s.print_task(r.job_id,'accept',0);return r;};
  const edits=[{op:'transform_page',pieces:[small]}];const first=render(edits);for(let page=0;page<first.pages.length;page++)s.print_task(first.job_id,'screen',page);wasm.print_work_counts();
  const next=[...edits,{op:'transform_page',pieces:[{...small,origin_mm:[small.origin_mm[0]+8,small.origin_mm[1]+6]}]}];render(next);
  const work=JSON.parse(wasm.print_work_counts());assert.equal(work.edits_applied,1);assert.equal(work.edits_reused,1);assert.equal(work.frames_reused,32);assert.ok(work.frame_pages<=1,JSON.stringify(work));assert.ok(work.item_pages<=1,JSON.stringify(work));assert.ok(work.label_pages<=1,JSON.stringify(work));
  render(edits);const undo=JSON.parse(wasm.print_work_counts());assert.equal(undo.edits_applied,0);assert.equal(undo.edits_reused,1);
  render(next);const redo=JSON.parse(wasm.print_work_counts());assert.equal(redo.edits_applied,0);assert.equal(redo.edits_reused,2);
 }finally{f.session.free();}
});

test('ARR1: first Auto-arrange works directly on the automatic template without changing other pages',()=>{
 const f=fixture();try {
  const strip=f.base.strips[0],r=f.render([{op:'auto_arrange_page',strips:[strip.key]}]);accepted(r,'first Auto-arrange');
  const placed=r.plan.strips.find(s=>JSON.stringify(s.key)===JSON.stringify(strip.key)),changed=new Set([strip.sheet,placed.sheet]);
  for(let page=0;page<33;page++)if(!changed.has(page))assert.equal(pageBytes(r.plan,page),pageBytes(f.base,page));
 }finally{f.session.free();}
});
