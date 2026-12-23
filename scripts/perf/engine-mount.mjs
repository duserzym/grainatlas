// Invented geometry calibrated by counts/quantiles only. No lab data is read.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const output=process.argv[2]??'target/engine/mount';
const seed=JSON.parse(readFileSync('target/print-edit-bundle/project.json'));
const sizes=[[7368,1119],[10426,1936],[13484,2029],[7404,1881],[10452,1958],[4322,1789]],counts=[519,291,346,311,511,205];
const units=[1.654,1.240,1.240,1.654,1.240,1.654]; // Unspecified scales use 1.240.
const ranks=[0,.1,.5,.9,.99,1],vq=[4,6,11,48,243,531],wq=[12,27,62,141,347,542],hq=[12,27,60,132,314,619];
function quantile(q,values){let j=0;while(j<ranks.length-2&&q>ranks[j+1])j++;return values[j]+(values[j+1]-values[j])*(q-ranks[j])/(ranks[j+1]-ranks[j]);}
function id(prefix,n){return `${prefix}0000000-0000-4000-8000-${String(n+1).padStart(12,'0')}`;}
const p=structuredClone(seed),area=seed.areas[0];p.name=p.package.name='Invented engine mount';delete p.upbdb;
p.areas=[];p.grainatlas_ui={grains:{},spots:[],tone:{},labels:[]};p.print_items={version:1,template:'strip'};
const rows=Number(process.env.ENGINE_ROWS??6),span=Number(process.env.ENGINE_SPAN??650);
let serial=0,artifacts=0,spotted=0,stageY=0;
// Ninety-five invented overlapping tile rectangles, with subpixel drift.
function placement(rec,w,h,u,a){
 const count=[12,18,24,12,18,11][a],cols=Math.ceil(count/2),tw=Math.ceil(w/(cols-.35)),th=Math.ceil(h/1.8);
 const tiles=Array.from({length:count},(_,i)=>{const x=(i%cols)*(w-tw)/(cols-1)+(i%3)*.17,y=Math.floor(i/cols)*(h-th)+(i%4)*.13;return {index:i,failed:false,prior:[x,y],pos:[x,y],x:Math.round(x),y:Math.round(y),w:tw,h:th,drift:[0,0]};});
 rec.placement={tiles,pairs:[],width:w,height:h,rms_residual:0,max_residual:0};
 rec.tiles=tiles.map(t=>({file:`invented-${a}-${t.index}`,sha256:'',pos_um:t.pos.map(v=>v*u),stage_nm:[(t.pos[0]+tw/2)*u*1000,(stageY+(t.pos[1]+th/2)*u)*1000],pixel_size_nm:u*1000,w:tw,h:th}));stageY+=h*u-150;
}
for(let a=0;a<6;a++){
 const [w,h]=sizes[a],u=units[a],rec=structuredClone(area),name=`Sample ${a+1}`;
 Object.assign(rec,{id:`a${a}`,uuid:id('3',a),name,sample:name,pixel_size_nm:u*1000,placement:null,stage_sign:[1,1]});
 Object.assign(rec.mosaic,{w,h,um_per_px:u,sha256:'invented',levels:[]});rec.params.tone.clahe=false;rec.params.tone.grain_norm.enabled=false;
 placement(rec,w,h,u,a);p.areas.push(rec);p.grainatlas_ui.tone[rec.id]=rec.params.tone;const gs=[];const cols=Math.ceil(counts[a]/rows);
 for(let n=0;n<counts[a];n++,serial++){
  const q=((serial*997)%2183)/2182,v=Math.round(quantile(((serial*619)%2183)/2182,vq)),gw=quantile(q,wq),gh=quantile(((serial*877)%2183)/2182,hq);
  const x=gw/2+10+(n%cols)*(w*u-562)/(cols-1),baseY=gh/2+10+Math.floor(n/cols)*(h*u-639)/(rows-1),y=baseY+Math.max(-(baseY-gh/2),Math.min(h*u-baseY-gh/2,((n*17)%11-5)*7));
  const g={...seed.grainatlas_ui.grains.a[0],id:id('4',serial),number:n+1,label:`G${n+1}`,sample:name,bbox_um:[x-gw/2,y-gh/2,x+gw/2,y+gh/2],centroid_um:[x,y],area_um2:Math.PI*gw*gh/4,eq_diameter_um:Math.sqrt(gw*gh),major_um:Math.max(gw,gh),minor_um:Math.min(gw,gh),polygon_um:Array.from({length:v},(_,j)=>{const t=2*Math.PI*j/v;return[x+gw/2*Math.cos(t),y+gh/2*Math.sin(t)];})};
  if(((serial*997)%2183)<357){g.artifact='block';artifacts++;}
  gs.push(g);
 }
 p.grainatlas_ui.grains[rec.id]=gs;
}
const kept=p.areas.flatMap(a=>p.grainatlas_ui.grains[a.id].filter(g=>!g.artifact).map(g=>({g,a})));
for(let n=0;n<266;n++){
 const {g,a}=kept[Math.floor(n*kept.length/266)];spotted++;
 for(let j=0;j<(n<75?2:1);j++)p.grainatlas_ui.spots.push({id:id('5',p.grainatlas_ui.spots.length),area_id:a.id,name:`SP${String(n+1).padStart(6,'0')}${j+1}`,sample:a.sample,grain_id:g.id,grain_number:g.number,n:j+1,x_um:g.centroid_um[0]+j*2,y_um:g.centroid_um[1],diameter_um:15});
}
const params={header:'compact',writing_gap_mm:9,largest_grain_mm:60,repeat_context:false,spot_names:'full',paper:'tabloid',packing:'lines',organize:'mount',margin_mm:8,pad_um:22,gap_break_um:420,context_um:0,min_group:3,min_cluster_grains:5,overlap_um:0,min_grain_um:35,max_grain_um:0,spot_sizes_um:[15,20,25,30,35,50],planner_version:3,template:'strip',landscape:true,orientation:'landscape',grain_labels:false,spots:'placed',printed:'fixed',print_items:p.print_items};
mkdirSync(output,{recursive:true});writeFileSync(output+'/input.json',JSON.stringify({project:p,params,sizes}));
console.log(JSON.stringify({areas:6,grains:serial,artifacts,spots:p.grainatlas_ui.spots.length,spotted,vertices:vq,widths:wq,heights:hq,sizes,units}));
