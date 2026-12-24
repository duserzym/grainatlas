import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as wasm from './core/pkg/grainatlas.js';
import {fixture} from '../../../scripts/perf/arrange-legacy.mjs';
import {makePrintEdits,storePrintEdits,savedArrangeMode} from './strip-edit.ts';
import {assertPageGeometry as safe} from './print-geometry.test-support.mjs';
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
function setup(template=false){
 const project=fixture(wasm,{seed:17,header:template?'template':'compact'}),ui=project.grainatlas_ui,s=new wasm.Session('Invented review');s.load_project(JSON.stringify(project));
 const grains=JSON.stringify(ui.grains),tones=JSON.stringify(ui.tone),params={planner_version:3,packing:'packed',header:'compact',template:template?'strip':undefined,print_items:project.print_items,paper:'a4',landscape:true,um_per_mm:2,pad_um:5,context_um:1,min_group:0,min_cluster_grains:0,grain_labels:false,spots:'placed',printed:'fixed'};
 const base=JSON.parse(s.print_sheets_lazy(JSON.stringify(params),grains,tones,'',0)).plan;
 if(!template)for(const [i,s] of base.strips.entries()){delete s.image_top_mm;s.size_mm=[162,82];s.origin_mm=[8,14];s.sheet=i;}
 if(!template){delete base.params.template;base.params.item_details_empty=true;base.cut_stats.header_mm=[5,5];base.sheet_bodies=base.strips.map((s,i)=>({sheet:i+1,header_mm:5,body_rect_mm:[8,14,289,197]}));}
 const render=(edits,version=3)=>JSON.parse(s.print_plan_lazy(JSON.stringify(base),JSON.stringify({version,params:base.params,um_per_mm:base.um_per_mm,edits,base_plan:version===3?base:undefined}),grains,tones,0));
 return {s,base,render,grains,tones};
}
const move=(strip,sheet,origin_mm,scale=1)=>({op:'transform_page',pieces:[{strip:strip.key,sheet,origin_mm,scale,rotation_deg:0}]});
test('review 1: section references are final before validation and protected neighbours stay identical',()=>{
 const f=setup();try{
  const [a,b]=f.base.strips,edits=[{op:'scale_section',strips:[a.key],um_per_mm:4},move(a,0,[8,25],.5)];
  const before=f.render(edits);assert.deepEqual(before.dropped??[],[]);
  const after=f.render([...edits,move(b,0,[125,25])]);
  if(after.dropped?.length)assert.deepEqual(after.plan,before.plan,'atomic refusal');
  else {safe(after);assert.deepEqual(after.plan.strips.find(s=>JSON.stringify(s.key)===JSON.stringify(a.key)),before.plan.strips.find(s=>JSON.stringify(s.key)===JSON.stringify(a.key)));}
 }finally{f.s.free();}
});
test('review 2: page-item replay and storing retain the same v2 prefix semantics',()=>{
 const f=setup(true);try{
  const [a,b]=f.base.strips,old={...move(a,a.sheet,a.origin_mm),op:'transform'},edits=[old,move(b,b.sheet,b.origin_mm,.5)];
  const app={project:{print_sheets:makePrintEdits(f.base,[old],f.base,[],false)},readOnly:false,dirty:false},stored=app.project.print_sheets;
  // Same default used by a page-item move in compact editing after reopening.
  const displayed=makePrintEdits(f.base,edits,f.base,stored.anchors,true,stored);
  storePrintEdits(app,f.base,edits,f.base,true);
  assert.equal(displayed.version,app.project.print_sheets.version);
  assert.equal(savedArrangeMode(edits),true);assert.equal(savedArrangeMode([{op:'auto_arrange_page',strips:[a.key]}]),true);
  assert.deepEqual(f.render(displayed.edits,displayed.version).plan,f.render(app.project.print_sheets.edits,app.project.print_sheets.version).plan);
 }finally{f.s.free();}
});
test('review 3: Join transfers hand placement to the restored parent',()=>{
 const f=setup();try{
  const [a,b]=f.base.strips,band=a.bands[0].key;
  const split={op:'split',band,axis:'x',at_um:110},separate={op:'separate',strip:a.key};
  const divided=f.render([split,separate]);assert.deepEqual(divided.dropped??[],[]);
  const children=divided.plan.strips.filter(s=>s.key.area===a.key.area),join={op:'join',band_a:children[0].bands[0].key,band_b:children[1].bands[0].key};
  const edits=[split,separate,move(children[0],0,[8,14]),join],before=f.render(edits);assert.deepEqual(before.dropped??[],[]);
  const after=f.render([...edits,move(b,0,[190,100],.3)]);
  assert.equal(after.dropped?.length,1);assert.deepEqual(after.plan,before.plan);assert.match(after.dropped[0].reason,/Page 1.*(smaller|move)/);
 }finally{f.s.free();}
});
test('review 4: Auto-arrange clears selected hand protection while probing headers',()=>{
 const f=setup();try{
  f.base.um_per_mm=8;f.base.params.um_per_mm=8;for(const k of Object.values(f.base.sample_scales??{}))k.um_per_mm=8;
  const [a,b]=f.base.strips,small=[move(a,a.sheet,[8,30],.3),move(b,b.sheet,[8,30],.3)],auto={op:'auto_arrange_page',strips:[a.key,b.key]};
  const r=f.render([...small,auto]);assert.deepEqual(r.dropped??[],[]);
  assert.equal(r.plan.strips[0].sheet,r.plan.strips[1].sheet);safe(r);
 }finally{f.s.free();}
});
test('review 5: page-local collision names the page and remedy, legacy text stays exact',()=>{
 const f=setup(true);try{
  const pieces=f.base.strips.map(s=>move(s,0,[30,120],.1).pieces[0]);
  const r=f.render([{op:'transform_page',pieces}]);assert.equal(r.dropped?.length,1);assert.deepEqual(r.plan,f.base);
  assert.equal(r.dropped[0].reason,'Page 1 has overlapping pieces. Move them apart or move one to another page.');
  assert.equal(f.render([{op:'transform',pieces}],2).dropped[0].reason,'Pieces overlap; drop refused');
 }finally{f.s.free();}
});

