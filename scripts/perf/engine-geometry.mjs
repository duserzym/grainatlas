import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const [pkg,input,out]=process.argv.slice(2),w=await import(pathToFileURL(pkg+'/grainatlas.js'));
const instance=w.initSync({module:readFileSync(pkg+'/grainatlas_bg.wasm')});
const v=JSON.parse(readFileSync(input+'/input.json')),s=new w.Session('Invented engine timing');s.load_project(JSON.stringify(v.project));
const grains=JSON.stringify(v.project.grainatlas_ui.grains),tone=JSON.stringify(v.project.grainatlas_ui.tone),params=JSON.stringify(v.params);
const records=[];
function measure(name,fn){w.print_work_counts?.();const t=performance.now(),raw=fn(),ms=performance.now()-t;const r=typeof raw==='string'?JSON.parse(raw):raw;records.push({name,ms,bytes:Buffer.byteLength(raw),work:w.print_work_counts?JSON.parse(w.print_work_counts()):null,wasm_heap:instance.memory.buffer.byteLength,rss:process.memoryUsage().rss});return r;}
const delta=process.env.ENGINE_DELTA==='1',lazy=process.env.ENGINE_LAZY==='1';
const result=measure('open',()=>lazy?s.print_sheets_lazy(params,grains,tone,'',0):delta?s.print_sheets_delta(params,grains,tone,''):s.print_sheets_open(params,grains,tone,''));
measure('first labelled page',()=>s.print_task(result.job_id,'screen',0));
const plan=JSON.stringify(result.plan),strip=result.plan.strips[0];
for(const [name,edits] of Object.entries({label:[{op:'label',strip:strip.key,text:'Invented edit'}],move:[{op:'move',strip:strip.key,sheet:strip.sheet,origin_mm:[strip.origin_mm[0]+1,strip.origin_mm[1]]}],hide:[{op:'hide',strip:strip.key}]}))measure(name,()=>lazy?s.print_plan_lazy(plan,JSON.stringify(edits),grains,tone,0):delta?s.print_plan_delta(plan,JSON.stringify(edits),grains,tone):s.print_plan_open(plan,JSON.stringify(edits),grains,tone));
const report={pages:result.pages.length,records,max_rss_kib:process.resourceUsage().maxRSS};mkdirSync(out,{recursive:true});writeFileSync(out+'/geometry.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));s.free();
