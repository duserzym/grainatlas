// Geometry-only wasm ledger. Run alone, with no build/test in progress.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const [pkg,input,out]=process.argv.slice(2),w=await import(pathToFileURL(pkg+'/grainatlas.js'));
const instance=w.initSync({module:readFileSync(pkg+'/grainatlas_bg.wasm')});
const v=JSON.parse(readFileSync(input+'/input.json')),s=new w.Session('Invented engine operations');s.load_project(JSON.stringify(v.project));
const grains=JSON.stringify(v.project.grainatlas_ui.grains),tone=JSON.stringify(v.project.grainatlas_ui.tone),params=JSON.stringify(v.params);
const lazy=process.env.ENGINE_LAZY==='1';
const open=(p=params)=>lazy?s.print_sheets_lazy(p,grains,tone,'',0):s.print_sheets_delta(p,grains,tone,'');
const initial=JSON.parse(open()),base=initial.plan,plan=JSON.stringify(base),strip=base.strips[0],band=strip.bands[0],key=strip.key,rect=band.mosaic_rect_um;
const render=edits=>lazy?s.print_plan_lazy(plan,JSON.stringify(edits),grains,tone,0):s.print_plan_delta(plan,JSON.stringify(edits),grains,tone);
// Find an actual clean split before measuring; refusal is never counted as a
// successful operation. The search itself is outside every operation clock.
let splitEdit;
for(const candidate of base.strips.flatMap(s=>s.bands)) {
 const gs=v.project.grainatlas_ui.grains[candidate.key.area].filter(g=>candidate.grains.includes(g.id));
 for(const axis of [0,1]) {
  const sorted=[...gs].sort((a,b)=>a.bbox_um[axis]-b.bbox_um[axis]);let far=-Infinity;
  for(let i=0;i<sorted.length-1;i++) {
   far=Math.max(far,sorted[i].bbox_um[axis+2]);
   if(far>=sorted[i+1].bbox_um[axis])continue;
   const edit={op:'split',band:candidate.key,axis:axis?'y':'x',at_um:(far+sorted[i+1].bbox_um[axis])/2};
   const probe=JSON.parse(render([edit]));
   if(!probe.dropped?.length){splitEdit=edit;break;}
  }
  if(splitEdit)break;
 }
 if(splitEdit)break;
}
const records=[];
function measure(name,fn){w.print_work_counts();const start=performance.now();let raw,error;try{raw=fn();}catch(e){error=String(e);}const ms=performance.now()-start;const value=raw?JSON.parse(raw):null;records.push({name,ms,bytes:raw?Buffer.byteLength(raw):0,work:JSON.parse(w.print_work_counts()),dropped:value?.dropped??[],...(error?{error}:{})});return value;}
const actions={
 move:[{op:'move',strip:key,sheet:strip.sheet,origin_mm:[strip.origin_mm[0]+1,strip.origin_mm[1]]}],
 label:[{op:'label',strip:key,text:'Invented label'}],hide:[{op:'hide',strip:key}],show:[{op:'hide',strip:key},{op:'show',strip:key}],
 lock:[{op:'lock',target:{sheet:strip.sheet},locked:true}],
 add:[{op:'add_sheet',at:base.sheet_bodies.length}],remove:[{op:'add_sheet',at:base.sheet_bodies.length},{op:'remove_sheet',sheet:base.sheet_bodies.length}],
 reorder:[{op:'move_sheet',from:0,to:1}],crop:[{op:'crop',band:band.key,mosaic_rect_um:rect}],
 split:splitEdit?[splitEdit]:[{op:'split',band:band.key,axis:'x',at_um:(rect[0]+rect[2])/2}],
 section_scale:[{op:'scale_section',strips:[key],um_per_mm:base.um_per_mm*1.01}],
 sample_scale:[{op:'scale_sample',sample:strip.sample,um_per_mm:base.um_per_mm*1.01}],
 arrange:[{op:'arrange'}],transform:[{op:'arrange'},{op:'transform',pieces:[{strip:key,sheet:strip.sheet,origin_mm:strip.origin_mm,scale:0.99,rotation_deg:0}]}],
 unplace:[{op:'unplace_grains',area:strip.area,grains:band.grains.slice(0,1)}],
 move_grains:[{op:'move_grains',area:strip.area,grains:band.grains.slice(0,1),to:{sheet:strip.sheet}}],
 auto_arrange:[{op:'auto_arrange',strips:[key]}],rerun:[{op:'rerun'}],
};
for(const [name,edits]of Object.entries(actions)){render(name==='transform'?edits.slice(0,-1):[]);measure(name,()=>render(edits));}
render(actions.label);measure('undo',()=>render([]));measure('redo',()=>render(actions.label));
render([]);const split=JSON.parse(render(actions.split));const children=split.plan.strips.filter(s=>s.area===strip.area).flatMap(s=>s.bands).filter(b=>b.key.grains_hash===(splitEdit?.band??band.key).grains_hash && b.key.split>0);
if(children.length>=2)measure('join',()=>render([...actions.split,{op:'join',band_a:children[0].key,band_b:children[1].key}]));else records.push({name:'join',error:'Invented first band refuses this split; no successful join measurement'});
for(const template of ['header','side','corner','bottom'])measure(`template ${template}`,()=>open(JSON.stringify({...v.params,template,print_items:{version:1,template}})));
measure('paper A4',()=>open(JSON.stringify({...v.params,paper:'a4'})));
mkdirSync(out,{recursive:true});writeFileSync(out+'/operations.json',JSON.stringify({pages:initial.pages.length,records,wasm_heap_bytes:instance.memory.buffer.byteLength,max_rss_kib:process.resourceUsage().maxRSS},null,2));console.log(JSON.stringify(records.map(({name,ms,bytes,error,dropped})=>({name,ms,bytes,error,dropped}))));s.free();