test('review: seeded page-local edits always return final geometry inside each body without overlap',()=>{
 const f=setup();try{
  let seed=0xa771,edits=[],accepted=0,refused=0;
  const random=n=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)%n;};
  for(let i=0;i<120;i++){
   const before=f.render(edits),s=before.plan.strips[random(before.plan.strips.length)];
   const action=i%5===0?{op:'auto_arrange_page',strips:before.plan.strips.map(s=>s.key)}:move(s,random(2),[random(280),random(190)],.1+random(9)/10);
   const r=f.render([...edits,action]);
   if((r.dropped??[]).length){refused++;assert.deepEqual(r.plan,before.plan);assert.match(r.dropped.at(-1).reason,/^Page \d+ .*\./);}
   else {accepted++;safe(r);edits.push(action);}
  }
  assert.ok(accepted>20 && refused>0,JSON.stringify({accepted,refused}));
 }finally{f.s.free();}
});

test('review: protection follows Split, Separate, Crop, grain merge and page renumbering',async t=>{
 for(const kind of ['split','separate','crop','merge','remove page','move page'])await t.test(kind,()=>{
  const f=setup();try{
   const [a,b]=f.base.strips,band=a.bands[0].key;
   let edits=[move(a,0,[8,14])];
   if(['split','separate','merge'].includes(kind)){
    edits.push({op:'split',band,axis:'x',at_um:110});
    if(kind!=='split')edits.push({op:'separate',strip:a.key});
    if(kind==='merge'){
     const divided=f.render(edits),children=divided.plan.strips.filter(s=>s.key.area===a.key.area);
     edits.push({op:'move_grains',area:a.area,grains:children[1].bands.flatMap(b=>b.grains),to:{strip:children[0].key}});
    }
   }
   if(kind==='crop')edits.push({op:'crop',band,mosaic_rect_um:a.bands[0].mosaic_rect_um});
   if(kind==='remove page')edits.push({op:'add_sheet',at:0},{op:'remove_sheet',sheet:0,move_content:true});
   if(kind==='move page')edits.push({op:'move_sheet',from:0,to:1});
   const before=f.render(edits);assert.deepEqual(before.dropped??[],[]);
   const fixed=before.plan.strips.find(s=>s.area===a.area),after=f.render([...edits,move(b,fixed.sheet,[190,140],.1)]);
   assert.equal(after.dropped?.length,1);assert.deepEqual(after.plan,before.plan);assert.match(after.dropped[0].reason,new RegExp(`^Page ${fixed.sheet+1} `));
  }finally{f.s.free();}
 });
});

