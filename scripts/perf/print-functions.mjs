// Offline engine ledger. Input is made only by examples/support/print_mount.rs.
// UI timings are intentionally null: Node is not a browser.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const [pkg,input,output]=process.argv.slice(2),w=await import(pathToFileURL(pkg+'/grainatlas.js'));
w.initSync({module:readFileSync(pkg+'/grainatlas_bg.wasm')});
const inputValue=JSON.parse(readFileSync(input+'/input.json')),s=new w.Session('Invented');
const project=inputValue.project,grains=JSON.stringify(project.grainatlas_ui.grains),tone=JSON.stringify(project.grainatlas_ui.tone),params=JSON.stringify(inputValue.params);
s.load_project(JSON.stringify(project));
for(let a=0;a<6;a++)s.load_bundle_area(`a${a}`,...inputValue.sizes[a],readFileSync(`${input}/a${a}.raw`));
s.load_project(JSON.stringify(project));
for(let a=0;a<6;a++){s.set_grains(`a${a}`,JSON.stringify(project.grainatlas_ui.grains[`a${a}`]));s.retone(`a${a}`,JSON.stringify(project.grainatlas_ui.tone[`a${a}`]));}
const records=[];
const work=()=>w.print_work_counts?JSON.parse(w.print_work_counts()):null;
function measure(name,call){work();const start=performance.now();let raw,error;try{raw=call();}catch(e){error=String(e.message??e);}const engine_ms=performance.now()-start;records.push({name,engine_ms,bytes:typeof raw==='string'?Buffer.byteLength(raw):raw?.length??0,work:work(),ui_thread_ms:null,...(error?{error}:{})});return typeof raw==='string'?JSON.parse(raw):raw;}
const initial=measure('open',()=>(s.print_sheets_open ?? s.print_sheets_with_edits).call(s,params,grains,tone,'')),base=initial.plan,strip=base.strips[0],band=strip.bands[0],key=strip.key;
const plan=JSON.stringify(base),rect=band.mosaic_rect_um;
const actions={
 'band move':[{op:'move',strip:key,sheet:strip.sheet,origin_mm:strip.origin_mm}],
 'band label':[{op:'label',strip:key,text:'Invented label'}],
 'hide':[{op:'hide',strip:key}], 'show':[{op:'hide',strip:key},{op:'show',strip:key}],
 'sheet lock':[{op:'lock',target:{sheet:0},locked:true}],
 'row lock':[{op:'lock',target:{strips:[key]},locked:true}],
 'add page':[{op:'add_sheet',at:base.sheet_bodies.length}],
 'remove empty page':[{op:'add_sheet',at:base.sheet_bodies.length},{op:'remove_sheet',sheet:base.sheet_bodies.length}],
 'reorder page':[{op:'move_sheet',from:0,to:1}],
 'crop':[{op:'crop',band:band.key,mosaic_rect_um:rect}],
 'split':[{op:'split',band:band.key,axis:'x',at_um:(rect[0]+rect[2])/2}],
 'section scale':[{op:'scale_section',strips:[key],um_per_mm:base.um_per_mm}],
 'sample scale':[{op:'scale_sample',sample:strip.sample,um_per_mm:base.um_per_mm}],
 'sample order':[{op:'order_samples',samples:Object.keys(base.sample_scales).reverse()}],
 'arrange':[{op:'arrange'}],
 'transform':[{op:'arrange'},{op:'transform',pieces:[{strip:key,sheet:strip.sheet,origin_mm:strip.origin_mm,scale:1,rotation_deg:0}]}],
 'auto arrange':[{op:'arrange'},{op:'auto_arrange',strips:[key]}],
 'repack':[{op:'repack'}], 'rerun unlocked':[{op:'rerun'}],
 'unplace grains':[{op:'unplace_grains',area:strip.area,grains:band.grains.slice(0,1)}],
 'move grains':[{op:'move_grains',area:strip.area,grains:band.grains.slice(0,1),to:{sheet:strip.sheet}}],
 'reset':[],
};
for(const [name,edits] of Object.entries(actions)) {
 const result=measure(name,()=>(s.print_plan_open ?? s.print_plan_render).call(s,plan,JSON.stringify(edits),grains,tone));records.at(-1).dropped=result?.dropped;
}
const local=(s.print_sheets_open ?? s.print_sheets_with_edits).call(s,params,grains,tone,''),job=JSON.parse(local).job_id;
if(job)measure('labelled page',()=>s.print_task(job,'screen',0));
for(const [name,override] of Object.entries({text:{runs:[{text:'Invented title'}]},font:{style:{font:'plex-serif'}},size:{style:{size_mm:4}},colour:{style:{color:'#135790'}},bold:{style:{bold:true}},align:{style:{align:'right'}},move:{positions:{strip:{x:20,y:10}}},hide:{hidden:true}})) {
 const data={version:1,template:'strip',all:{},sheets:{[base.sheet_keys[0]]:{title:override}},added:[]};
 measure(`item ${name}`,()=>s.print_page_items(s.print_sheets_open?'':plan,JSON.stringify(data),1));
}
if(job)for(const pixel of [640,1600,3200])measure(`screen ${pixel}px`,()=>s.print_task(job,pixel===640?'preview':pixel===1600?'sharp':`sharp:${pixel}`,0));
mkdirSync(output,{recursive:true});writeFileSync(output+'/functions.json',JSON.stringify({records,mount:{areas:6,grains:Object.values(project.grainatlas_ui.grains).flat().length,spots:project.grainatlas_ui.spots.length,pages:initial.pages.length}},null,2));
console.log(JSON.stringify(records.map(({name,engine_ms,bytes,work})=>({name,engine_ms,bytes,work}))));s.free();
