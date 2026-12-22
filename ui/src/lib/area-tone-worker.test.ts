import { afterEach, expect, test, vi } from 'vitest';
import { WasmCore } from './core/wasm';
import { neutralTone } from './bundle-tone';
import type { AreaParams } from './core/types';

afterEach(()=>vi.unstubAllGlobals());
test('point LUTs bypass a stalled processing worker and dispose rejects outstanding tone work',async()=>{
  const workers:FakeWorker[]=[];
  class FakeWorker {
    onmessage: ((event:{data:unknown})=>void)|null=null;
    onerror: ((event:{message:string})=>void)|null=null;
    requests:any[]=[];
    stopped=false;
    constructor(readonly url:URL){workers.push(this);}
    postMessage(request:any){
      this.requests.push(request);
      if(request.op==='toneLut') queueMicrotask(()=>this.onmessage?.({data:{id:request.id,ok:true,value:new Uint8Array([request.args.tone.gamma*10])}}));
    }
    terminate(){this.stopped=true;}
  }
  vi.stubGlobal('Worker',FakeWorker);
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(new Uint8Array([0,97,115,109,1,0,0,0]))));
  const core=new WasmCore();
  // The mock never completes this session operation. A LUT on its queue would hang too.
  const processing=core.recompute('a',{} as AreaParams).catch(error=>error.message);
  const [a,b]=await Promise.all([core.toneLut({...neutralTone(),gamma:1.2}),core.toneLut({...neutralTone(),gamma:1.8})]);
  expect([...a]).toEqual([12]);expect([...b]).toEqual([18]);
  expect(workers).toHaveLength(2);
  const tone=workers.find(w=>String(w.url).includes('tone-lut'))!;
  expect(tone.requests.map(r=>r.op)).toEqual(['init','toneLut','toneLut']);
  expect(workers[0].requests.some(r=>r.op==='recompute')).toBe(true);
  await core.dispose();expect(await processing).toBe('cancelled');
  expect(workers.every(w=>w.stopped)).toBe(true);
  await expect(core.toneLut(neutralTone())).rejects.toThrow('cancelled');
});
