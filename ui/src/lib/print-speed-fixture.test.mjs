import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {printSpeedFixture} from '../../e2e/print-speed-fixture.ts';
import {initSync,Session} from './core/pkg/grainatlas.js';
const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
test('Node builds and reopens the invented published speed fixture with all six areas and 33 pages',async()=>{
  const directory=await printSpeedFixture(),project=JSON.parse(await readFile(directory+'/project.json','utf8'));
  assert.equal(project.areas.length,6);assert.equal(project.grainatlas_ui.spots.length,341);
  assert.equal(Object.values(project.grainatlas_ui.grains).flat().length,2183);
  assert.ok(project.areas.every(a=>a.tiles.every(t=>/^[a-f0-9]{64}$/.test(t.sha256))));
  const manifest=JSON.parse(await readFile(directory+'/atlas.json','utf8'));
  for(const area of project.areas) {
    const atlas=manifest.areas.find(a=>a.id===area.id);
    assert.ok(atlas);
    const level=atlas.levels[0];
    assert.ok((await readFile(`${directory}/${atlas.path}/${level.z}/0_0.webp`)).length>0);
    assert.equal(atlas.w,area.mosaic.w);assert.equal(atlas.h,area.mosaic.h);
  }
  initSync({module:await readFile(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
  const session=new Session('Invented speed fixture proof');
  try {
    session.load_project(JSON.stringify(project));
    const result=JSON.parse(session.print_sheets_open(JSON.stringify(printFileParams(defaultPrintSheet(project),'Invented')),JSON.stringify(project.grainatlas_ui.grains),JSON.stringify(project.grainatlas_ui.tone),''));
    assert.equal(result.pages.length,33);
  }finally{session.free();}
});
