// Each peak-memory/export run is a separate process. Input/pixels are invented.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const [pkg,input,out]=process.argv.slice(2),w=await import(pathToFileURL(pkg+'/grainatlas.js'));
const instance=w.initSync({module:readFileSync(pkg+'/grainatlas_bg.wasm')});
const v=JSON.parse(readFileSync(input+'/input.json')),s=new w.Session('Invented export');
const project=JSON.stringify(v.project),grains=JSON.stringify(v.project.grainatlas_ui.grains),tone=JSON.stringify(v.project.grainatlas_ui.tone),params=JSON.stringify(v.params);
s.load_project(project);const stages=[];
function timed(name,fn){const start=performance.now(),raw=fn();stages.push({name,ms:performance.now()-start,wasm_heap:instance.memory.buffer.byteLength,rss:process.memoryUsage().rss});return raw;}
for(let a=0;a<6;a++){const [width,height]=v.sizes[a];let pixels=new Uint8Array(width*height);for(let i=0;i<pixels.length;i++)pixels[i]=32+(Math.floor(i%width/17)+Math.floor(i/width/13))%180;timed(`load ${a}`,()=>s.load_bundle_area(`a${a}`,width,height,pixels));pixels=null;}
s.load_project(project);
let raw,job;
if(process.env.ENGINE_COMPLETE==='1'||(!s.print_sheets_delta && process.env.ENGINE_PROGRESSIVE!=='1'))raw=timed('complete export',()=>s.print_sheets(params,grains,tone));
else {
 const opening=JSON.parse(timed('opening',()=>(s.print_sheets_delta??s.print_sheets_with_edits).call(s,params,grains,tone,'')));
 job=opening.job_id;
 for(let page=0;page<opening.pages.length;page++)timed(`quality ${page}`,()=>s.print_task(opening.job_id,'quality',page));
 raw=new TextDecoder().decode(timed('complete transport',()=>s.print_task(opening.job_id,'full',0)));
}
mkdirSync(out,{recursive:true});writeFileSync(out+'/full.json',raw);
const result=JSON.parse(raw);raw=null;
const pdf=timed('pdf',()=>{
 if(process.env.ENGINE_TASK_PDF!=='1')return w.pdf_from_svgs(JSON.stringify(result.pages));
 if(!job)throw new Error('Task PDF requires a progressive job');
 s.print_task(job,'pdf_begin',0);
 for(const action of ['pdf_prepare','pdf_page'])for(let page=0;page<result.pages.length;page++)s.print_task(job,action,page);
 return s.print_task(job,'pdf_finish',0);
});writeFileSync(out+'/full.pdf',pdf);
const report={pages:result.pages.length,stages,wasm_heap_bytes:instance.memory.buffer.byteLength,max_rss_kib:process.resourceUsage().maxRSS,pdf_bytes:pdf.length};
writeFileSync(out+'/export.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));s.free();
