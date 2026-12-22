// Two procedural CL fields: a grain crosses a multiplicative exposure band at y=80.
import {deflateSync} from 'node:zlib';
function png(oy) {
  const w=160,h=160,rows=Buffer.alloc((w+1)*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
    const gy=y+oy,r=Math.hypot(x-80,gy-92);
    let v=r<32?100+18*Math.sin(r/10)+((x*7+gy*3)%3):2;
    if(r<32&&oy===0&&gy>=80)v*=1.3;
    rows[y*(w+1)+x+1]=Math.round(v);
  }
  const crc=bytes=>{let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^(c&1?0xedb88320:0);}return(c^0xffffffff)>>>0;};
  const chunk=(name,data)=>{const b=Buffer.concat([Buffer.from(name),data]),n=Buffer.alloc(4),c=Buffer.alloc(4);n.writeUInt32BE(data.length);c.writeUInt32BE(crc(b));return Buffer.concat([n,b,c]);};
  const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
export function lightingFiles(area='a') {
  return [[`${area}/tile-0.png`,png(0)],[`${area}/tile-1.png`,png(80)],[`${area}/positions.csv`,Buffer.from('file,x_um,y_um,pixel_size_nm\ntile-0.png,0,0,1000\ntile-1.png,0,80,1000\n')]];
}
export function oldLightingProject(Session,default_params,areas=['a']) {
  const s=new Session('lighting-update-synthetic');
  for(const id of areas)for(const[name,bytes]of lightingFiles(id))s.add_file(name,bytes);
  const info=JSON.parse(s.open_package()).info,p=JSON.parse(default_params());
  p.photometric.grain_guard=false;p.photometric.epoxy_level=false;p.blend.grain_ownership=false;
  p.photometric.model='none';p.stitch.min_psr=1e9;
  p.tone.low_pct=0;p.tone.high_pct=100;p.tone.exposure=.25;
  for(const a of info.areas)s.stitch(a.id,JSON.stringify(p),()=>{},()=>false);
  const project=JSON.parse(s.project_json());
  const grains={},spots=[];
  for(const [i,a]of project.areas.entries()) {
    a.name=`Synthetic image ${i+1}`;a.mosaic.origin_um=[3.5,-2];
    a.sample='Synthetic material';
    grains[a.id]=[{id:`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,number:1,name:'Synthetic grain',
      polygon_um:[[48,60],[112,60],[112,124],[48,124]],bbox_um:[48,60,112,124],centroid_um:[80,92],
      area_um2:3217,eq_diameter_um:64,major_um:64,minor_um:64,orientation_deg:0,mean_intensity:.4,scale_bar_um:20}];
    spots.push({id:`00000000-0000-4000-8000-${String(i+101).padStart(12,'0')}`,area_id:a.id,grain_id:grains[a.id][0].id,grain_number:1,
      x_um:80,y_um:92,x2_um:null,y2_um:null,diameter_um:20,kind:'spot',n:1,name:'Synthetic spot',sample:'Synthetic material',
      comment:'',created:'',created_by:''});
  }
  project.upbdb.mount_id='00000000-0000-4000-8000-000000000099';
  project.grainatlas_ui={grains,spots,labels:[],tone:Object.fromEntries(project.areas.map(a=>[a.id,a.params.tone]))};
  s.load_project(JSON.stringify(project));
  for(const a of project.areas) {s.set_grains(a.id,JSON.stringify(grains[a.id]));s.recompute(a.id,JSON.stringify(a.params),()=>{},()=>false);}
  return {s,project:JSON.parse(s.project_json()),info,grains,spots};
}
export function seamStep(bytes) {
  const v=new DataView(bytes.buffer,bytes.byteOffset,8),w=v.getUint32(0,true),g=bytes.subarray(8);
  const median=y=>{const row=Array.from(g.subarray(y*w+62,y*w+99)).sort((a,b)=>a-b);return row[row.length>>1];};
  return Math.abs(median(80)-median(79));
}
