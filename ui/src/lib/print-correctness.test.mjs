import '../../../scripts/perf/store-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {printFingerprint,revision} from './print-cache.ts';
const {publishedPrintTones}=await import('./published-print.ts');
import {neutralTone} from './bundle-tone.ts';
import {PrintTiming,printUiWork} from './print-timings.ts';
import {printProjectJson} from './print-project.ts';
const layout=readFileSync(new URL('../screens/Layout.svelte',import.meta.url),'utf8');
const start=layout.indexOf('  function fingerprint('),end=layout.indexOf('  let madeControls',start);
const source=ts.transpileModule(layout.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
function fingerprinter(app) {
 return new Function('app','printFingerprint','revision','publishedPrintTones',`const isSheetsStyle=s=>s==='sheets'||s==='spots',pickRows=[];const controls=()=>({style:'sheets',sheetMode:'grains',sheet:{spots:'placed'}});${source}return fingerprint;`)(app,printFingerprint,revision,publishedPrintTones);
}
function appRecord() {
 const tone=neutralTone(),area={id:'invented',tiles:[],placement:null,mosaic:{w:10,h:10,um_per_px:1},params:{tone}};
 return {id:1,project:{uuid:'invented',areas:[area],package:{name:'Invented'},sample_metadata:{},grainatlas_ui:{}},remote:{server:'https://unused.test',projectId:'invented',atlas:{areas:[{id:area.id,mosaic_sha256:'hash'}]}},sync:{baseRevision:1},stitched:{invented:{mosaic:area.mosaic,placement:null}},params:{invented:{tone}},publishedAreas:{},grains:{invented:[]},spots:[],tone:{},labels:[]};
}
test('background published areas cannot invalidate a print result; actual controls, grains and tones do',()=>{
 const app=appRecord(),fingerprint=fingerprinter(app),before=fingerprint();
 app.stitched={invented:{...app.stitched.invented,placement:{positions:[[1,2]]}}};
 app.params={invented:{tone:neutralTone()}};app.tone={invented:neutralTone()};app.pixelsVersion=8;
 app.remote={...app.remote};
 assert.equal(fingerprint(),before,'resident placement and equivalent display defaults are acquisition state');
 assert.notEqual(fingerprint({style:'sheets',sheetMode:'grains',sheet:{spots:'none'}}),before);
 app.grains={invented:[{id:'new'}]};assert.notEqual(fingerprint(),before);
 const other=appRecord(),read=fingerprinter(other),original=read();other.tone={invented:{...neutralTone(),gamma:1.3}};assert.notEqual(read(),original);
});
test('saved display choices do not invalidate the cutting guard; real margin changes do',async()=>{
 const {sheetGeometryControls}=await import('./print-labels.ts');
 const app=appRecord(),fingerprint=fingerprinter(app);
 const c={style:'sheets',sheetMode:'grains',sheet:{spots:'placed',grain_labels:false,spot_names:'full',margin_mm:8}};
 const before=fingerprint(sheetGeometryControls(c),false);
 app.project.print_sheets={version:3,edits:[],params:{spots:'none',spot_names:'short',grain_labels:true}};
 assert.equal(fingerprint(sheetGeometryControls({...c,sheet:{...c.sheet,spots:'none',spot_names:'short',grain_labels:true}}),false),before);
 assert.notEqual(fingerprint(sheetGeometryControls({...c,sheet:{...c.sheet,margin_mm:9}}),false),before);
});
test('project text preparation never visits saved outlines and reports the actual transport count',()=>{
 const app=appRecord();let reads=0;
 app.project.grainatlas_ui.grains={invented:[{get polygon_um(){reads++;throw Error('outline copied');}}]};
 const before={...printUiWork},timing=new PrintTiming();
 const json=printProjectJson(app.project,app.spots,{pins:{},size_mm:'auto'},structuredClone);timing.step('invented-encoding');timing.finish();
 assert.equal(reads,0);assert.equal(JSON.parse(json).grainatlas_ui.grains,undefined);
 assert.equal(printUiWork.projectEncodes-before.projectEncodes,1);assert.equal(printUiWork.projectCharacters-before.projectCharacters,json.length);
});