test('review: native and UI page-local refusals identify locked and missing destinations',async()=>{
 const {editRefusal,proposeLayoutEdits}=await import('./strip-edit.ts');
 const f=setup();try{
  const [a,b]=f.base.strips,locked={...f.base,strips:f.base.strips.map(s=>({...s,locked:s===b}))};
  const lockText='Page 2 has a locked piece or page. Unlock it before arranging these pieces.';
  const auto={op:'auto_arrange_page',strips:[a.key,b.key]};
  assert.equal(editRefusal(locked,auto),lockText);
  assert.equal((await proposeLayoutEdits(locked,[],[{...auto,op:'auto_arrange'}],()=>{throw Error('locked edit reached engine');})).refused,lockText);
  const r=f.render([{op:'lock',target:{strips:[b.key]},locked:true},auto]);
  assert.equal(r.dropped[0].reason,lockText);
  assert.equal(editRefusal(f.base,move(a,3,[8,14])),'Page 4 is not available. Choose an existing page.');
  const outside={...f.base,strips:f.base.strips.map(s=>s===b?{...s,origin_mm:[400,400]}:s)};
  const input={version:3,params:outside.params,um_per_mm:outside.um_per_mm,base_plan:outside,edits:[move(a,0,[20,30],.2)]};
  const accepted=JSON.parse(f.s.print_plan_lazy(JSON.stringify(outside),JSON.stringify(input),f.grains,f.tones,0));
  assert.deepEqual(accepted.dropped??[],[]);
  assert.deepEqual(accepted.plan.strips[1],outside.strips[1]);
 }finally{f.s.free();}
});

test('review: selected mixed sections validate their final references before an accepted drop',()=>{
 const f=setup();try{
  const [a,b]=f.base.strips;
  const r=f.render([{op:'scale_section',strips:[a.key],um_per_mm:4},{op:'transform_page',pieces:[move(a,0,[8,25],.3).pieces[0],move(b,0,[150,25],.5).pieces[0]]}]);
  assert.deepEqual(r.dropped??[],[]);safe(r);
  assert.ok(r.plan.strips.every(s=>s.section_references));
 }finally{f.s.free();}
});

test('review: anchor refusals for marked edits name the requested page',()=>{
 const f=setup();try{
  const bogus={...f.base.strips[0].key,grains_hash:'invented missing piece'},edit=move({key:bogus},1,[8,25],.5);
  const input={version:3,params:f.base.params,um_per_mm:f.base.um_per_mm,base_plan:f.base,edits:[edit],anchors:[{key:bogus,grains:['10000000-0000-4000-8000-999999999999']}]};
  const r=JSON.parse(f.s.print_plan_lazy(JSON.stringify(f.base),JSON.stringify(input),f.grains,f.tones,0));
  assert.equal(r.dropped[0].reason,'Page 2 cannot place the selected pieces. Select pieces on an existing page and use a valid position and size.');
  assert.deepEqual(r.plan,f.base);
 }finally{f.s.free();}
});
