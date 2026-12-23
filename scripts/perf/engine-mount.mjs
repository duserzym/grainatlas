// Invented geometry calibrated by counts/quantiles only. No lab data is read.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const output=process.argv[2]??'target/engine/mount';
const seed=JSON.parse(readFileSync('target/print-edit-bundle/project.json'));
const sizes=[[7368,1119],[10426,1936],[13484,2029],[7404,1881],[10452,1958],[4322,1789]],counts=[519,291,346,311,511,205];
const units=[1.654,1.240,1.240,1.240,1.240,1.654]; // Unspecified scales use 1.240.
const ranks=[0,.1,.5,.9,.99,1],vq=[4,6,11,48,243,531],wq=[12,27,62,141,347,542],hq=[12,27,60,132,314,619];
function quantile(q,values){let j=0;while(j<ranks.length-2&&q>ranks[j+1])j++;return values[j]+(values[j+1]-values[j])*(q-ranks[j])/(ranks[j+1]-ranks[j]);}
function id(prefix,n){return `${prefix}0000000-0000-4000-8000-${String(n+1).padStart(12,'0')}`;}
const p=structuredClone(seed),area=seed.areas[0];p.name=p.package.name='Invented engine mount';delete p.upbdb;
p.areas=[];p.grainatlas_ui={grains:{},spots:[],tone:{},labels:[]};p.print_items={version:1,template:'strip'};
const rows=Number(process.env.ENGINE_ROWS??5),span=Number(process.env.ENGINE_SPAN??650);
let serial=0,artifacts=0,spotted=0;
for(let a=0;a<6;a++){
 const [w,h]=sizes[a],u=units[a],rec=structuredClone(area),name=`Sample ${a+1}`;
 Object.assign(rec,{id:`a${a}`,uuid:id('3',a),name,sample:name,pixel_size_nm:u*1000,placement:null});
 Object.assign(rec.mosaic,{w,h,um_per_px:u,sha256:'invented',levels:[]});rec.params.tone.clahe=false;rec.params.tone.grain_norm.enabled=false;
 p.areas.push(rec);p.grainatlas_ui.tone[rec.id]=rec.params.tone;const gs=[];const cols=Math.ceil(counts[a]/rows);
 for(let n=0;n<counts[a];n++,serial++){
  const q=((serial*997)%2183)/2182,v=Math.round(quantile(q,vq)),gw=quantile(q,wq),gh=quantile(((serial*991)%2183)/2182,hq);
  const x=gw/2+20+(n%cols)*(w*u-600)/cols,y=Math.min(h*u-gh/2-1,gh/2+20+Math.floor(n/cols)*(h*u-span)/(rows-1));
  const g={...seed.grainatlas_ui.grains.a[0],id:id('4',serial),number:n+1,label:`G${n+1}`,sample:name,bbox_um:[x-gw/2,y-gh/2,x+gw/2,y+gh/2],centroid_um:[x,y],area_um2:Math.PI*gw*gh/4,eq_diameter_um:Math.sqrt(gw*gh),major_um:Math.max(gw,gh),minor_um:Math.min(gw,gh),polygon_um:Array.from({length:v},(_,j)=>{const t=2*Math.PI*j/v;return[x+gw/2*Math.cos(t),y+gh/2*Math.sin(t)];})};
  if(Math.floor((serial+1)*357/2183)>Math.floor(serial*357/2183)){g.artifact='block';artifacts++;}
  else if(spotted<266 && n%5<2){
   const count=spotted<75?2:1;spotted++;
   for(let j=0;j<count;j++)p.grainatlas_ui.spots.push({id:id('5',p.grainatlas_ui.spots.length),area_id:rec.id,name:`S${a+1}_${String(n+1).padStart(4,'0')}_${j+1}`,sample:name,grain_id:g.id,grain_number:n+1,n:j+1,x_um:x+j*2,y_um:y,diameter_um:25});
  }
  gs.push(g);
 }
 p.grainatlas_ui.grains[rec.id]=gs;
}
const params={planner_version:3,template:'strip',landscape:true,orientation:'landscape',grain_labels:false,spots:'placed',printed:'fixed',print_items:p.print_items};
mkdirSync(output,{recursive:true});writeFileSync(output+'/input.json',JSON.stringify({project:p,params,sizes}));
console.log(JSON.stringify({areas:6,grains:serial,artifacts,spots:p.grainatlas_ui.spots.length,spotted,vertices:vq,widths:wq,heights:hq,sizes,units}));
