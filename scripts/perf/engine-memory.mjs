// App-style progressive PDF path, without an extra full-result JSON round trip.
// Run this process alone. Sources are procedural grayscale, never lab pixels.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const [pkg,input,out]=process.argv.slice(2),w=await import(pathToFileURL(pkg+'/grainatlas.js'));
const instance=w.initSync({module:readFileSync(pkg+'/grainatlas_bg.wasm')});
const v=JSON.parse(readFileSync(input+'/input.json')),s=new w.Session('Invented memory');
const project=JSON.stringify(v.project),grains=JSON.stringify(v.project.grainatlas_ui.grains),tone=JSON.stringify(v.project.grainatlas_ui.tone),params=JSON.stringify(v.params),stages=[];
const measure=(name,fn)=>{const start=performance.now(),value=fn();stages.push({name,ms:performance.now()-start,wasm_heap:instance.memory.buffer.byteLength,rss:process.memoryUsage().rss});return value;};
s.load_project(project);
for(let a=0;a<6;a++){const [width,height]=v.sizes[a];let pixels=new Uint8Array(width*height);for(let i=0;i<pixels.length;i++)pixels[i]=32+(Math.floor(i%width/17)+Math.floor(i/width/13))%180;measure(`load ${a}`,()=>s.load_bundle_area(`a${a}`,width,height,pixels));pixels=null;}
s.load_project(project);
const opening=JSON.parse(measure('opening',()=>(s.print_sheets_delta??s.print_sheets_with_edits).call(s,params,grains,tone,''))),job=opening.job_id,pages=opening.pages.length;
for(let page=0;page<pages;page++)measure(`quality ${page}`,()=>s.print_task(job,'quality',page));
measure('summary',()=>s.print_task(job,'summary',0));
const pdf=measure('pdf',()=>{s.print_task(job,'pdf_begin',0);for(const action of ['pdf_prepare','pdf_page'])for(let page=0;page<pages;page++)s.print_task(job,action,page);return s.print_task(job,'pdf_finish',0);});
const report={pages,stages,wasm_heap_bytes:instance.memory.buffer.byteLength,max_rss_kib:process.resourceUsage().maxRSS,pdf_bytes:pdf.length,pdf_sha256:createHash('sha256').update(pdf).digest('hex')};
mkdirSync(out,{recursive:true});writeFileSync(out+'/memory.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));s.free();
