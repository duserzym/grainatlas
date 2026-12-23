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
