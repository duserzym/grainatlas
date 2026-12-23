/** Decode before publishing a URL. PNG dimensions also bound decoded memory. */
export interface PrintPicture { url: string; bytes: number; pixels: number; width: number; height: number; refs: number; decoded?: HTMLImageElement }
export const PRINT_PICTURE_BUDGET=96*1024*1024;
let resident=0;
export class PrintPictureCapacity extends Error {
  readonly cost:number;
  constructor(cost:number) {super('Print picture memory limit reached');this.cost=cost;}
}
export interface PictureCandidate { speculative:boolean; age:number; evict:()=>void }
const caches=new Set<()=>PictureCandidate[]>();
let clock=0;
export const pictureAge=()=>++clock;
export function registerPictureCache(cache:()=>PictureCandidate[]) {caches.add(cache);return ()=>caches.delete(cache);}
/** Reclaim disposable references globally, including previews retained by tabs. */
export function reclaimPrintPictures(reserve:number) {
  const candidates=[...caches].flatMap(cache=>cache()).sort((a,b)=>Number(b.speculative)-Number(a.speculative)||a.age-b.age);
  for(const entry of candidates) {if(resident+reserve<=PRINT_PICTURE_BUDGET)break;entry.evict();}
}
export function printPictureCost(bytes:Uint8Array) {
  if(bytes.length<24)return 0;
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  return bytes.length+v.getUint32(16)*v.getUint32(20)*4;
}
export const pictureResidentBytes=()=>resident;
export async function decodePrintPicture(bytes: Uint8Array): Promise<PrintPicture> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 24 || view.getUint32(0) !== 0x89504e47) throw new Error('Invalid print image');
  const width=view.getUint32(16), height=view.getUint32(20);
  if (!width || !height) throw new Error('Empty print image');
  const cost=bytes.length+width*height*4;
  if(resident+cost>PRINT_PICTURE_BUDGET) throw new PrintPictureCapacity(cost);
  resident+=cost;
  let url='';
  try {url=URL.createObjectURL(new Blob([bytes.slice().buffer],{type:'image/png'}));
    let decoded:HTMLImageElement|undefined;
    if (typeof Image !== 'undefined') { decoded=new Image(); decoded.src=url; await decoded.decode(); }
    return {url,bytes:bytes.length,pixels:width*height*4,width,height,refs:1,decoded};
  } catch(error) {resident-=cost;if(url)URL.revokeObjectURL(url);throw error;}
}
export function releasePicture(picture: PrintPicture) { if (--picture.refs===0) {resident-=picture.bytes+picture.pixels;URL.revokeObjectURL(picture.url);} }
