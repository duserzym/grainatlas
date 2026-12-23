import type {AreaParams, Grain, Project, Spot} from './core/types';
import {neutralTone} from './bundle-tone.ts';
/** Counts and marginal quantiles supplied by the owner; every coordinate and
 * intensity is procedural. It is not a reconstruction of a laboratory mount. */
export const PRINT_SPEED_SHAPE={
  sizes:[[7368,1119],[10426,1936],[13484,2029],[7404,1881],[10452,1958],[4322,1789]],
  scales:[1.654,1.240,1.240,1.654,1.240,1.654],counts:[519,291,346,311,511,205],
  quantiles:[0,.1,.5,.9,.99,1],vertices:[4,6,11,48,243,531],widths:[12,27,62,141,347,542],heights:[12,27,60,132,314,619],
};
const id=(family:number,n:number)=>`${family}0000000-0000-4000-8000-${String(n+1).padStart(12,'0')}`;
export function speedQuantile(values:number[],p:number):number {
  const q=PRINT_SPEED_SHAPE.quantiles;
  let i=0;while(i<q.length-2 && p>q[i+1])i++;
  return values[i]+(values[i+1]-values[i])*(p-q[i])/(q[i+1]-q[i]);
}
export function printSpeedMount(defaults:AreaParams):Project {
  const shape=PRINT_SPEED_SHAPE,grains:Record<string,Grain[]>={},spots:Spot[]=[];
  let global=0,artifacts=0,stageY=0;
  const areas=shape.sizes.map(([w,h],a)=>{
    const count=shape.counts[a],u=shape.scales[a],sample=`S${a+1}`,area=`a${a}`;
    const cols=Math.ceil(count/6);
    grains[area]=Array.from({length:count},(_,n)=>{
      const rank=global++,p=((rank*997)%2183)/2182;
      const width=speedQuantile(shape.widths,p),height=speedQuantile(shape.heights,((rank*877)%2183)/2182);
      const vertices=Math.round(speedQuantile(shape.vertices,((rank*619)%2183)/2182));
      const x=width/2+10+(n%cols)*(w*u-562)/(cols-1),baseY=height/2+10+Math.floor(n/cols)*(h*u-639)/5;
      // Small deterministic row irregularity avoids an artificially easy grid.
      const y=baseY+Math.max(-(baseY-height/2),Math.min(h*u-baseY-height/2,((n*17)%11-5)*7));
      const artifact=((rank*997)%2183)<357; if(artifact)artifacts++;
      return {id:id(4,rank),number:n+1,sample,centroid_um:[x,y],bbox_um:[x-width/2,y-height/2,x+width/2,y+height/2],
        polygon_um:Array.from({length:vertices},(_,v)=>{const t=v/vertices*2*Math.PI;return [x+width/2*Math.cos(t),y+height/2*Math.sin(t)];}),
        area_um2:Math.PI*width*height/4,eq_diameter_um:Math.sqrt(width*height),major_um:Math.max(width,height),minor_um:Math.min(width,height),
        orientation_deg:0,mean_intensity:.6,manual:true,scale_bar_um:20,...(artifact?{artifact:'manual' as const,kept:false}:{})};
    });
    const tileCount=[12,18,24,12,18,11][a],tileCols=Math.ceil(tileCount/2),tw=Math.ceil(w/(tileCols-.35)),th=Math.ceil(h/1.8);
    const tiles=Array.from({length:tileCount},(_,i)=>{
      const x=(i%tileCols)*(w-tw)/(tileCols-1)+(i%3)*.17,y=Math.floor(i/tileCols)*(h-th)+(i%4)*.13;
      return {index:i,failed:false,prior:[x,y],pos:[x,y],x:Math.round(x),y:Math.round(y),w:tw,h:th,drift:[0,0]};
    });
    const refs=tiles.map(t=>({file:`invented-${a}-${t.index}`,sha256:'',pos_um:t.pos.map(v=>v*u),stage_nm:[(t.pos[0]+tw/2)*u*1000,(stageY+(t.pos[1]+th/2)*u)*1000],pixel_size_nm:u*1000,w:tw,h:th}));
    stageY+=h*u-150;
    return {id:area,uuid:id(3,a),name:sample,sample,pixel_size_nm:u*1000,stage_sign:[1,1],tiles:refs,placement:{tiles,pairs:[],width:w,height:h,rms_residual:0,max_residual:0},photometric:null,area_meta:{},params:{...structuredClone(defaults),tone:neutralTone()},
      mosaic:{w,h,um_per_px:u,origin_um:[0,0],tile_size:512,format:'webp',levels:[],sha256:''}};
  });
  const kept=areas.flatMap(a=>grains[a.id].filter(g=>!g.artifact).map(g=>({g,a})));
  // Spread the 266 linked grains across all six areas. Add a second spot to 75.
  for(let n=0;n<266;n++) {
    const {g,a}=kept[Math.floor(n*kept.length/266)];
    for(let k=0;k<(n<75?2:1);k++)spots.push({id:id(5,spots.length),area_id:a.id,sample:a.sample,name:`${a.sample}-${String(spots.length+1).padStart(6,'0')}`,
      grain_id:g.id,grain_number:g.number,n:k+1,x_um:g.centroid_um[0]+k*2,y_um:g.centroid_um[1],diameter_um:15,
      x2_um:null,y2_um:null,kind:'spot',comment:'',created:'2026-01-01T00:00:00Z',created_by:''});
  }
  if(artifacts!==357)throw new Error(`Invalid invented artifact count: ${artifacts}`);
  return {schema_version:1,uuid:id(1,0),name:'Invented print speed',created:'2026-01-01T00:00:00Z',package:{path:'',reader:'synthetic',name:'Invented print speed',kind:'package',meta:{}},
    upbdb:{mount_id:id(2,0),published:[]},areas,print_items:{version:1,template:'strip',all:{},sheets:{},added:[]},grainatlas_ui:{grains,spots,labels:[],tone:Object.fromEntries(areas.map(a=>[a.id,neutralTone()]))}} as unknown as Project;
}
export function printSpeedPixels(w:number,h:number):Uint8Array {
  return Uint8Array.from({length:w*h},(_,i)=>32+((Math.floor(i%w/17)+Math.floor(Math.floor(i/w)/13))%180));
}
