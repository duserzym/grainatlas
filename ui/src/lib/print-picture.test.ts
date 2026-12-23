import {it,expect,vi} from 'vitest';
import {decodePrintPicture,pictureResidentBytes,releasePicture,PRINT_PICTURE_BUDGET} from './print-picture';
import {LatestPrintValue} from './print-latest';
const png=()=>Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF1cAAAAASUVORK5CYII='),c=>c.charCodeAt(0));
it('publishes only after decode, retains old URLs while held, and balances memory on failures',async()=>{
  let done!:()=>void;const decode=vi.fn(()=>new Promise<void>(resolve=>done=resolve));
  vi.stubGlobal('Image',class {src='';decode=decode;});
  try {
    const before=pictureResidentBytes(),pending=decodePrintPicture(png()),published=vi.fn();void pending.then(published);
    expect(decode).toHaveBeenCalledOnce();expect(published).not.toHaveBeenCalled();done();
    const image=await pending;expect(pictureResidentBytes()).toBe(before+image.bytes+4);
    const revoke=vi.spyOn(URL,'revokeObjectURL');image.refs++;releasePicture(image);expect(revoke).not.toHaveBeenCalled();releasePicture(image);expect(revoke).toHaveBeenCalledWith(image.url);
    expect(pictureResidentBytes()).toBe(before);revoke.mockRestore();
    decode.mockRejectedValueOnce(new Error('Cannot decode'));
    await expect(decodePrintPicture(png())).rejects.toThrow('Cannot decode');expect(pictureResidentBytes()).toBe(before);
  }finally{vi.unstubAllGlobals();}
});
it('refuses oversized images before allocating a URL or decoder and keeps the cap across previews',async()=>{
  const image=png(),view=new DataView(image.buffer);view.setUint32(16,10000);view.setUint32(20,10000);
  const url=vi.spyOn(URL,'createObjectURL'),before=pictureResidentBytes();
  await expect(decodePrintPicture(image)).rejects.toThrow('memory limit');expect(url).not.toHaveBeenCalled();expect(pictureResidentBytes()).toBe(before);expect(before).toBeLessThanOrEqual(PRINT_PICTURE_BUDGET);url.mockRestore();
});
it('a burst sends only the running and latest value, with no stale successor queue',async()=>{
  const calls:number[]=[];let finish!:()=>void;
  const latest=new LatestPrintValue<number>(async n=>{calls.push(n);if(n===1)await new Promise<void>(resolve=>finish=resolve);});
  const first=latest.set(1);await Promise.resolve();const pending=Array.from({length:200},(_,i)=>latest.set(i+2));
  expect(calls).toEqual([1]);finish();await Promise.all([first,...pending]);expect(calls).toEqual([1,201]);
});
it('reserves pending before any microtask and retains it through coalescing, errors and the final result',async()=>{
  const events:boolean[]=[],calls:number[]=[];let release!:()=>void;
  const latest=new LatestPrintValue<number>(async n=>{calls.push(n);if(n===1){await new Promise<void>(r=>release=r);throw Error('Invented failure');}},value=>events.push(value));
  const first=latest.set(1);const failed=expect(first).rejects.toThrow('Invented failure');
  expect(events).toEqual([true]);expect(calls).toEqual([]);await Promise.resolve();
  const second=latest.set(2),last=latest.set(3);release();await Promise.all([failed,second,last]);
  expect(calls).toEqual([1,3]);expect(events).toEqual([true,false]);
  await latest.set(4);expect(events).toEqual([true,false,true,false]);
});
