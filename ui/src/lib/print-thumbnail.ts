import {releasePicture} from './print-picture';
import type {PrintScreen} from './print-screen';

/** Tiny bitmap only: no page labels/font solve and no full page SVG is retained.
 * Referenced band PNGs are inlined while drawing, because an SVG image cannot
 * fetch sibling Blob resources. Main-page density is never downgraded. */
export async function printThumbnail(svg:string, screen:PrintScreen|null, pixels=160):Promise<string> {
  if(screen)await screen.ready(svg,pixels);
  const doc=new DOMParser().parseFromString(svg,'image/svg+xml');
  if(doc.querySelector('parsererror'))throw new Error('Invalid thumbnail SVG');
  const root=doc.documentElement;
  root.querySelectorAll('text,style,foreignObject').forEach(n=>n.remove());
  const viewBox=root.getAttribute('viewBox')?.trim().split(/[ ,]+/).map(Number);
  if(!viewBox || viewBox.length!==4 || !viewBox[2] || !viewBox[3])throw new Error('Invalid thumbnail paper size');
  for(const node of root.querySelectorAll('image')) {
    const key=node.getAttribute('href') ?? node.getAttributeNS('http://www.w3.org/1999/xlink','href') ?? '';
    const held=screen?.retain(key);
    try {
      const url=held?.url ?? key;
      if(!url || /^grainatlas-/.test(url))throw new Error('Thumbnail pictures are not ready');
      if(!url.startsWith('data:')) {
        const response=await fetch(url);
        if(!response.ok)throw new Error(`Thumbnail picture: ${response.status}`);
        const blob=await response.blob();
        const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
        node.setAttribute('href',data);node.setAttributeNS('http://www.w3.org/1999/xlink','href',data);
      }
    } finally {if(held)releasePicture(held);}
  }
  const width=Math.max(1,Math.round(pixels*viewBox[2]/Math.max(viewBox[2],viewBox[3]))),height=Math.max(1,Math.round(pixels*viewBox[3]/Math.max(viewBox[2],viewBox[3])));
  root.setAttribute('width',String(width));root.setAttribute('height',String(height));
  const source=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(root)],{type:'image/svg+xml'}));
  try {
    const image=new Image();image.src=source;await image.decode();
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    const context=canvas.getContext('2d');if(!context)throw new Error('Thumbnail canvas is unavailable');
    context.fillStyle='white';context.fillRect(0,0,width,height);context.drawImage(image,0,0,width,height);
    const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Thumbnail encoding failed')),'image/png'));
    return URL.createObjectURL(blob);
  } finally {URL.revokeObjectURL(source);}
}
