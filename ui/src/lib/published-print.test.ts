import {it,expect,vi,beforeEach} from 'vitest';
import {installPublishedPrintSource,preparePublishedPrintTones,publishedPrintTones,printScreenIdentities} from './published-print';
import {printScreenSource} from './print-crops';
import {neutralTone} from './bundle-tone';
import type {AppState} from './store.svelte';
const requireAreas=vi.hoisted(()=>vi.fn(async()=>{}));
vi.mock('./published-pixels',()=>({requirePublishedAreas:requireAreas,publishedAreaReady:(app:any,id:string)=>!!app.publishedAreas[id]}));
beforeEach(()=>requireAreas.mockClear());
function invented() {
  const tone=neutralTone(),area={id:'a',w:1000,h:1000,um_per_px:1,tile_size:256,levels:[{z:0},{z:1},{z:2}],mosaic_sha256:'exact'};
  const core={printCropPlan:vi.fn(async(request:any)=>{const level=request.needed_um_per_px>=2?1:0;return {request,level,w:1000/2**level,h:1000/2**level,patch:[0,0,2,2]};}),printCropPixels:vi.fn(async()=>({w:2,h:2,data:new Uint8Array(4)})),pyramidTile:vi.fn()};
  const app={id:1,readOnly:false,project:{uuid:'project',areas:[area],image_edits:null},remote:{atlas:{areas:[area],tile_encoding:'lossless',tile_size:256}},core:Promise.resolve(core),publishedAreas:{},tone:{},params:{},grains:{a:[]},stitched:{},remoteTiles:{pyramidTile:vi.fn(async()=>({w:256,h:256,data:new Uint8Array(256*256)}))}} as unknown as AppState;
  return {app,core,tone};
}
it('connects the published source and reads only requested first-page tiles, at the requested level',async()=>{
  const {app}=invented(),dispose=installPublishedPrintSource(app),source=printScreenSource(app)!;
  const request=source.request('a',[0,0,4,4],2);
  expect(request.max_level).toBe(1);expect(request.tone).toEqual(neutralTone());
  await source.provider.crop(request,new AbortController().signal);
  expect(app.remoteTiles!.pyramidTile).toHaveBeenCalledOnce();
  expect(app.remoteTiles!.pyramidTile).toHaveBeenCalledWith('a',1,0,0,expect.any(AbortSignal));
  expect(requireAreas).not.toHaveBeenCalled();
  expect(source.grains('a')).toBe(source.grains('a'));
  expect(publishedPrintTones(app)).toEqual({a:neutralTone()});
  dispose();expect(printScreenSource(app)).toBeUndefined();
});
it('checks only overlays with uncertain source binding before capturing print tone',async()=>{
  const {app,tone}=invented();app.project!.grainatlas_ui={bundle_tone:{a:{curve:tone,display:{...tone,gamma:1.2},on_sha256:'exact'}}};
  await preparePublishedPrintTones(app);expect(requireAreas).not.toHaveBeenCalled();
  expect(publishedPrintTones(app).a.gamma).toBe(1.2);
  (app.project!.grainatlas_ui as any).bundle_tone.a.on_sha256='older';
  await preparePublishedPrintTones(app);expect(requireAreas).toHaveBeenCalledWith(app,['a'],undefined);
});
it('separates warm picture identities by tab, source processing and geometry',()=>{
  const {app,tone}=invented(),first=printScreenIdentities(app).a;
  expect(printScreenIdentities({...app,id:2} as AppState).a).not.toBe(first);
  expect(printScreenIdentities(app).a).toBe(first);
  app.params.a={tone:{...tone,gamma:1.2}} as any;expect(printScreenIdentities(app).a).not.toBe(first);
});

it('uses exact level-zero tiles even for lossy publications, and loads only that area for a coarser reconstruction',async()=>{
  const {app,core}=invented();app.remote!.atlas.tile_encoding='lossy';
  const dispose=installPublishedPrintSource(app),source=printScreenSource(app)!;
  await source.provider.crop(source.request('a',[0,0,4,4],1),new AbortController().signal);
  expect(requireAreas).not.toHaveBeenCalled();expect(app.remoteTiles!.pyramidTile).toHaveBeenCalledWith('a',0,0,0,expect.any(AbortSignal));
  requireAreas.mockImplementationOnce(async()=>{
    app.publishedAreas.a={sha256:'exact',rawCurve:neutralTone(),rawDisplay:neutralTone()};
    app.stitched.a={mosaic:{tile_size:512}} as any;
    core.pyramidTile.mockResolvedValue({w:500,h:500,data:new Uint8Array(500*500)});
  });
  await source.provider.crop(source.request('a',[0,0,4,4],2),new AbortController().signal);
  expect(requireAreas).toHaveBeenCalledWith(app,['a'],expect.any(AbortSignal));
  expect(core.pyramidTile).toHaveBeenCalledWith('a',1,0,0);
  expect(app.remoteTiles!.pyramidTile).toHaveBeenCalledOnce();dispose();
});
it('keeps print keys when a loaded area fills in the default range, but not when the range is really on',()=>{
  const {app}=invented();
  const {extended_range:_,...sparse}={...neutralTone(),extended_range:false};
  app.tone={a:sparse as any};
  const key=()=>JSON.stringify(publishedPrintTones(app)),before=key(),identity=printScreenIdentities(app).a;
  app.tone={a:{...sparse,extended_range:false} as any};
  expect(key()).toBe(before);expect(printScreenIdentities(app).a).toBe(identity);
  app.tone={a:{...sparse,extended_range:true} as any};
  expect(key()).not.toBe(before);
});

it('hands an in-flight published crop to resident tiles when the last area clears remoteTiles',async()=>{
  const {app,core}=invented();let finish!:()=>void;
  const oldPlan=core.printCropPlan.getMockImplementation()!;
  core.printCropPlan.mockImplementationOnce(async request=>{await new Promise<void>(resolve=>finish=resolve);return oldPlan(request);});
  core.pyramidTile.mockResolvedValue({w:500,h:500,data:new Uint8Array(500*500).fill(73)});
  installPublishedPrintSource(app);const source=printScreenSource(app)!;
  const pending=source.provider.crop(source.request('a',[0,0,4,4],2),new AbortController().signal);
  await vi.waitFor(()=>expect(finish).toBeTypeOf('function'));
  app.publishedAreas.a={rawCurve:neutralTone(),rawDisplay:neutralTone(),sha256:'exact'};
  app.stitched.a={mosaic:{tile_size:512}} as any;app.remoteTiles=null;
  finish();await expect(pending).resolves.toMatchObject({w:2,h:2});
  expect(core.pyramidTile).toHaveBeenCalledWith('a',1,0,0);
  expect(core.printCropPixels).toHaveBeenCalledWith(expect.anything(),new Uint8Array(4).fill(73));
});
