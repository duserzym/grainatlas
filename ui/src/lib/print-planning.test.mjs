import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {printPlanningKey}=await import('./print-planning.ts');
const {preparationKey}=await import('./print-ahead.ts');
const {presentedPrintPlan,presentedPrintEdits}=await import('./print-presentation.ts');
import {printBrowserFixture} from '../../../scripts/perf/print-browser-fixture.mjs';
const {printDriver}=await import('../../../scripts/perf/print-differential-driver.mjs');
import * as wasm from './core/pkg/grainatlas.js';
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});

// Cover every public SheetParams field, including the planner's optional hints.
// A new field must be assigned an explicit invalidation case here.
const changes={template:'header',print_items:{version:1,template:'strip',all:{},sheets:{},added:[]},item_scale_um_per_mm:7,item_details_empty:false,
 planner_version:2,orientation:'portrait',header:'full',writing_gap_mm:10,largest_grain_mm:55,repeat_context:true,grain_labels:true,spots:'none',spot_names:'short',
 paper:'a4',landscape:false,packing:'packed',organize:'sample',margin_mm:9,um_per_mm:5,target_grain_mm:7,pad_um:23,gap_break_um:425,context_um:430,min_group:4,
 min_cluster_grains:4,overlap_um:5,min_cut_grains:4,max_repeated_fraction:.4,min_grain_um:36,max_grain_um:500,spot_sizes_um:[15,25],
 enhance:{denoise:false,denoise_h:.8,sharpen:false,sharpen_radius:1.6,sharpen_amount:.55,strip:false,strip_grey:22,strip_margin_um:6},
 title:'Invented title',lab:'Invented lab',project:'Invented.grainatlas',registration_file:'Invented.json'};
test('planning provenance covers every SheetParams field; the clock and saved recipe are separate',()=>{
 const source=readFileSync(new URL('./core/types.ts',import.meta.url),'utf8'),fields=[...source.split('export interface SheetParams {')[1].split('\n}')[0].matchAll(/^  (\w+)\??:/gm)].map(m=>m[1]).sort();
 assert.deepEqual([...Object.keys(changes),'printed'].sort(),fields);
 const {project}=printBrowserFixture(),ui=project.grainatlas_ui,p={printed:'fixed'};
 const key=()=>printPlanningKey(project,p,ui.grains,ui.tone);
 const first=key();p.printed='later';assert.equal(key(),first);
 project.print_sheets={version:3,params:p,um_per_mm:4,edits:[]};assert.equal(key(),first);
 for(const [field,value] of Object.entries(changes)){p[field]=value;assert.notEqual(key(),first,field);delete p[field];}
 for(const edit of [()=>project.sample_metadata={Invented:{mineral:'Invented'}},()=>project.areas[0].sample='Other invented sample',()=>project.areas[0].mosaic.w++,()=>ui.tone.a={...ui.tone.a,gamma:1.1},()=>ui.grains.a=[...ui.grains.a]]){const before=key();edit();assert.notEqual(key(),before);}
 const prepared=()=>preparationKey(project,p,ui.grains,ui.tone),before=prepared();
 project.package={...project.package,name:'Other invented package'};
 assert.notEqual(prepared(),before,'idle-prepared cuts retain their package metadata provenance');
});

test('every planning parameter change followed by Make equals a cold generation',async()=>{
 for(const [field,value] of Object.entries(changes)){
  const {project}=printBrowserFixture();delete project.print_sheets;delete project.print_items;
  const d=await printDriver(new URL('../../../',import.meta.url),wasm,project);
  try{
   await d.make();const before=d.calls.plans;
   d.sheet[field]=value;
   if(field==='spot_sizes_um')d.setSpotSizes(value.join(','));
   // Project/file fields come from the requested file, and project designs
   // own their template. Exercise the direct key above for these derived values.
   if(field==='project'||field==='registration_file')d.app.projectPath={path:'/invented/Other invented.grainatlas'};
   await d.make();assert.equal(d.calls.plans,before+1,field);
   const ui=project.grainatlas_ui,p=d.base.params;
   const cold=JSON.parse(d.session.print_sheets_lazy(JSON.stringify(p),JSON.stringify(ui.grains),JSON.stringify(ui.tone),'',0));
   assert.deepEqual(d.base,cold.plan,field);
   const count={...d.calls};await d.make();assert.deepEqual(d.calls,count,`${field}: unchanged Make makes no engine request`);
  }finally{d.close();}
 }
});


