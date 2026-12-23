// Run against a wasm-bindgen --target web build. All input is procedural.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
const [pkg,input,out]=process.argv.slice(2);
const wasm=await import(pathToFileURL(pkg+'/grainatlas.js'));
const instance=wasm.initSync({module:readFileSync(pkg+'/grainatlas_bg.wasm')});
const v=JSON.parse(readFileSync(input+'/input.json')),s=new wasm.Session('Invented');
const times={},rss={};function time(key,fn){const start=performance.now();const v=fn();times[key]=(times[key]??0)+performance.now()-start;rss[key]=Math.max(rss[key]??0,process.memoryUsage().rss);return v;}
const project=JSON.stringify(v.project),grains=JSON.stringify(v.project.grainatlas_ui.grains),tone=JSON.stringify(v.project.grainatlas_ui.tone);
time('load_project_ms',()=>s.load_project(project));
for(let a=0;a<6;a++)time('image_load_ms',()=>s.load_bundle_area(`a${a}`,...v.sizes[a],readFileSync(`${input}/a${a}.raw`)));
s.load_project(project);
for(let a=0;a<6;a++){s.set_grains(`a${a}`,JSON.stringify(v.project.grainatlas_ui.grains[`a${a}`]));time('image_style_clahe_ms',()=>s.retone(`a${a}`,JSON.stringify(v.project.grainatlas_ui.tone[`a${a}`])));}
const raw=time('preview_ms',()=>(s.print_sheets_open ?? s.print_sheets_with_edits).call(s,JSON.stringify(v.params),grains,tone,''));
const r=time('json_parse_ms',()=>JSON.parse(raw)),n=r.pages.length;
if(r.pages[0].includes('grainatlas-band:')) {
 const bands=[...new Set([...r.pages[0].matchAll(/grainatlas-band:(\d+)/g)].map(m=>Number(m[1])))];
 for(const action of ['preview','sharp'])for(const band of bands)time(action+'_first_page_ms',()=>s.print_task(r.job_id,action,band));
 time('screen_labels_ms',()=>s.print_task(r.job_id,'screen',0));
}

for(let p=0;p<n;p++)time('quality_ms',()=>s.print_task(r.job_id,'quality',p));
mkdirSync(out,{recursive:true});writeFileSync(out+'/full.json',s.print_task(r.job_id,'full',0));
s.print_task(r.job_id,'pdf_begin',0);for(const action of ['pdf_prepare','pdf_page'])for(let p=0;p<n;p++)s.print_task(r.job_id,action,p);
writeFileSync(out+'/full.pdf',s.print_task(r.job_id,'pdf_finish',0));
time('snapshot_ms',()=>structuredClone(v.project.grainatlas_ui.grains));
time('stringify_grains_ms',()=>JSON.stringify(v.project.grainatlas_ui.grains));
const {printFingerprint}=await import('../../ui/src/lib/print-cache.ts');
const fp={identity:[1],controls:v.params,areas:v.project.areas,tone:v.project.grainatlas_ui.tone,grains:v.project.grainatlas_ui.grains,spots:v.project.grainatlas_ui.spots,edits:[]};
for(let i=0;i<100;i++)time('fingerprint_100_ms',()=>printFingerprint(fp));
const {spotDisplay}=await import('../../ui/src/lib/print-labels.ts');
time('spotDisplay_ms',()=>spotDisplay(r.plan,true,v.project.grainatlas_ui.spots,{size_mm:'auto',pins:{}}));
time('page_blobs_ms',()=>r.pages.map(page=>new Blob([page],{type:'image/svg+xml'})));
await new Promise((resolve,reject)=>{const worker=new Worker(`const {parentPort}=require('node:worker_threads');parentPort.once('message',v=>parentPort.postMessage(v));`,{eval:true});worker.once('error',reject);const start=performance.now();worker.once('message',()=>{times.json_worker_roundtrip_ms=performance.now()-start;worker.terminate();resolve();});worker.postMessage(raw);});
const report={...times,pages:n,bytes:raw.length,wasm_threads:1,rss_at_stages:rss,max_rss_kib:process.resourceUsage().maxRSS,wasm_heap_bytes:instance.memory.buffer.byteLength,stages:wasm.print_profile_report ? JSON.parse(wasm.print_profile_report()) : {}};
writeFileSync(out+'/timing.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));s.free();
