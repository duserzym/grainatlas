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
    const areas=project.areas as any[];
    expect(areas.reduce((sum,a)=>sum+a.tiles.length,0)).toBe(95);
    expect(areas.every(a=>a.placement.tiles.length===a.tiles.length && a.tiles.every((t:any)=>t.stage_nm?.every(Number.isFinite)))).toBe(true);
    // Stage footprints overlap while retaining two irregular rows of tiles.
    for(let i=1;i<areas.length;i++) {
      const bounds=(a:any)=>a.tiles.map((t:any)=>[t.stage_nm[1]-t.h*a.pixel_size_nm/2,t.stage_nm[1]+t.h*a.pixel_size_nm/2]);
      expect(Math.min(...bounds(areas[i]).map((b:number[])=>b[0]))).toBeLessThan(Math.max(...bounds(areas[i-1]).map((b:number[])=>b[1])));
    }
    session.load_project(JSON.stringify(project));
    const ui=project.grainatlas_ui as any,params=printFileParams(defaultPrintSheet(project),project.package.name);
    const start=performance.now(),result=JSON.parse(session.print_sheets_open(JSON.stringify(params),JSON.stringify(ui.grains),JSON.stringify(ui.tone),''));
    console.log(JSON.stringify({name:'invented metadata plan',ms:performance.now()-start,pages:result.pages.length,grains:2183,areas:6}));
    expect(result.pages).toHaveLength(33);
    expect(result.plan.sheet_bodies).toHaveLength(33);
    expect(result.plan.strips.every((s:any)=>project.areas.some(a=>a.id===s.area))).toBe(true);
  } finally {session.free();}
});
