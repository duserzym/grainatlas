import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as wasm from './core/pkg/grainatlas.js';
import {cases,digest,run} from '../../../scripts/perf/arrange-legacy.mjs';
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
// Explicitly recorded from the unmodified 06adb5d engine for ARR1. Existing
// goldens and the twelve main fingerprints are separate and never regenerated.
const EXPECTED_06ADB5D='6a6c15e66cf84d3ab25d5780bbe3c61ea6b7849e4b031dbf00fa4bf318c12db9';
test('ARR1: 24 seeded saved v2/v3 recipes retain exact 06adb5d plans, SVG, registration, PDF, applied and dropped edits',()=>{
 const records=cases(true).map(c=>({case:c,output:run(wasm,c)}));
 assert.equal(records.length,24);assert.ok(records.some(r=>r.output.dropped.length));assert.ok(records.some(r=>!r.output.dropped.length));
 assert.equal(digest(records),EXPECTED_06ADB5D);
});
