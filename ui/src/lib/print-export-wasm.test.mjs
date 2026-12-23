import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import '../../../scripts/perf/store-loader.mjs';
import {printBrowserFixture,sevenSamplePrintFixture} from '../../../scripts/perf/print-browser-fixture.mjs';
import {initSync,Session} from './core/pkg/grainatlas.js';
import ts from 'typescript';
import {registerHooks} from 'node:module';
registerHooks({load(url,context,next){const value=next(url,context);if(/\/print-(screen|quality)\.ts$/.test(url))return {format:'module',shortCircuit:true,source:ts.transpileModule(String(value.source),{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText};return value;}});
const {PrintScreen}=await import('./print-screen.ts');
const {PrintQuality}=await import('./print-quality.ts');
import {printExport} from './print-export.ts';
import {printProject} from './print-project.ts';
initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});

test('real wasm: odd visits, two exports and a returned screen equal a direct quality run byte for byte',async()=>{
  const fixture=printBrowserFixture(),{record}=sevenSamplePrintFixture(fixture.project);
  record.grainatlas_ui.spots=record.areas.map((area,i)=>{
    const g=record.grainatlas_ui.grains[area.id][0];
    return {id:`90000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,area_id:area.id,grain_id:g.id,sample:area.sample,name:`Invented ${i+1}`,x_um:g.centroid_um[0],y_um:g.centroid_um[1],diameter_um:25,kind:'spot',comment:'',created:'',created_by:'',n:1,grain_number:g.number};
  });
  const sessions=[],prepare=()=>{
    const s=new Session('Invented export isolation');sessions.push(s);
    s.load_project(JSON.stringify(record));
    for(const area of record.areas) s.load_bundle_area(area.id,1600,2400,fixture.pixels);
    // Use the production loadProject payload, with polygons omitted.
    s.load_project(JSON.stringify(printProject(record,record.grainatlas_ui.spots,{size_mm:'auto',pins:{}})));
    const params={template:'strip',planner_version:3,grain_labels:false,spots:'placed',spot_names:'full',um_per_mm:4,printed:'fixed',enhance:{denoise:false,sharpen:false}};
    const r=JSON.parse(s.print_sheets_open(JSON.stringify(params),JSON.stringify(record.grainatlas_ui.grains),'{}',''));
    const calls=[],core={printTask:async(job,action,page=0)=>{calls.push([job,action,page]);return s.print_task(job,action,page);},printPages:async job=>JSON.parse(new TextDecoder().decode(s.print_task(job,'full',0))).pages};
    return {s,r,core,calls,quality:new PrintQuality(core,r.job_id,r.pages.length)};
  };
  const direct=prepare(),visited=prepare(),screen=new PrintScreen(visited.core,visited.r.job_id);
  const frozen=JSON.stringify(visited.r),capture=async h=>{
    const output=await printExport(h.r,h.quality,()=>{},()=>false);
    return {pages:JSON.stringify(output.pages),registration:JSON.stringify(output.summary.registration),stats:JSON.stringify(output.summary.stats),full:new TextDecoder().decode(h.s.print_task(h.r.job_id,'full',0))};
  };
  try {
    assert.ok(visited.r.pages.length>=7);
    const expected=await capture(direct);
    const expectedPDF=Buffer.from(await direct.quality.pdf(()=>{},()=>false));
    const order=[visited.r.pages.length-1,2,0,4,1,2];
    for(const page of order) await screen.show(visited.r.pages[page],page,visited.r.pages.length,()=>{});
    assert.equal(JSON.stringify(visited.r),frozen,'visits never replace the export result');
    assert.deepEqual(await capture(visited),expected);
    assert.equal(Buffer.from(await visited.quality.pdf(()=>{},()=>false)).equals(expectedPDF),true,'first PDF matches the direct full-quality run byte for byte');
    for(const page of [3,0,visited.r.pages.length-1]) await screen.show(visited.r.pages[page],page,visited.r.pages.length,()=>{});
    assert.deepEqual(await capture(visited),expected,'second export retains every page/report');
    assert.equal(Buffer.from(await visited.quality.pdf(()=>{},()=>false)).equals(expectedPDF),true,'second PDF matches byte for byte after more visits');
    screen.stop(); // Layout unmount caches the screen and its job; returning reuses them.
    const count=visited.calls.length;
    await screen.show(visited.r.pages[0],0,visited.r.pages.length,()=>{});
    assert.equal(visited.calls.length,count,'returning makes no engine call');
    assert.deepEqual(await capture(visited),expected);
    assert.equal(JSON.parse(expected.registration).spot_labels.length,visited.r.pages.length);
    assert.ok(JSON.parse(expected.registration).spot_labels.some(p=>p.labels.length));
  } finally {screen.release();for(const s of sessions)s.free();}
});

test('real wasm: shared v3 recipe and reused transport keep print, registration, export and PDF bytes',async()=>{
  const {makePrintEdits,collectAnchors}=await import('./strip-edit.ts');
  const {PrintInputTransport,WorkerPrintInputs,WorkerPrintResults,PrintResults}=await import('./core/print-transport.ts');
  const {GrainTransport,WorkerGrains}=await import('./core/transport.ts');
  const fixture=printBrowserFixture(),record=fixture.project,ui=record.grainatlas_ui;
  const session=new Session('Invented recipe parity');session.load_project(JSON.stringify(record));
  session.load_bundle_area(record.areas[0].id,1600,2400,fixture.pixels);
  const params={template:'strip',planner_version:3,grain_labels:true,spots:'placed',spot_names:'full',um_per_mm:4,printed:'fixed',enhance:{denoise:false,sharpen:false}};
  try {
    const {plan}=JSON.parse(session.print_sheets_open(JSON.stringify(params),JSON.stringify(ui.grains),'{}',''));
    const edits=[{op:'lock',target:{strips:[plan.strips[0].key]},locked:true}];
    const recipe=makePrintEdits(plan,edits,plan,[],true);
    const reference=JSON.parse(JSON.stringify({version:3,params:plan.params,um_per_mm:plan.um_per_mm,edits,anchors:collectAnchors([plan,plan]),base_plan:plan}));
    const sender=new PrintInputTransport(),receiver=new WorkerPrintInputs(),grains=new GrainTransport(),worker=new WorkerGrains();
    const output=new WorkerPrintResults(),received=new PrintResults();
    const capture=input=>{
      const raw=JSON.parse(session.print_plan_render(JSON.stringify(input.plan),JSON.stringify(input.edits),JSON.stringify(input.grains),JSON.stringify(input.tone)));
      const r=received.receive(structuredClone(output.prepare(raw)));assert.equal(JSON.stringify(r),JSON.stringify(raw));
      for(let page=0;page<r.pages.length;page++)session.print_task(r.job_id,'quality',page);
      const full=session.print_task(r.job_id,'full',0).slice(),summary=session.print_task(r.job_id,'summary',0).slice();
      session.print_task(r.job_id,'pdf_begin',0);
      for(const action of ['pdf_prepare','pdf_page'])for(let page=0;page<r.pages.length;page++)session.print_task(r.job_id,action,page);
      const pdf=session.print_task(r.job_id,'pdf_finish',0).slice();
      // Full output includes all SVGs, statistics and registration, not UI handles.
      return {full,summary,pdf};
    };
    const expected=capture({plan,edits:reference,grains:ui.grains,tone:{}});
    for(let i=0;i<2;i++) {
      const p=sender.prepare('printPlanRender',{plan,edits:recipe,grains:ui.grains,tone:{}}),g=grains.prepare('printPlanRender',p.args);
      const wire=structuredClone({args:g.args,keys:g.grainKeys,outlines:g.grainOutlines,reuse:p.reuse},{transfer:g.transfers});p.commit();g.commit();
      const input=receiver.receive('printPlanRender',worker.receive('printPlanRender',wire.args,wire.keys,wire.outlines),wire.reuse);
      assert.deepEqual(capture(input),expected);
    }
  } finally {session.free();}
});
