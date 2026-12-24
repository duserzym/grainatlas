import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as wasm from './core/pkg/grainatlas.js';
import {printSpeedMount} from './print-speed-mount.ts';
import {printDriver,runSequence,DIFFERENTIAL_SEQUENCES} from '../../../scripts/perf/print-differential-driver.mjs';
import {fingerprints} from '../../../scripts/perf/print-main-fingerprints.mjs';
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
const baseline=JSON.parse(readFileSync(new URL('./print-main-fingerprints.json',import.meta.url),'utf8'));
assert.ok(baseline.revision.startsWith('8205f52'));
assert.deepEqual(baseline.records.map(record=>record.name),DIFFERENTIAL_SEQUENCES);
for(const [index,name] of DIFFERENTIAL_SEQUENCES.entries())test(`main differential: ${name}, then saved project reopened`,async()=>{
 const project=printSpeedMount(JSON.parse(wasm.default_params())),d=await printDriver(new URL('../../../',import.meta.url),wasm,project);
 let saved;
 try{
  await runSequence(d,index);assert.equal(d.app.error,undefined);
  assert.deepEqual(fingerprints(d.output()),baseline.records[index].final,'plan geometry and metadata, exact registration and every export SVG');
  assert.deepEqual(d.drops,baseline.records[index].dropped);
  saved=d.saved();
 }finally{d.close();}
 const reopened=await printDriver(new URL('../../../',import.meta.url),wasm,saved);
 try{await reopened.make();assert.deepEqual(fingerprints(reopened.output()),baseline.records[index].reopened,'saved recipe reopened');assert.deepEqual(reopened.drops,baseline.records[index].reopenedDropped);}finally{reopened.close();}
});
