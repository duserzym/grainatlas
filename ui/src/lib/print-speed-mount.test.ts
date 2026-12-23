import {it,expect} from 'vitest';
// @ts-expect-error Node-only test; the browser app tsconfig excludes Node types.
import {readFileSync} from 'node:fs';
import * as wasm from './core/pkg/grainatlas.js';
import {defaultPrintSheet,printFileParams} from './print-defaults';
import {printSpeedMount} from './print-speed-mount';
wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
it('plans 33 sheets from the six-area invented mount with the real default controls',()=>{
  const project=printSpeedMount(JSON.parse(wasm.default_params())),session=new wasm.Session(project.name);
  try {
    session.load_project(JSON.stringify(project));
    const ui=project.grainatlas_ui as any,params=printFileParams(defaultPrintSheet(project),project.package.name);
    const start=performance.now(),result=JSON.parse(session.print_sheets_open(JSON.stringify(params),JSON.stringify(ui.grains),JSON.stringify(ui.tone),''));
    console.log(JSON.stringify({name:'invented metadata plan',ms:performance.now()-start,pages:result.pages.length,grains:2183,areas:6}));
    expect(result.pages).toHaveLength(33);
    expect(result.plan.sheet_bodies).toHaveLength(33);
    expect(result.plan.strips.every((s:any)=>project.areas.some(a=>a.id===s.area))).toBe(true);
  } finally {session.free();}
});
