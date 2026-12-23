/** Decode before publishing a URL. PNG dimensions also bound decoded memory. */
export interface PrintPicture { url: string; bytes: number; pixels: number; width: number; height: number; refs: number; decoded?: HTMLImageElement }
export const PRINT_PICTURE_BUDGET=96*1024*1024;
let resident=0;
export const pictureResidentBytes=()=>resident;
export async function decodePrintPicture(bytes: Uint8Array): Promise<PrintPicture> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 24 || view.getUint32(0) !== 0x89504e47) throw new Error('Invalid print image');
  const width=view.getUint32(16), height=view.getUint32(20);
  if (!width || !height) throw new Error('Empty print image');
  const cost=bytes.length+width*height*4;
  if(resident+cost>PRINT_PICTURE_BUDGET) throw new Error('Print picture memory limit reached. Zoom out or close another print preview.');
  resident+=cost;
  let url='';
  try {url=URL.createObjectURL(new Blob([bytes.slice().buffer],{type:'image/png'}));
    let decoded:HTMLImageElement|undefined;
    if (typeof Image !== 'undefined') { decoded=new Image(); decoded.src=url; await decoded.decode(); }
    return {url,bytes:bytes.length,pixels:width*height*4,width,height,refs:1,decoded};
  } catch(error) {resident-=cost;if(url)URL.revokeObjectURL(url);throw error;}
}
export function releasePicture(picture: PrintPicture) { if (--picture.refs===0) {resident-=picture.bytes+picture.pixels;URL.revokeObjectURL(picture.url);} }
