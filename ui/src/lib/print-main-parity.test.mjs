import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {printSpeedMount} from './print-speed-mount.ts';
import {makePrintEdits} from './strip-edit.ts';
const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
import * as wasm from './core/pkg/grainatlas.js';
wasm.initSync({module:readFileSync(process.env.OPS5_BASELINE_WASM ?? new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
const hash=value=>createHash('sha256').update(typeof value==='string'||value instanceof Uint8Array?value:JSON.stringify(value)).digest('hex');
test('invented outputs remain byte-identical to the pre-OPS5 main wasm',()=>{
 const project=printSpeedMount(JSON.parse(wasm.default_params()));project.areas=project.areas.slice(0,1);
 const ui=project.grainatlas_ui;ui.grains={a0:ui.grains.a0.slice(0,8)};ui.spots=ui.spots.filter(s=>ui.grains.a0.some(g=>g.id===s.grain_id));
 project.areas[0].mosaic={...project.areas[0].mosaic,w:1600,h:500};
 const session=new wasm.Session('Invented main parity'),frozen=JSON.stringify(project),out={};
 const grains=JSON.stringify(ui.grains),tone=JSON.stringify(ui.tone);
 const params={...printFileParams(defaultPrintSheet(project),'Invented'),printed:'2026-01-01 00:00 UTC'};
 try{
  session.load_project(frozen);session.load_bundle_area('a0',1600,500,Uint8Array.from({length:800000},(_,i)=>(i*17+Math.floor(i/1600)*31)%256));
  let result=JSON.parse(session.print_sheets_lazy(JSON.stringify(params),grains,tone,'',0));
  const initial=result;session.print_task(result.job_id,'accept',0);
  out.plan=hash(result.plan);out.screen=hash(session.print_task(result.job_id,'screen',0));
  for(let page=0;page<result.pages.length;page++)session.print_task(result.job_id,'quality',page);
  const full=session.print_task(result.job_id,'full',0),summary=session.print_task(result.job_id,'summary',0);
  out.print=hash(full);out.summary=hash(summary);out.registration=hash(JSON.parse(new TextDecoder().decode(summary)).registration);
  session.print_task(result.job_id,'pdf_begin',0);
  for(let page=0;page<result.pages.length;page++){session.print_task(result.job_id,'pdf_prepare',page);session.print_task(result.job_id,'pdf_page',page);}
  out.pdf=hash(session.print_task(result.job_id,'pdf_finish',0));
  const edits=[{op:'add_sheet',at:result.pages.length},{op:'lock',target:{strips:[result.plan.strips[0].key]},locked:true}];
  result=JSON.parse(session.print_plan_lazy(JSON.stringify(initial.plan),JSON.stringify(makePrintEdits(initial.plan,edits,result.plan,[],true)),grains,tone,0));
  session.print_task(result.job_id,'accept',0);out.edited=hash(session.print_task(result.job_id,'screen',0));
  result=JSON.parse(session.print_plan_lazy(JSON.stringify(initial.plan),JSON.stringify(makePrintEdits(initial.plan,[],result.plan,[],true)),grains,tone,0));
  session.print_task(result.job_id,'accept',0);assert.equal(hash(session.print_task(result.job_id,'screen',0)),out.screen,'undo restores exact frame');
  assert.equal(JSON.stringify(project),frozen,'opening, rendering and edits do not mutate the saved project');
  if(process.env.OPS5_BASELINE_WASM)console.log(JSON.stringify(out));
  assert.deepEqual(out,EXPECTED_MAIN);
 }finally{session.free();}
});
// Recorded from the unmodified main wasm before the OPS5 build.
const EXPECTED_MAIN={
  "plan": "732db17854c5c34af00e2a42f76241054978f217a12d7ce03782ba599882b88f",
  "screen": "b51d42c2e55a395502f9857fba541db84b6818fb93cbd1256680ce122e062a81",
  "print": "de48f9cbaec22a100f0de8a981d06e1413361246d61455360e57f0576c78618b",
  "summary": "76967ddb9281836297c36662cd16fc0a1ef99b05b06275c46d37fc1f9bd1b59a",
  "registration": "071d7f1d8bd57e2bcc7445f7867b2745aafd0209c7739d017375817739f67e30",
  "pdf": "2db12e2790b4ec097b06d6a1dd69c6974651304f58e2cd9ea165ffc49cc718e4",
  "edited": "ce1a4d458006dbec32a656b1c3aed15e035a9ba5ccc4c3aede1ad52a30479cf4"
};

test('calibrated mount keeps the main SVG bytes at automatic and changed scale, including empty-page removal',()=>{
 const project=printSpeedMount(JSON.parse(wasm.default_params())),ui=project.grainatlas_ui;
 const expected=[['0ff180d810e7f06c9881b4b1ef7e576e40298c8c43134cd51c34a15cc5f3777d','d1db54a12a470dc6ee4d73b1f60cadfed7e8e5bd2e8e4a9f89a15601173444c0'],['8627e579d16f38b21f5aad41ae88169ea09e0802cc453ad901fcb4b66180660f','11b6d74ba299560d7bf3763f63649a4a61943cd1e304dcf785ca996d1ee59f35']];
 for(const [index,scale] of ['auto',3.5].entries()){
  const session=new wasm.Session('Invented profile');session.load_project(JSON.stringify(project));
  const params={...printFileParams(defaultPrintSheet(project),'Invented'),um_per_mm:scale,grain_labels:false,printed:'2026-01-01 00:00 UTC'},grains=JSON.stringify(ui.grains),tone=JSON.stringify(ui.tone);
  try{
   let r=JSON.parse(session.print_sheets_lazy(JSON.stringify(params),grains,tone,'',0));const base=r.plan;
   if(scale==='auto')assert.equal(r.pages.length,33);
   session.print_task(r.job_id,'accept',0);assert.equal(hash(session.print_task(r.job_id,'screen',0)),expected[index][0]);
   const edits=[{op:'add_sheet',at:r.pages.length}];
   r=JSON.parse(session.print_plan_lazy(JSON.stringify(base),JSON.stringify(makePrintEdits(base,edits,r.plan,[],true)),grains,tone,r.pages.length));session.print_task(r.job_id,'accept',0);
   edits.push({op:'remove_sheet',sheet:r.pages.length-1});
   r=JSON.parse(session.print_plan_lazy(JSON.stringify(base),JSON.stringify(makePrintEdits(base,edits,r.plan,[],true)),grains,tone,r.pages.length-1));session.print_task(r.job_id,'accept',0);
   assert.equal(hash(session.print_task(r.job_id,'screen',r.pages.length-1)),expected[index][1]);
  }finally{session.free();}
 }
});

test('real text resizing changes its measured selection box and wraps without changing type size',()=>{
 const project=printSpeedMount(JSON.parse(wasm.default_params()));project.areas=project.areas.slice(0,1);project.grainatlas_ui.grains={a0:project.grainatlas_ui.grains.a0.slice(0,3)};
 const session=new wasm.Session('Invented text resize');session.load_project(JSON.stringify(project));
 try{
  const ui=project.grainatlas_ui,params={...printFileParams(defaultPrintSheet(project),'Invented'),printed:'fixed'};
  const r=JSON.parse(session.print_sheets_lazy(JSON.stringify(params),JSON.stringify(ui.grains),JSON.stringify(ui.tone),'',0));
  const design={version:1,template:'strip',all:{},sheets:{},added:[{id:'added.resize',kind:'text',scope:'all',x:20,y:100,w:100,h:50,runs:[{text:'Invented text resized into a narrower box wraps onto several lines'}]}]};
  const measure=()=>JSON.parse(session.print_page_items(JSON.stringify(r.plan),JSON.stringify(design),1));
  const wide=measure();design.added[0].w=20;const narrow=measure();
  const box=p=>p.items.find(i=>i.id==='added.resize');
  assert.equal(box(wide).w,100);assert.equal(box(narrow).w,20);assert.deepEqual(box(wide).style,box(narrow).style);
  assert.ok(box(narrow).lines.length>box(wide).lines.length);assert.notEqual(narrow.svg,wide.svg);
 }finally{session.free();}
});

test('a visible label size change reaches the exact visible font size and leaves registered spots intact',()=>{
 const project=printSpeedMount(JSON.parse(wasm.default_params())),ui=project.grainatlas_ui,before=JSON.stringify(ui.spots);
 const session=new wasm.Session('Invented label size');session.load_project(JSON.stringify(project));
 try{
  const params={...printFileParams(defaultPrintSheet(project),'Invented'),template:undefined,print_items:undefined,planner_version:2,grain_labels:true,printed:'fixed'};
  const base=JSON.parse(session.print_sheets_lazy(JSON.stringify(params),JSON.stringify(ui.grains),JSON.stringify(ui.tone),'',0)).plan;
  let previous;
  for(const size_mm of [4,1.6]){
   const plan={...base,print_spots:ui.spots,print_labels:{size_mm,pins:{}}};
   const r=JSON.parse(session.print_plan_lazy(JSON.stringify(plan),'[]',JSON.stringify(ui.grains),JSON.stringify(ui.tone),0));session.print_task(r.job_id,'accept',0);
   const frame=JSON.parse(new TextDecoder().decode(session.print_task(r.job_id,'screen',0)));
   const labels=[...frame.svg.matchAll(/<text\b[^>]*data-spot-label=[^>]*>/g)];assert.ok(labels.length);
   assert.equal(frame.report.size_mm,size_mm);assert.ok(labels.every(([tag])=>Number(tag.match(/\bfont-size="([^"]+)"/)[1])===size_mm));
   if(previous)assert.notEqual(frame.svg,previous);previous=frame.svg;
  }
  assert.equal(JSON.stringify(ui.spots),before);
 }finally{session.free();}
});
