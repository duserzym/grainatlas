// Offline procedural mount only. Writes timing JSON; no browser or network.
import '../../scripts/perf/store-loader.mjs';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {printSpeedMount} from '../src/lib/print-speed-mount.ts';
const {defaultPrintSheet}=await import('../src/lib/print-defaults.ts');
import {printProjectJson} from '../src/lib/print-project.ts';
import {printUiWork} from '../src/lib/print-timings.ts';
import {initSync,Session,default_params} from '../src/lib/core/pkg/grainatlas.js';
initSync({module:readFileSync(new URL('../src/lib/core/pkg/grainatlas_bg.wasm',import.meta.url))});
const project=printSpeedMount(JSON.parse(default_params())),ui=project.grainatlas_ui;
const measure=fn=>{const start=performance.now(),value=fn();return {value,ms:performance.now()-start};};
const runs=[];
for(let i=0;i<3;i++) {
 const projectText=measure(()=>printProjectJson(project,ui.spots,{pins:{},size_mm:'auto'},structuredClone));
 const grainText=measure(()=>JSON.stringify(ui.grains));
 const session=new Session('Invented');
 try {
  const load=measure(()=>session.load_project(projectText.value));
  const planned=measure(()=>session.print_sheets_open(JSON.stringify(defaultPrintSheet(project)),grainText.value,JSON.stringify(ui.tone),''));
  const parsed=measure(()=>JSON.parse(planned.value));
  runs.push({project_encode_ms:projectText.ms,project_characters:projectText.value.length,grain_encode_ms:grainText.ms,grain_characters:grainText.value.length,project_load_ms:load.ms,plan_ms:planned.ms,reply_parse_ms:parsed.ms,reply_characters:planned.value.length,pages:parsed.value.pages.length});
 } finally {session.free();}
}
const result={kind:'Node and shipped wasm, not browser latency',areas:6,grains:2183,spots:341,runs,work:{...printUiWork}};
mkdirSync(new URL('../../target/',import.meta.url),{recursive:true});writeFileSync(new URL('../../target/correct-ui-measurements.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
