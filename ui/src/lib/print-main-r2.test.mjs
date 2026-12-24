import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as wasm from './core/pkg/grainatlas.js';
import {printBrowserFixture,sevenSamplePrintFixture} from '../../../scripts/perf/print-browser-fixture.mjs';
const {printDriver,runR2,sevenSampleSpotsFixture}=await import('../../../scripts/perf/print-differential-driver.mjs');
const {digest,fingerprints}=await import('../../../scripts/perf/print-main-fingerprints.mjs');
const {freshPrintPage}=await import('./print-oracle-engine.ts');
const {printProject}=await import('./print-project.ts');
const {canonicalPrintPage}=await import('./print-page-canonical.ts');
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
test('main R2: seven samples, display toggles, Arrange and ArrowRight retain the main leader side and every export byte',async()=>{
 const expected=JSON.parse(readFileSync(new URL('./print-main-r2.json',import.meta.url),'utf8'));
 const project=sevenSampleSpotsFixture(printBrowserFixture().project,sevenSamplePrintFixture),d=await printDriver(new URL('../../../',import.meta.url),wasm,project);
 try{
  await runR2(d);const out=d.output();
  assert.equal(d.sheet.grain_labels,true,'history saving retains the selected grain numbers');
  assert.deepEqual(fingerprints(out),expected.fingerprints);
  const leader=svg=>svg.match(/data-spot-leader="50000000-0000-4000-8000-000000000001"[^]*?<path d="([^"]+)"/)?.[1];
  assert.equal(leader(out.pages[0]),expected.leader);
  d.session.print_task(d.result.job_id,'pdf_begin',0);
  for(let page=0;page<out.pages.length;page++)d.session.print_task(d.result.job_id,'pdf_prepare',page);
  for(let page=0;page<out.pages.length;page++)d.session.print_task(d.result.job_id,'pdf_page',page);
  assert.equal(digest(d.session.print_task(d.result.job_id,'pdf_finish',0)),expected.pdf,'exact main PDF bytes');
  const fresh=freshPrintPage(wasm,{project:printProject(project,d.app.spots,d.app.printLabels),automaticPlan:d.base,shownPlan:d.result.plan,controls:d.sheet,style:'sheets',grains:d.app.grains,tone:d.app.tone,page:0});
  const frame=JSON.parse(new TextDecoder().decode(d.session.print_task(d.result.job_id,'screen',0)));
  assert.equal(canonicalPrintPage(frame.svg),canonicalPrintPage(fresh.svg));
  assert.equal(canonicalPrintPage(out.pages[0]),canonicalPrintPage(fresh.svg));
 }finally{d.close();}
});
