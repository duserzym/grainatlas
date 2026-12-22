import { deflateSync } from 'node:zlib';
function crc32(bytes) {
  let crc=0xffffffff;
  for(const byte of bytes) {crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^(crc&1?0xedb88320:0);}
  return (crc^0xffffffff)>>>0;
}
function png(ox,oy) {
  const w=256,h=192,rows=Buffer.alloc((w+1)*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
    const gx=x+ox,gy=y+oy;
    const distances=[[80,80],[240,172],[360,240],[160,260]].map(([cx,cy])=>Math.hypot(gx-cx,gy-cy));
    const r=Math.min(...distances),grain=distances.indexOf(r);
    let v=r<27?65+grain*28+(16+grain*9)*Math.sin(r/7)+((gx*7+gy*11)%5):2+((gx*13+gy*3)%3);
    if(r<27 && ox===0 && gx>=224)v*=1.15;
    if(r<27 && oy===0 && gy>=160)v*=1.3;
    rows[y*(w+1)+x+1]=Math.round(Math.min(245,v));
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;
  const chunk=(name,data)=>{
    const payload=Buffer.concat([Buffer.from(name),data]),length=Buffer.alloc(4),crc=Buffer.alloc(4);
    length.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(payload));return Buffer.concat([length,payload,crc]);
  };
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}

// Shared with the Node/wasm regression: no binary fixture files are stored.
export function areaTuningFiles({pixelSizeNm=2000}={}) {
  const files=[], csv=['file,x_um,y_um,pixel_size_nm'];
  for(const y of [0,160,96])for(const x of [0,224,96]) {
    const name=`tile-${x}-${y}.png`;files.push([`a/${name}`,png(x,y)]);
    csv.push(`${name},${x*pixelSizeNm/1000},${y*pixelSizeNm/1000},${pixelSizeNm}`);
  }
  files.push(['a/positions.csv',Buffer.from(csv.join('\n')+'\n')]);return files;
}
export const areaTuningSegment={threshold:0.08,flag_blocks:false,flag_slivers:false,flag_bubbles:false,flag_specks:false};
