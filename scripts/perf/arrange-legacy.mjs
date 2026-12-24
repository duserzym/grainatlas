// Exact, seeded saved-recipe comparison with the read-only 06adb5d engine.
import './store-loader.mjs';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {printSpeedMount} from '../../ui/src/lib/print-speed-mount.ts';
export const digest=v=>createHash('sha256').update(typeof v==='string'||v instanceof Uint8Array?v:JSON.stringify(v)).digest('hex');
export async function engine(pkg){const w=await import(pathToFileURL(pkg+'/grainatlas.js'));w.initSync({module:readFileSync(pkg+'/grainatlas_bg.wasm')});return w;}
export function cases(compact=false){
 const all=[];
 for(const version of [2,3])for(const planner of [0,2,3])for(const packing of ['lines','packed'])for(const header of ['template','compact','full'])for(const arranged of [false,true])for(const seed of [17,83])for(const kind of ['transform','refused_transform','auto_arrange','refused_auto'])all.push({version,planner,packing,header,arranged,seed,kind});
 // Pairwise representative permanent set; the full command checks the product.
 return compact?Array.from({length:24},(_,i)=>({version:2+i%2,planner:[0,2,3][i%3],packing:i%2?'packed':'lines',header:['template','compact','full'][Math.floor(i/2)%3],arranged:!!(Math.floor(i/3)%2),seed:17+i,kind:['transform','refused_transform','auto_arrange','refused_auto'][Math.floor(i/6)]})):all;
}
export function fixture(w,c){
 const project=printSpeedMount(JSON.parse(w.default_params()));project.areas=project.areas.slice(0,2);
 const ui=project.grainatlas_ui;ui.grains=Object.fromEntries(project.areas.map((a,j)=>{
  a.tiles=[];a.placement=null;a.mosaic={...a.mosaic,w:480,h:260,um_per_px:1};a.pixel_size_nm=1000;
  return [a.id,ui.grains[a.id].slice(0,6).map((g,i)=>{const x=45+(i%3)*140+(c.seed%7),y=55+Math.floor(i/3)*100;return {...g,artifact:undefined,kept:true,polygon_um:[[x-15,y-20],[x+15,y-20],[x+15,y+20],[x-15,y+20]],bbox_um:[x-15,y-20,x+15,y+20],centroid_um:[x,y],area_um2:1200,eq_diameter_um:39,major_um:40,minor_um:30};})];
 }));
 ui.spots=project.areas.flatMap(a=>ui.grains[a.id].slice(0,2).map((g,i)=>({id:`50000000-0000-4000-8000-${String((a.id==='a0'?0:10)+i+1).padStart(12,'0')}`,area_id:a.id,sample:a.sample,name:`Invented ${a.id}-${i}`,grain_id:g.id,grain_number:g.number,n:1,x_um:g.centroid_um[0],y_um:g.centroid_um[1],diameter_um:15})));
 if(c.header!=='template')delete project.print_items;
 return project;
}
export function run(w,c){
 const project=fixture(w,c),ui=project.grainatlas_ui,s=new w.Session('Invented ARR1 compatibility');
 const grains=JSON.stringify(ui.grains),tones=JSON.stringify(ui.tone),params={planner_version:c.planner,packing:c.packing,header:c.header==='template'?'compact':c.header,template:c.header==='template'?'strip':undefined,print_items:project.print_items,paper:'a4',landscape:true,um_per_mm:2,pad_um:5,context_um:1,min_group:0,min_cluster_grains:0,grain_labels:false,spots:'placed',printed:'fixed'};
 try{
  s.load_project(JSON.stringify(project));for(const a of project.areas)s.load_bundle_area(a.id,480,260,new Uint8Array(480*260).fill(127));
  const base=JSON.parse(s.print_sheets_lazy(JSON.stringify(params),grains,tones,'',0)).plan;
  const prefix=c.arranged?[{op:'arrange'}]:[];
  const intermediate=JSON.parse(s.print_plan_lazy(JSON.stringify(base),JSON.stringify({version:c.version,params:base.params,um_per_mm:base.um_per_mm,edits:prefix,base_plan:c.version===3?base:undefined}),grains,tones,0));
  const strip=intermediate.plan.strips[0];
  const edit=c.kind.includes('transform')?{op:'transform',pieces:[{strip:strip.key,sheet:strip.sheet,origin_mm:[...strip.origin_mm],scale:c.kind==='refused_transform'?100:.72+(c.seed%5)/100,rotation_deg:c.seed%2?0:5}]}:{op:'auto_arrange',strips:[c.kind==='refused_auto'?{...strip.key,grains_hash:'invented-missing'}:strip.key]};
  // Serialize/reopen the project, as an already-saved 0.1.25 recipe.
  project.print_sheets={version:c.version,params:base.params,um_per_mm:base.um_per_mm,edits:[...prefix,edit],base_plan:c.version===3?base:undefined};s.load_project(JSON.stringify(project));
  const r=JSON.parse(s.print_plan_lazy(JSON.stringify(base),JSON.stringify(project.print_sheets),grains,tones,0));s.print_task(r.job_id,'accept',0);
  const dropped=r.dropped??[],refused=new Set(dropped.map(d=>d.index));
  const output={plan:digest(r.plan),applied:project.print_sheets.edits.map((_,i)=>i).filter(i=>!refused.has(i)),dropped};
  for(let page=0;page<r.pages.length;page++)s.print_task(r.job_id,'quality',page);
  const full=JSON.parse(new TextDecoder().decode(s.print_task(r.job_id,'full',0)));
  output.pages=full.pages.map(digest);output.registration=digest(full.registration);
  s.print_task(r.job_id,'pdf_begin',0);for(let page=0;page<r.pages.length;page++)s.print_task(r.job_id,'pdf_prepare',page);for(let page=0;page<r.pages.length;page++)s.print_task(r.job_id,'pdf_page',page);
  output.pdf=digest(s.print_task(r.job_id,'pdf_finish',0));return output;
 }finally{s.free();}
}
if(process.argv[1]===new URL(import.meta.url).pathname){
 const [basePkg,currentPkg,out]=process.argv.slice(2),old=await engine(basePkg),now=await engine(currentPkg),records=[];let pages=0,accepted=0,dropped=0;
 for(const [i,c] of cases().entries()){const a=run(old,c),b=run(now,c);assert.deepEqual(b,a,JSON.stringify(c));records.push({case:c,output:a});pages+=a.pages.length;dropped+=a.dropped.length;accepted+=(c.arranged?2:1)-a.dropped.length;if((i+1)%96===0)console.log(`${i+1} recipes compared`);}
 const compact=cases(true).map(c=>({case:c,output:run(old,c)}));
 const summary={reference:'06adb5d',recipes:records.length,pages,accepted,dropped,compact:compact.length,compact_digest:digest(compact)};writeFileSync(out,JSON.stringify(summary,null,2)+'\n');console.log(JSON.stringify(summary));
}
