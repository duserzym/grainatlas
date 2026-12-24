// Regenerate only with the unmodified reference engine AND reference driver.
// No network, git worktree/index writes, browser, ports or laboratory data.
// node scripts/perf/print-main-fingerprints.mjs [extracted-main-root] [wasm-dir]
import './store-loader.mjs';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {printSpeedMount} from '../../ui/src/lib/print-speed-mount.ts';
import {printBrowserFixture,sevenSamplePrintFixture} from './print-browser-fixture.mjs';
import {printDriver,runR2,sevenSampleSpotsFixture,runSequence,DIFFERENTIAL_SEQUENCES} from './print-differential-driver.mjs';
export const digest=value=>createHash('sha256').update(typeof value==='string'||value instanceof Uint8Array?value:JSON.stringify(value)).digest('hex');
export function driverPdf(d,baseline=false){const s=d.session,id=d.result.job_id;s.print_task(id,'pdf_begin',0);for(let page=0;page<d.result.pages.length;page++)s.print_task(id,'pdf_prepare',page);for(let page=0;page<d.result.pages.length;page++)s.print_task(id,'pdf_page',page);return digest(s.print_task(id,'pdf_finish',0));}
// Historical edit_base snapshots carry disposable spot-page materialization.
// Fingerprint their complete geometry/params/meta, while exports and registration
// independently fingerprint every label and marker at full quality.
function editBaseSnapshot(plan){const {spot_pages:_,...context}=plan.item_context??{};return {...plan,...(plan.item_context?{item_context:context}:{}),...(plan.edit_base?{edit_base:editBaseSnapshot(plan.edit_base)}:{})};}
export function fingerprints(output){const plan=output.plan.edit_base?{...output.plan,edit_base:editBaseSnapshot(output.plan.edit_base)}:output.plan;return {plan:digest(plan),registration:digest(output.registration),pages:output.pages.map(digest)};}
if(process.argv[1]===new URL(import.meta.url).pathname){
 const revision='8205f52',root=process.argv[2]??mkdtempSync(join(tmpdir(),'grainatlas-ops11-main-')),pkg=process.argv[3]??root+'/wasm';
 if(!process.argv[2]){
  mkdirSync(root,{recursive:true});execFileSync('tar',['-xf','-','-C',root],{input:execFileSync('git',['archive',revision],{maxBuffer:256*1024*1024})});
  execFileSync('cargo',['build','--offline','-p','grainatlas-wasm','--target','wasm32-unknown-unknown','--release'],{cwd:root,stdio:'inherit',env:{...process.env,CARGO_TARGET_DIR:root+'/target',CARGO_NET_OFFLINE:'true',CARGO_BUILD_JOBS:'4'}});
  execFileSync('wasm-bindgen',['--target','web','--out-dir',pkg,'--out-name','grainatlas',root+'/target/wasm32-unknown-unknown/release/grainatlas_wasm.wasm'],{stdio:'inherit'});
 }
 const wasm=await import(pathToFileURL(pkg+'/grainatlas.js'));wasm.initSync({module:readFileSync(pkg+'/grainatlas_bg.wasm')});
 const mainRoot=pathToFileURL(root+'/'),records=[],checkpoint=new URL('../../ui/src/lib/print-main-fingerprints.json',import.meta.url);
 const provenance={revision:execFileSync('git',['rev-parse',revision],{encoding:'utf8'}).trim(),engine_sha256:createHash('sha256').update(readFileSync(pkg+'/grainatlas_bg.wasm')).digest('hex'),driver_sha256:digest(readFileSync(root+'/ui/src/screens/Layout.svelte','utf8')+readFileSync(root+'/ui/src/components/StripEditor.svelte','utf8'))};
 for(const [index,name] of DIFFERENTIAL_SEQUENCES.entries()){
  const project=printSpeedMount(JSON.parse(wasm.default_params())),d=await printDriver(mainRoot,wasm,project,{baseline:true});
  try{
   await runSequence(d,index);const record={name,final:fingerprints(d.output()),dropped:d.drops};
   const saved=d.saved();d.close();
   const reopened=await printDriver(mainRoot,wasm,saved,{baseline:true});
   try{await reopened.make();record.reopened=fingerprints(reopened.output());record.reopenedDropped=reopened.drops;}finally{reopened.close();}
   records[index]=record;writeFileSync(checkpoint,JSON.stringify({...provenance,records},null,2)+'\n');console.log(`${index+1}/12 ${name}: ${record.final.pages.length} pages`);
  }catch(error){d.close();throw error;}
 }
 const output={revision:execFileSync('git',['rev-parse',revision],{encoding:'utf8'}).trim(),engine_sha256:createHash('sha256').update(readFileSync(pkg+'/grainatlas_bg.wasm')).digest('hex'),driver_sha256:digest(readFileSync(root+'/ui/src/screens/Layout.svelte','utf8')+readFileSync(root+'/ui/src/components/StripEditor.svelte','utf8')),records};
 writeFileSync(new URL('../../ui/src/lib/print-main-fingerprints.json',import.meta.url),JSON.stringify(output,null,2)+'\n');
 const r2=await printDriver(mainRoot,wasm,sevenSampleSpotsFixture(printBrowserFixture().project,sevenSamplePrintFixture),{baseline:true});
 try {await runR2(r2);const value=r2.output();writeFileSync(new URL('../../ui/src/lib/print-main-r2.json',import.meta.url),JSON.stringify({revision,fingerprints:fingerprints(value),pdf:driverPdf(r2,true),leader:value.pages[0].match(/data-spot-leader="50000000-0000-4000-8000-000000000001"[^]*?<path d="([^"]+)"/)[1]},null,2)+'\n');}finally{r2.close();}
}
