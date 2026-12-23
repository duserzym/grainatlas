import { afterEach, expect, test, vi } from 'vitest';
import { midpoint, midpointGamma, remapBins, clipping, identityLut, DISPLAY_DEFAULTS, baseTone } from './tone-controls';
import { neutralTone, curveTone, isNeutral, overlayFor } from './bundle-tone';
import { pixelSignature, comparablePixelKey } from './sync-pixels';
import { TileCache } from './canvas/tiles';
import { ToneGL, selectToneRenderer } from './canvas/tone-gl';
import { framePaint } from './canvas/frame-paint';

test('Photoshop midpoint and gamma round trip between either pair of Levels handles',()=>{
  for(const b of [0,.13,.5])for(const w of [.75,1])for(const g of [.1,.5,1,2.2,5]){
    const x=midpoint(b,w,g);expect(x).toBeGreaterThan(b);expect(x).toBeLessThan(w);expect(midpointGamma(x,b,w)).toBeCloseTo(g,10);
  }
  expect(midpoint(0,1,1)).toBe(.5);expect(midpointGamma(-20,0,1)).toBe(5);expect(midpointGamma(20,0,1)).toBe(.1);
});
test('histogram remap preserves counts, clips both ends, and never reads source pixels',()=>{
  const bins=new Uint32Array(256).fill(10),lut=identityLut();lut.fill(0,0,26);lut.fill(255,230);
  expect(remapBins(bins,lut).reduce((a,b)=>a+b,0)).toBe(2560);expect(clipping(bins,lut)).toEqual({black:26/256*100,white:26/256*100});expect(clipping(null,lut)).toEqual({black:0,white:0});expect(bins[0]).toBe(10);
});
test('all point controls are excluded from the base key and published base curve',()=>{
  const original=neutralTone(),base=baseTone(original);
  for(const [key,value]of Object.entries(DISPLAY_DEFAULTS)){
    const tone={...original,[key]:typeof value==='boolean'?true:value+0.1};
    expect(baseTone(tone)).toEqual(base);expect(curveTone(tone)).toEqual(original);
  }
  expect(isNeutral({...original,exposure:1})).toBe(false);
});
test('old signatures match neutral extension fields, every new non-neutral operator invalidates publication',()=>{
  const p:any={areas:[{id:'a',mosaic:{sha256:'bytes',w:16,h:16,um_per_px:1},params:{tone:neutralTone()}}]};
  const key=pixelSignature(p);for(const field of ['exposure','contrast','highlights','shadows','whites','blacks','invert'])delete p.areas[0].params.tone[field];
  expect(pixelSignature(p)).toBe(key);expect(comparablePixelKey(pixelSignature(p))).toBe(comparablePixelKey(key));
  for(const field of ['exposure','contrast','highlights','shadows','whites','blacks','invert']){
    const q=structuredClone(p);q.areas[0].params.tone[field]=field==='invert'?true:1;expect(pixelSignature(q)).not.toBe(key);
    q.grainatlas_ui={bundle_tone:{a:{curve:neutralTone(),display:q.areas[0].params.tone,on_sha256:'bytes'}}};
    expect(overlayFor(q,'a','bytes').display[field as keyof typeof DISPLAY_DEFAULTS]).toBe(field==='invert'?true:1);
    expect(isNeutral(overlayFor(q,'a','different').display)).toBe(true);
  }
});
afterEach(() => vi.restoreAllMocks());
function fakeGL(uploadMs=0){
  let clock=0;
  if(uploadMs)vi.spyOn(performance,'now').mockImplementation(()=>clock);
  const calls:{data:unknown;w:number;h:number}[]=[];
  const methods = Object.fromEntries(Object.entries({getShaderParameter:()=>true,getProgramParameter:()=>true,createShader:()=>({}),createProgram:()=>({}),createBuffer:()=>({}),createTexture:()=>({}),getAttribLocation:()=>0,getUniformLocation:(_p:unknown,name:string)=>name,texImage2D:(_a:unknown,_b:unknown,_c:unknown,w:number,h:number,_d:unknown,_e:unknown,_f:unknown,data:unknown)=>{clock+=uploadMs;return calls.push({data,w,h});}}).map(([name,fn])=>[name,vi.fn(fn)]));
  const constants: Record<string,number> = {};
  const gl=new Proxy(methods as Record<string,unknown>,{get:(o,k)=>{
    const name=String(k);
    if(name===name.toUpperCase())return constants[name]??(constants[name]=Object.keys(constants).length+1);
    return o[name]??(o[name]=vi.fn());
  }});
  return {gl:gl as unknown as WebGL2RenderingContext,calls,methods};
}
test('GPU selection falls back on missing/failed contexts; forced fallback does not allocate GL',()=>{
  const ctx=vi.fn(()=>null),canvas={getContext:ctx} as unknown as HTMLCanvasElement;
  expect(selectToneRenderer(canvas)).toBeNull();expect(selectToneRenderer(canvas,true)).toBeNull();expect(ctx).toHaveBeenCalledTimes(1);expect(ctx).toHaveBeenCalledWith('webgl2',expect.objectContaining({failIfMajorPerformanceCaveat:true}));
});
test('GPU init executes the single image program with both filtering/clipping variants before the first tile',()=>{
  const {gl,methods}=fakeGL(),canvas={getContext:()=>gl,width:1280,height:800} as unknown as HTMLCanvasElement;
  const renderer=new ToneGL(canvas);
  expect(methods.compileShader).toHaveBeenCalledTimes(2);expect(methods.linkProgram).toHaveBeenCalledTimes(1);
  expect(methods.drawArrays).toHaveBeenCalledTimes(4);expect(methods.viewport).toHaveBeenCalledWith(0,0,1,1);
  expect(methods.uniform1i).toHaveBeenCalledWith('clipping',0);expect(methods.uniform1i).toHaveBeenCalledWith('clipping',1);
  expect(methods.flush).toHaveBeenCalledOnce();expect(methods.readPixels?.mock.calls.length??0).toBe(0);
  Object.values(methods).forEach(method=>method.mockClear());
  renderer.setLut(identityLut());renderer.fillRect(0,0,1280,800);
  renderer.drawImage({w:1,h:1,width:1,height:1,data:new Uint8Array([128])},0,0,1,1);
  for(const name of ['compileShader','linkProgram','getUniformLocation'])expect(methods[name].mock.calls.length,name).toBe(0);
  renderer.dispose();
});
for(const adjusted of [false,true])test(`GPU paints bound ${adjusted?'adjusted':'identity'} tile preparation to one on slow GL and keep a ready coarse fallback`,()=>{
  const {gl,methods}=fakeGL(4),canvas={getContext:()=>gl,width:1280,height:800} as unknown as HTMLCanvasElement;
  const renderer=new ToneGL(canvas),lut=identityLut();if(adjusted)lut[128]=192;renderer.setLut(lut);
  const tile=()=>({w:256,h:256,width:256,height:256,data:new Uint8Array(256*256)});
  const coarse=tile(),detail=Array.from({length:12},tile);
  renderer.fillRect(0,0,1280,800);expect(renderer.prepare(coarse)).toBe(true);
  for(let frame=0;frame<12;frame++){
    renderer.fillRect(0,0,1280,800);
    const uploads=renderer.uploads,bakes=renderer.toneDraws;
    let drawn=0;
    for(const raw of detail){
      if(renderer.prepare(raw)){renderer.drawImage(raw,0,0,256,256);drawn++;}
      else {expect(renderer.prepare(coarse)).toBe(true);renderer.drawImage(coarse,0,0,128,128,0,0,256,256);}
    }
    expect(drawn).toBe(frame+1);expect(renderer.uploads-uploads).toBe(1);expect(renderer.toneDraws-bakes).toBe(0);
    expect(renderer.pending).toBe(frame<11);
  }
  Object.values(methods).forEach(method=>method.mockClear());
  renderer.fillRect(0,0,1280,800);
  for(const raw of detail)renderer.drawImage(raw,0,0,256,256);
  expect(renderer.pending).toBe(false);expect(methods.drawArrays).toHaveBeenCalledTimes(12);
  expect(methods.useProgram).toHaveBeenCalledOnce();
  expect(methods.uniform2f.mock.calls.filter(([name])=>name==='translation')).toHaveLength(1);
  expect(methods.uniform1i.mock.calls.filter(([name])=>name==='clipping')).toHaveLength(0);
  for(const name of ['texImage2D','texParameteri','readPixels'])expect(methods[name]?.mock.calls.length??0,name).toBe(0);
  if(adjusted){
    lut[128]=200;renderer.setLut(lut);renderer.fillRect(0,0,1280,800);
    const uploads=renderer.uploads,bakes=renderer.toneDraws;
    for(const raw of detail){expect(renderer.prepare(raw)).toBe(true);renderer.drawImage(raw,0,0,256,256);}
    expect(renderer.uploads).toBe(uploads);expect(renderer.toneDraws-bakes).toBe(0);expect(renderer.pending).toBe(false);
    expect(methods.drawArrays).toHaveBeenCalledTimes(24);
    expect(methods.texSubImage2D).toHaveBeenCalledOnce();
    expect(methods.texImage2D).not.toHaveBeenCalled();
  }
  renderer.dispose();
});
test('GPU switches nearest/bilinear in the shader without changing raw texture sampling',()=>{
  const {gl,methods}=fakeGL(),canvas={getContext:()=>gl,width:1280,height:800} as unknown as HTMLCanvasElement;
  const renderer=new ToneGL(canvas),raw={w:1,h:1,width:1,height:1,data:new Uint8Array([128])};
  renderer.setLut(identityLut());renderer.fillRect(0,0,1280,800);renderer.prepare(raw);
  Object.values(methods).forEach(method=>method.mockClear());
  renderer.imageSmoothingEnabled=true;renderer.drawImage(raw,0,0,1,1);
  renderer.drawImage(raw,0,0,1,1);
  renderer.imageSmoothingEnabled=false;renderer.drawImage(raw,0,0,1,1);
  expect(methods.texParameteri).not.toHaveBeenCalled();
  expect(methods.uniform1i.mock.calls.filter(([name])=>name==='smoothing')).toEqual([['smoothing',1],['smoothing',0]]);
  renderer.dispose();
});
test('deferred GPU tiles finish painting without further input and leave no idle repaint loop',()=>{
  const {gl}=fakeGL(4),canvas={getContext:()=>gl,width:1280,height:800} as unknown as HTMLCanvasElement;
  const renderer=new ToneGL(canvas);renderer.setLut(identityLut());
  const tiles=Array.from({length:8},()=>({w:1,h:1,width:1,height:1,data:new Uint8Array([128])}));
  let scene=0,id=0,paints=0;
  const frames=new Map<number,FrameRequestCallback>();
  const image=framePaint(()=>[scene],()=>{
    paints++;renderer.fillRect(0,0,1280,800);
    for(const raw of tiles)renderer.drawImage(raw,0,0,1,1);
    if(renderer.pending){scene++;image.schedule();}
  },callback=>{frames.set(++id,callback);return id;},key=>{frames.delete(key);});
  image.schedule();
  for(let i=0;i<8;i++){
    expect(frames.size).toBe(1);
    const batch=[...frames.values()];frames.clear();batch.forEach(run=>run(i*17));
    expect(renderer.uploads).toBe(i+1);
  }
  expect(frames.size).toBe(0);expect(renderer.pending).toBe(false);expect(paints).toBe(8);
  image.schedule();expect(frames.size).toBe(0);
  image.dispose();renderer.dispose();
});
test('1000 GPU tone changes upload 256 bytes each, upload raw once, and map zero pixels in JS',async()=>{
  const {gl,calls}=fakeGL(),canvas={getContext:()=>gl,width:1280,height:800} as unknown as HTMLCanvasElement;
  const renderer=new ToneGL(canvas),data=new Uint8Array(1024*1024),raw={w:1024,h:1024,width:1024,height:1024,data};
  renderer.setLut(identityLut());renderer.drawImage(raw,0,0,1024,1024);
  const start=performance.now();
  for(let i=0;i<1000;i++){const lut=identityLut();lut[128]=i%256;renderer.setLut(lut);renderer.fillRect(0,0,1280,800);renderer.drawImage(raw,0,0,1024,1024);}
  const ms=performance.now()-start;
  expect(renderer.uploads).toBe(1);expect(renderer.lutBytes).toBe(1001*256);expect(calls.filter(c=>c.data===data)).toHaveLength(1);
  const mapper=vi.fn(),cache=new TileCache({pyramidTile:async()=>raw},undefined,undefined,mapper);cache.rawOnly=true;
  cache.getRaw('a',0,0,0);await new Promise(r=>setTimeout(r,10));expect(cache.getRaw('a',0,0,0)?.data).toBe(data);expect(mapper).not.toHaveBeenCalled();
  console.info(JSON.stringify({gpuSliderUpdates:1000,rawTextureUploads:renderer.uploads,lutBytes:renderer.lutBytes,perPixelJsCalls:mapper.mock.calls.length,mockGlMs:+ms.toFixed(2),avoidedRgbaBytesPerUpdate:data.length*4}));
  cache.clear();renderer.dispose();
});
for (const adjusted of [false,true]) test(`120 GPU camera frames reuse ${adjusted?'adjusted':'identity'} tiles with one submission per tile and zero uploads/readbacks/allocations`,()=>{
  const {gl,methods}=fakeGL(),canvas={getContext:()=>gl,width:1280,height:800} as unknown as HTMLCanvasElement;
  const renderer=new ToneGL(canvas),lut=identityLut(),raw={w:1024,h:1024,width:1024,height:1024,data:new Uint8Array(1024*1024)};
  if(adjusted)lut[128]=192;
  renderer.setLut(lut);renderer.imageSmoothingEnabled=true;renderer.fillRect(0,0,1280,800);renderer.drawImage(raw,0,0,1024,1024);
  const uploads=renderer.uploads,lutBytes=renderer.lutBytes,toneDraws=renderer.toneDraws;
  expect(toneDraws).toBe(0);
  Object.values(methods).forEach(method=>method.mockClear());
  for(let i=0;i<120;i++){
    renderer.setLut(lut);renderer.setTransform(1,0,0,1,i,-i);
    renderer.fillRect(0,0,1280,800);renderer.drawImage(raw,0,0,1024,1024);
  }
  expect(renderer.uploads).toBe(uploads);expect(renderer.lutBytes).toBe(lutBytes);expect(renderer.toneDraws).toBe(toneDraws);
  expect(methods.drawArrays).toHaveBeenCalledTimes(120);
  for(const name of ['texImage2D','texSubImage2D','bufferData','bufferSubData','readPixels','getUniformLocation','getAttribLocation','createBuffer','createTexture','createFramebuffer'])
    expect(methods[name]?.mock.calls.length??0,name).toBe(0);
  expect(methods.uniform2f).toHaveBeenCalledWith('translation',119,-119);
  expect(methods.texParameteri?.mock.calls.length??0).toBe(0);
  expect(methods.uniform1i.mock.calls.filter(([name])=>name==='clipping')).toHaveLength(0);
  renderer.showClipping=true;renderer.drawImage(raw,128,256,512,384,10,20,256,192);
  expect(methods.uniform1i).toHaveBeenCalledExactlyOnceWith('clipping',1);
  renderer.fillRect(0,0,1280,800);renderer.drawImage(raw,0,0,1024,1024);
  expect(methods.uniform1i).toHaveBeenCalledTimes(1);
  renderer.showClipping=false;renderer.drawImage(raw,0,0,1024,1024);
  expect(methods.uniform1i).toHaveBeenLastCalledWith('clipping',0);
  expect(methods.uniform1i).toHaveBeenCalledTimes(2);
  expect(methods.uniform4f).toHaveBeenCalledWith('source',.125,.25,.5,.375);
  expect(methods.uniform4f).toHaveBeenCalledWith('destination',10,20,256,192);
  expect(renderer.toneDraws).toBe(toneDraws);
  renderer.dispose();
});
test('GPU updates only the LUT and retains raw textures across tone/clipping changes',()=>{
  const {gl,calls}=fakeGL(),canvas={getContext:()=>gl,width:1280,height:800} as unknown as HTMLCanvasElement;
  const renderer=new ToneGL(canvas),raw={w:2,h:2,width:2,height:2,data:new Uint8Array([0,64,128,255])};
  const lut=identityLut();lut[64]=100;
  renderer.setLut(lut);renderer.drawImage(raw,0,0,2,2);
  renderer.setLut(lut.slice());renderer.drawImage(raw,0,0,2,2);
  expect(renderer.toneDraws).toBe(0);expect(renderer.lutBytes).toBe(256);
  lut[128]=200;renderer.setLut(lut);renderer.fillRect(0,0,1280,800);renderer.drawImage(raw,0,0,2,2);
  expect(renderer.toneDraws).toBe(0);expect(renderer.uploads).toBe(1);expect(renderer.lutBytes).toBe(512);
  expect(calls.filter(c=>c.data===raw.data)).toHaveLength(1);
  expect(calls.filter(c=>c.data===null)).toHaveLength(0);
  renderer.fillRect(0,0,1280,800);renderer.drawImage({...raw,data:raw.data.slice()},0,0,2,2);
  expect(renderer.toneDraws).toBe(0);expect(renderer.uploads).toBe(2);
  renderer.setLut(identityLut());renderer.drawImage(raw,0,0,2,2);
  expect(renderer.toneDraws).toBe(0);
  renderer.dispose();
});
test('GPU budget holds twice as many raw-only tiles and evicts the least recently painted tile',()=>{
  const {gl,methods}=fakeGL(),canvas={getContext:()=>gl,width:1280,height:800} as unknown as HTMLCanvasElement;
  const renderer=new ToneGL(canvas),lut=identityLut();lut[128]=192;renderer.setLut(lut);
  methods.deleteTexture.mockClear(); // Initialization disposes its 1 px warm-up target.
  // Synthetic command-only mock: one byte stands in for each 1 MiB R8 image.
  const tiles=Array.from({length:97},()=>({w:1024,h:1024,width:1024,height:1024,data:new Uint8Array([128])}));
  for(const tile of tiles.slice(0,96)){renderer.fillRect(0,0,1280,800);renderer.drawImage(tile,0,0,1024,1024);}
  expect(methods.deleteTexture?.mock.calls.length??0).toBe(0);
  renderer.drawImage(tiles[0],0,0,1024,1024); // Keep this tile, evict tile 1.
  renderer.fillRect(0,0,1280,800);renderer.drawImage(tiles[96],0,0,1024,1024);
  expect(methods.deleteTexture).toHaveBeenCalledTimes(1);
  const uploads=renderer.uploads;
  renderer.drawImage(tiles[0],0,0,1024,1024);expect(renderer.uploads).toBe(uploads);
  renderer.fillRect(0,0,1280,800);renderer.drawImage(tiles[1],0,0,1024,1024);expect(renderer.uploads).toBe(uploads+1);
  renderer.dispose();
});
test('fallback coalesces a burst during mapping to the latest LUT; stale results are closed',async()=>{
  const release:((b:ImageBitmap)=>void)[]=[],mapped:number[]=[];
  const cache=new TileCache({pyramidTile:async()=>({w:1,h:1,data:new Uint8Array([128])})},undefined,undefined,async(_raw,lut)=>{mapped.push(lut[128]);return new Promise(resolve=>release.push(resolve));});
  const ready=cache.ready('a',0,0,0);await new Promise(r=>setTimeout(r,10));
  for(let i=0;i<100;i++){const lut=identityLut();lut[128]=i;cache.setLut(lut);}
  const old={width:1,height:1,close:vi.fn()} as unknown as ImageBitmap;release.shift()!(old);await Promise.resolve();await Promise.resolve();await Promise.resolve();
  expect(mapped).toEqual([128,99]);const newest={width:1,height:1,close:vi.fn()} as unknown as ImageBitmap;release.shift()!(newest);
  expect(await ready).toBe(newest);expect(old.close).toHaveBeenCalledOnce();cache.clear();
});

test('fast GPU uploads consume the four millisecond budget and cached tiles remain immediately available',()=>{
  const {gl}=fakeGL(.5),canvas={getContext:()=>gl,width:1280,height:800} as unknown as HTMLCanvasElement;
  const renderer=new ToneGL(canvas);renderer.setLut(identityLut());renderer.fillRect(0,0,1280,800);
  const tiles=Array.from({length:24},()=>({w:256,h:256,width:256,height:256,data:new Uint8Array(256*256)}));
  for(const tile of tiles)renderer.prepare(tile);
  expect(renderer.uploads).toBe(8);expect(renderer.pending).toBe(true);
  for(const tile of tiles.slice(0,8))expect(renderer.prepare(tile)).toBe(true);
  expect(renderer.uploads).toBe(8);renderer.dispose();
});