test('metadata, ownership, geometry, tone and item-size changes followed by Make equal a cold generation',async()=>{
 const edits=[
  d=>d.app.project.sample_metadata={[d.app.project.areas[0].sample]:{mineral:'Invented mineral '.repeat(8)}},
  d=>d.app.project.areas[0].name='Invented changed area',
  d=>d.app.project.areas[0].tiles=[{file:'invented-stage',sha256:'',pos_um:[0,0],stage_nm:[1000,0],pixel_size_nm:1000,w:1600,h:2400}],
  d=>d.app.project.areas[0].mosaic.w++,
  d=>d.app.grains.a=d.app.grains.a.map((g,i)=>i===0?{...g,sample:'Invented other owner'}:g),
  d=>d.app.tone.a={...d.app.tone.a,gamma:1.1},
  d=>d.app.project.image_edits={version:1,areas:{a:{rotate_deg:90,flip_h:false,flip_v:false,masks:[]}}},
  d=>d.app.project.print_items={version:1,template:'strip',all:{printed:{w:50,h:8,style:{size_mm:3}}},sheets:{},added:[]},
 ];
 for(const edit of edits){
  const {project}=printBrowserFixture();delete project.print_sheets;delete project.print_items;
  const d=await printDriver(new URL('../../../',import.meta.url),wasm,project);
  try{await d.make();edit(d);await d.make();assert.equal(d.calls.plans,2);
   const cold=JSON.parse(d.session.print_sheets_lazy(JSON.stringify(d.base.params),JSON.stringify(d.app.grains),JSON.stringify(d.app.tone),'',0));assert.deepEqual(d.base,cold.plan);
  }finally{d.close();}
 }
});

test('Make after details replays saved edits and reports the same dropped edits as a cold generation',async()=>{
 const {project}=printBrowserFixture();delete project.print_sheets;delete project.print_items;
 const d=await printDriver(new URL('../../../',import.meta.url),wasm,project);
 try {
  d.sheet.um_per_mm=4;await d.make();const strip=d.base.strips[0];
  const recipe={version:2,params:d.base.params,um_per_mm:d.base.um_per_mm,edits:[
   {op:'add_sheet',at:0},
   {op:'hide',strip:{...strip.key,grains_hash:'invented-missing-strip'}},
  ]};
  project.print_sheets=recipe;const saved=JSON.stringify(recipe);
  await d.details();await d.make();assert.equal(d.calls.plans,2);
  const grains=JSON.stringify(d.app.grains),tone=JSON.stringify(d.app.tone);
  const cold=JSON.parse(d.session.print_sheets_lazy(JSON.stringify(d.base.params),grains,tone,'',0));
  const base=presentedPrintPlan(cold.plan,d.sheet,'sheets',project.print_items,d.app.spots,d.app.printLabels,project.sample_metadata);
  const replay=JSON.parse(d.session.print_plan_lazy(JSON.stringify(base),JSON.stringify(presentedPrintEdits(base,recipe,project.print_items)),grains,tone,0));
  assert.deepEqual(d.base,cold.plan);assert.deepEqual(d.drops,replay.dropped);
  assert.equal(d.drops.length,1,JSON.stringify(d.drops));assert.equal(d.drops[0].index,1);
  assert.deepEqual(d.edits,[recipe.edits[0]]);assert.equal(JSON.stringify(project.print_sheets),saved);
 }finally{d.close();}
});
