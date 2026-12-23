import {readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {printSpeedMount,printSpeedPixels} from '../src/lib/print-speed-mount.ts';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
/** Generate a real, lossless published bundle before timing starts. No server,
 * browser canvas, real image, or checked-in fixture is needed to generate it. */
export async function printSpeedFixture():Promise<string> {
  if(process.env.PRINT_SPEED_PROJECT)return path.resolve(process.env.PRINT_SPEED_PROJECT);
  const directory=path.join(root,'target/print-speed-bundle-v4');
  try {await readFile(path.join(directory,'complete'));return directory;}catch{}
  // Four independent tests can start together. Only the lock owner writes the
  // invented bundle; other workers wait for its completed publication.
  await mkdir(path.dirname(directory),{recursive:true});
  const lock=directory+'.lock',deadline=Date.now()+120_000;
  for(;;) {
    try {await mkdir(lock);break;}catch(error) {
      if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
      try {await readFile(path.join(directory,'complete'));return directory;}catch{}
      if(Date.now()>deadline)throw new Error('Timed out waiting for the invented speed fixture builder');
      await new Promise(resolve=>setTimeout(resolve,100));
    }
  }
  try {
  try {await readFile(path.join(directory,'complete'));return directory;}catch{}
  const wasm=await import('../src/lib/core/pkg/grainatlas.js');
  wasm.initSync({module:await readFile(path.join(root,'ui/src/lib/core/pkg/grainatlas_bg.wasm'))});
  const project=printSpeedMount(JSON.parse(wasm.default_params())),session=new wasm.Session(project.name);
  try {
    for(const area of project.areas)for(const tile of area.tiles)tile.sha256=createHash('sha256').update(tile.file).digest('hex');
    session.load_project(JSON.stringify(project));
    for(const area of project.areas) {
      const {w,h}=area.mosaic!;
      area.mosaic=JSON.parse(session.load_bundle_area(area.id,w,h,printSpeedPixels(w,h)));
    }
    session.load_project(JSON.stringify(project));
    const zip=Buffer.from(session.atlas_zip(JSON.stringify(project),JSON.stringify({quality:100})));
    // Read central directory: supports deflate and STORE, including data descriptors.
    let end=zip.length-22;while(end>=0 && zip.readUInt32LE(end)!==0x06054b50)end--;
    if(end<0)throw new Error('Invented bundle zip is incomplete');
    let at=zip.readUInt32LE(end+16);
    for(let n=0;n<zip.readUInt16LE(end+10);n++) {
      if(zip.readUInt32LE(at)!==0x02014b50)throw new Error('Invalid invented zip directory');
      const method=zip.readUInt16LE(at+10),size=zip.readUInt32LE(at+20),nameLength=zip.readUInt16LE(at+28);
      const name=zip.toString('utf8',at+46,at+46+nameLength),offset=zip.readUInt32LE(at+42);
      at+=46+nameLength+zip.readUInt16LE(at+30)+zip.readUInt16LE(at+32);
      const relative=name.replace(/^[^/]+\.atlas\//,'');
      if(relative.endsWith('/'))continue;
      const destination=path.resolve(directory,relative);
      if(!destination.startsWith(directory+path.sep))throw new Error('Unexpected invented zip path');
      const begin=offset+30+zip.readUInt16LE(offset+26)+zip.readUInt16LE(offset+28),packed=zip.subarray(begin,begin+size);
      if(method!==0 && method!==8)throw new Error(`Unsupported invented zip method ${method}`);
      await mkdir(path.dirname(destination),{recursive:true});await writeFile(destination,method===8?inflateRawSync(packed):packed);
    }
    await writeFile(path.join(directory,'complete'),'Invented only\n');return directory;
  } finally {session.free();}
  } finally {await rm(lock,{recursive:true});}
}
