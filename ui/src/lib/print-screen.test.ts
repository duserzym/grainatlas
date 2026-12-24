import {describe,it,expect,vi} from 'vitest';
const fonts=vi.hoisted(()=>vi.fn(async()=>{}));
vi.mock('./page-items/adapter',()=>({loadFonts:fonts}));
import {PrintScreen,clearPrintPictureHistory,SCREEN_PAGE_BUDGET} from './print-screen';
import {releasePicture,pictureResidentBytes,PRINT_PICTURE_BUDGET} from './print-picture';
import type {Core} from './core/core';
function fixture() {
  const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF1cAAAAASUVORK5CYII='),c=>c.charCodeAt(0));
  const bytes=new Uint8Array(4+png.length*2);new DataView(bytes.buffer).setUint32(0,png.length,true);bytes.set(png,4);bytes.set(png,4+png.length);
  const printTask=vi.fn(async(_job:number,action:string,_page?:number)=>action==='screen'?new TextEncoder().encode(JSON.stringify({svg:'grainatlas-band:0 grainatlas-frame:0',items:{sheet:1}})):bytes);
  return {printTask,core:{printTask} as unknown as Core};
}
describe('visible print images',()=>{
  it('prepares pictures during font installation and publishes only after both finish',async()=>{
    let installed!:()=>void;
    fonts.mockImplementationOnce(()=>new Promise<void>(resolve=>installed=resolve));
    const {core,printTask}=fixture(),screen=new PrintScreen(core,1),updated=vi.fn();
    const pending=screen.show('grainatlas-band:0',0,33,updated);
    await vi.waitFor(()=>expect(screen.image('grainatlas-band:0')).toMatch(/^blob:/));
    expect(printTask.mock.calls.map(c=>c[1])).toEqual(['screen','sharp']);
    expect(updated).not.toHaveBeenCalled();installed();await pending;
    expect(updated).toHaveBeenCalledOnce();screen.release();
  });
  it('shares band blobs and requests no full-quality work',async()=>{
    const {core,printTask}=fixture(),screen=new PrintScreen(core,1),updated=vi.fn();
    await screen.show('grainatlas-band:0 grainatlas-band:0',0,33,updated);
    expect(printTask.mock.calls.map(c=>c[1])).toEqual(['screen','sharp']);
    const url=screen.image('grainatlas-band:0');expect(url).toMatch(/^blob:/);
    await screen.show('grainatlas-band:0',0,33,updated);
    expect(printTask.mock.calls.map(c=>c[1])).toEqual(['screen','sharp']);
    expect(screen.image('grainatlas-band:0')).toBe(url);expect(screen.residentBytes).toBe(136);
    screen.release();expect(screen.residentBytes).toBe(0);
  });
  it('reports failures, retries and discards a cancelled reply',async()=>{
    const {core,printTask}=fixture(),screen=new PrintScreen(core,1),updated=vi.fn();
    fonts.mockRejectedValueOnce(new Error('Fonts unavailable'));
    await screen.show('grainatlas-band:0',0,33,updated);expect(screen.error).toBe('Fonts unavailable');
    await screen.show('grainatlas-band:0',0,33,updated);expect(screen.error).toBe('');expect(updated).toHaveBeenCalledOnce();
    let finish!:(value:Uint8Array<ArrayBuffer>)=>void;printTask.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve));
    const pending=screen.show('grainatlas-band:1',1,33,updated);
    await vi.waitFor(()=>expect(finish).toBeTypeOf('function'));
    screen.stop(true);finish(new Uint8Array());await pending;
    expect(screen.stopped).toBe(true);expect(screen.image('grainatlas-band:1')).toBe('');expect(updated).toHaveBeenCalledOnce();screen.release();
  });
});

it('keeps screen data separate from every export field and delays progress',async()=>{
  const {core,printTask}=fixture(),screen=new PrintScreen(core,1);
  const source={pages:['grainatlas-band:0'],plan:{item_context:{spot_pages:[]}},items:[{}],registration:{spot_labels:[{sheet:9}]},stats:{grains:100}} as any;
  const before=JSON.stringify(source),changes:string[]=[];screen.subscribe(()=>changes.push(screen.stage));
  await screen.show(source.pages[0],0,3,()=>{});
  screen.display(source);expect(JSON.stringify(source)).toBe(before);
  expect(changes.every(stage=>stage==='')).toBe(true);
  const calls=printTask.mock.calls.length,changed=changes.length;
  await screen.show(source.pages[0],0,3,()=>{});
  expect(printTask.mock.calls).toHaveLength(calls);expect(changes).toHaveLength(changed);screen.release();
});
it('sends band-specific notifications without redrawing the owning screen',async()=>{
  const {core}=fixture(),screen=new PrintScreen(core,1),status=vi.fn(),images=vi.fn();
  screen.subscribe(status);screen.subscribeImages(images);
  await screen.pictures('grainatlas-band:0 grainatlas-frame:0');
  expect(images.mock.calls).toEqual([['grainatlas-band:0'],['grainatlas-frame:0']]);expect(status).not.toHaveBeenCalled();screen.release();
});
it('shows progress only after 150 ms and removes it on Stop',async()=>{
  vi.useFakeTimers();
  try {
    let finish!:(bytes:Uint8Array)=>void;
    const screen=new PrintScreen({printTask:()=>new Promise(resolve=>finish=resolve)} as unknown as Core,1);
    const pending=screen.show('grainatlas-band:0',0,7,()=>{});
    await vi.advanceTimersByTimeAsync(149);expect(screen.stage).toBe('');
    await vi.advanceTimersByTimeAsync(1);expect(screen.stage).toBe('Preparing sheet 1 of 7');
    screen.stop(true);finish(new Uint8Array());await pending;
    expect(screen.stage).toBe('');expect(screen.stopped).toBe(true);screen.release();
  }finally{vi.useRealTimers();}
});

it('records every published density through late rough work, zoom, failure and cancellation',async()=>{
  const pair=(width:number)=>{
    const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF1cAAAAASUVORK5CYII='),c=>c.charCodeAt(0));
    new DataView(png.buffer).setUint32(16,width);
    const bytes=new Uint8Array(4+png.length*2);new DataView(bytes.buffer).setUint32(0,png.length,true);bytes.set(png,4);bytes.set(png,4+png.length);return bytes;
  };
  let finish!:(v:Uint8Array)=>void;
  const pending=()=>new Promise<Uint8Array>(resolve=>finish=resolve);
  const printTask=vi.fn<Core['printTask']>();
  const screen=new PrintScreen({printTask} as unknown as Core,1),shown:number[]=[];
  screen.subscribeImages(key=>{if(key.includes('band'))shown.push(screen.dimensions(key)![0]/3200);});
  printTask.mockImplementationOnce(pending);const rough=screen.ready('grainatlas-band:0',640);await Promise.resolve();
  printTask.mockResolvedValueOnce(pair(3200));await screen.ready('grainatlas-band:0',3200);
  const sharp=screen.image('grainatlas-band:0');finish(pair(640));await rough;
  expect(shown).toEqual([1]);expect(screen.image('grainatlas-band:0')).toBe(sharp);
  printTask.mockRejectedValueOnce(new Error('Invented failed crop'));
  await expect(screen.ready('grainatlas-band:0',6400)).rejects.toThrow('failed crop');expect(screen.image('grainatlas-band:0')).toBe(sharp);
  printTask.mockImplementationOnce(pending);const cancelled=screen.ready('grainatlas-band:0',6400);await Promise.resolve();screen.stop(true);finish(pair(6400));await cancelled;
  expect(shown).toEqual([1]);expect(screen.image('grainatlas-band:0')).toBe(sharp);
  printTask.mockResolvedValueOnce(pair(6400));await screen.ready('grainatlas-band:0',6400);expect(shown).toEqual([1,2]);screen.release();
});

it('reuses decoded undo images by source identity without another engine call',async()=>{
  clearPrintPictureHistory();
  const {core,printTask}=fixture();
  const result={pages:['grainatlas-band:0'],plan:{paper_mm:[100,100],um_per_mm:1,params:{enhance:{}},strips:[{area:'invented',sample:'invented',bands:[{mosaic_rect_um:[0,0,10,10]}]}]}} as any;
  const first=new PrintScreen(core,1,()=>{},result,'invented source');
  try {
    await first.ready(result.pages[0],640);const url=first.image('grainatlas-band:0');first.release();
    const undo=new PrintScreen(core,2,()=>{},result,'invented source');
    await undo.ready(result.pages[0],640);expect(undo.image('grainatlas-band:0')).toBe(url);expect(printTask).toHaveBeenCalledOnce();undo.release();
    const changed=new PrintScreen(core,3,()=>{},result,'changed tone');expect(changed.image('grainatlas-band:0')).toBe('');changed.release();
  }finally{clearPrintPictureHistory();}
});

it('keeps small visited pages and evicts by bytes, including edited page content',async()=>{
  const printTask=vi.fn(async(_job:number,_action:string,page:number)=>new TextEncoder().encode(JSON.stringify({svg:`page ${page}`,items:{sheet:page+1,svg:`item ${page}`}})));
  const screen=new PrintScreen({printTask} as unknown as Core,1);
  try {
    for(let page=0;page<7;page++)await screen.show(`page ${page}`,page,7,()=>{});
    const count=printTask.mock.calls.length;
    await screen.show('page 0',0,7,()=>{});expect(printTask).toHaveBeenCalledTimes(count);
    const text='x'.repeat(900_000);
    screen.updateItems({pages:[],items:Array.from({length:7},(_,page)=>({sheet:page+1,svg:text}))} as any);
    expect(screen.retainedBytes).toBeLessThanOrEqual(SCREEN_PAGE_BUDGET);
    expect(screen.page(6)?.items?.svg.length).toBe(text.length);
    expect(screen.page(1)).toBeUndefined();
    const before=screen.page(6);
    expect(()=>screen.updateItems({pages:[],items:[{sheet:7,svg:'x'.repeat(SCREEN_PAGE_BUDGET)}]} as any)).toThrow('memory limit');
    expect(screen.page(6)).toBe(before);
  } finally {screen.release();}
});

it('frames a deferred page before requesting its actual bands, keeps other pages and export data intact',async()=>{
  const {core,printTask}=fixture();
  const initial={pages:['<svg data-print-deferred-sheet="1"/>','<svg data-print-deferred-sheet="2"/>'],plan:{params:{},strips:[],item_context:{spot_pages:[{sheet:2,spots:['invented']}]}}} as any;
  const before=JSON.stringify(initial),screen=new PrintScreen(core,1,()=>{},initial);
  await screen.complete(initial.pages[0]);
  expect(printTask.mock.calls.map(c=>c[1])).toEqual(['screen','sharp']);
  expect((printTask.mock.calls as any[])[0][2]).toBe(0);
  expect(screen.image('grainatlas-band:0')).toMatch(/^blob:/);
  expect(screen.page(1)).toBeUndefined();
  expect(screen.display(initial).plan.item_context?.spot_pages).toEqual(initial.plan.item_context.spot_pages);
  expect(JSON.stringify(initial)).toBe(before);screen.release();
});
it('upgrades a visited deferred sheet when zoom uses its original placeholder',async()=>{
  const {core,printTask}=fixture(),placeholder='<svg data-print-deferred-sheet="1"/>';
  const screen=new PrintScreen(core,1,()=>{},{pages:[placeholder],plan:{params:{},strips:[]}} as any);
  await screen.complete(placeholder,160);
  const calls=printTask.mock.calls.length;
  await screen.ready(placeholder,3200);
  expect(printTask.mock.calls.slice(calls).map(c=>c[1])).toEqual(['sharp:3200']);
  expect(screen.image('grainatlas-band:0')).toMatch(/^blob:/);screen.release();
});
it('collects unvisited page reports without images, frames or changing the export result',async()=>{
  const initial={pages:['first','second','third'],plan:{params:{},strips:[],item_context:{spot_pages:[],spots_left_off:['outside']}}} as any;
  const report=(sheet:number)=>({sheet,counts:{still_overlapping:sheet},labels:[]});
  const printTask=vi.fn(async(_job:number,action:string,page=0)=>new TextEncoder().encode(JSON.stringify(action==='screen'?{svg:'first',spot_page:{sheet:1,markers:[],report:report(1)}}:{spot_page:{sheet:page+1,markers:[],report:report(page+1)}})));
  const screen=new PrintScreen({printTask} as unknown as Core,1,()=>{},initial);
  const before=JSON.stringify(initial);
  await screen.complete('first');
  await screen.nextNotice(3);await screen.nextNotice(3);await screen.nextNotice(3);
  expect(printTask.mock.calls.map(c=>[c[1],c[2]])).toEqual([['screen',0],['notices',1],['notices',2]]);
  expect(screen.noticesComplete(3)).toBe(true);
  expect(screen.reports.map(r=>r.sheet)).toEqual([1,2,3]);
  expect(screen.display(initial).plan.item_context?.spot_pages?.map(p=>p.sheet)).toEqual([1,2,3]);
  expect(screen.page(1)).toBeUndefined();expect(screen.page(2)).toBeUndefined();
  expect(JSON.stringify(initial)).toBe(before);screen.release();
});
it('a thumbnail cannot start idle notices before its page has sharp images',async()=>{
  const {core}=fixture(),placeholder='<svg data-print-deferred-sheet="1"/>';
  const screen=new PrintScreen(core,1,()=>{},{pages:[placeholder],plan:{params:{},strips:[]}} as any);
  await screen.complete(placeholder,160);expect(screen.page(0)).toBeDefined();expect(screen.sharpReady(0)).toBe(false);
  await screen.complete(placeholder,1600);expect(screen.sharpReady(0)).toBe(true);screen.release();
});
it('background stripping requests full area pixels and publishes only aggregate statuses',async()=>{
  const calls:string[]=[];
  const printTask=vi.fn(async(_job:number,action:string)=>{calls.push(action);return new TextEncoder().encode(JSON.stringify(action==='notices'?{spot_page:null}:'kept: something outside every grain outline'));});
  const result={pages:['page'],plan:{params:{enhance:{strip:true}},paper_mm:[100,100],um_per_mm:1,strips:[{area:'a',bands:[{mosaic_rect_um:[0,0,10,10]}]}]}} as any;
  const crops={requireArea:async(area:string)=>{calls.push(`full ${area}`);}} as any;
  const screen=new PrintScreen({printTask} as unknown as Core,1,()=>{},result,'',null,crops);
  await screen.nextNotice(1);expect(screen.noticesComplete(1)).toBe(false);
  await screen.nextNotice(1);expect(calls).toEqual(['notices','full a','strip_notice']);
  expect(screen.stripStats).toEqual({stripped:0,strip_refused:1,ready:true});expect(screen.noticesComplete(1)).toBe(true);
  expect(screen.page(0)).toBeUndefined();screen.release();
});

it('held sharp mount pictures show an explicit wait, and cancellation never becomes a screen error',async()=>{
  vi.useFakeTimers();
  const {core}=fixture(),result={pages:['grainatlas-band:0'],plan:{paper_mm:[100,100],um_per_mm:1,params:{},strips:[{area:'invented',bands:[{mosaic_rect_um:[0,0,10,10]}]}]}} as any;
  let reject!:(error:unknown)=>void;
  const crops={request:()=>({}),provider:{crop:()=>new Promise((_resolve,fail)=>{reject=fail;})}} as any;
  const screen=new PrintScreen(core,1,()=>{},result,'',null,crops);
  try {
    const shown=screen.show(result.pages[0],0,1,()=>{});
    await vi.advanceTimersByTimeAsync(151);
    expect(screen.stage).toBe('Waiting for mount images…');
    reject(new DOMException('Superseded crop','AbortError'));await shown;
    screen.fail(new DOMException('Superseded page','AbortError'));expect(screen.error).toBe('');
    screen.fail(new Error('503 invented tile'));expect(screen.error).toBe('503 invented tile');
  }finally{screen.release();vi.useRealTimers();}
});

it('foreground joins a cancelled neighbour request without inheriting its cancellation',async()=>{
  clearPrintPictureHistory();
  const {core,printTask}=fixture(),placeholder='<svg data-print-deferred-sheet="2"/>';
  const screen=new PrintScreen(core,1,()=>{},{pages:['first',placeholder],plan:{params:{},strips:[]}} as any);
  let finish!:(bytes:Uint8Array<ArrayBuffer>)=>void;
  printTask.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve));
  const controller=new AbortController(),warm=screen.warm(placeholder,1600,controller.signal).catch(error=>error);
  try {
    await vi.waitFor(()=>expect(finish).toBeTypeOf('function'));
    controller.abort(new DOMException('Input','AbortError'));
    const foreground=screen.complete(placeholder);
    finish(new TextEncoder().encode(JSON.stringify({svg:'grainatlas-band:0 grainatlas-frame:0'})));
    expect((await warm).name).toBe('AbortError');
    expect(await foreground).toContain('grainatlas-band:0');
    expect(screen.sharpReady(1)).toBe(true);expect(screen.error).toBe('');
    expect(printTask.mock.calls.map(c=>c[1])).toEqual(['screen','screen','sharp']);
  }finally{screen.release();clearPrintPictureHistory();}
});
it('retains the old display and publishes only the last of rapid foreground page requests',async()=>{
  const {core,printTask}=fixture();
  const frames=new Map<number,(value:Uint8Array<ArrayBuffer>)=>void>();
  const original=printTask.getMockImplementation()!;
  printTask.mockImplementation((job:number,action:string,page?:number)=>action==='screen'?new Promise<Uint8Array<ArrayBuffer>>(resolve=>frames.set(page!,resolve)):original(job,action));
  const screen=new PrintScreen(core,1),shown=vi.fn();
  try {
    const second=screen.show('second',1,33,shown),third=screen.show('third',2,33,shown);
    await vi.waitFor(()=>expect(frames.size).toBe(2));
    expect(shown).not.toHaveBeenCalled();
    frames.get(2)!(new TextEncoder().encode(JSON.stringify({svg:'grainatlas-band:2'})));await third;
    expect(shown).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({svg:'grainatlas-band:2'}));
    frames.get(1)!(new TextEncoder().encode(JSON.stringify({svg:'grainatlas-band:1'})));await second;
    expect(shown).toHaveBeenCalledTimes(1);
  }finally{screen.release();clearPrintPictureHistory();}
});
it('evicts only unmounted old pictures within the existing decoded-byte cap, retaining the displayed frame',async()=>{
  const {pictureResidentBytes,PRINT_PICTURE_BUDGET,releasePicture}=await import('./print-picture');
  clearPrintPictureHistory();
  // Procedurally generated PNG headers exercise reserved decoded memory in Node,
  // whose Image decoder is absent. No real images or fixture files are used.
  const header=(w:number,h:number)=>{const b=new Uint8Array(24),v=new DataView(b.buffer);v.setUint32(0,0x89504e47);v.setUint32(16,w);v.setUint32(20,h);return b;};
  const image=header(1280,800),frame=header(1,1),bytes=new Uint8Array(4+image.length+frame.length);
  new DataView(bytes.buffer).setUint32(0,image.length,true);bytes.set(image,4);bytes.set(frame,4+image.length);
  const screen=new PrintScreen({printTask:async()=>bytes} as unknown as Core,1);
  let held:ReturnType<PrintScreen['retain']>;
  try {
    await screen.ready('grainatlas-band:0');held=screen.retain('grainatlas-band:0');
    for(let band=1;band<35;band++)await screen.ready(`grainatlas-band:${band}`);
    expect(pictureResidentBytes()).toBeLessThanOrEqual(PRINT_PICTURE_BUDGET);
    expect(screen.resolved('grainatlas-band:0')).toBe('grainatlas-band:0');
    expect(screen.resolved('grainatlas-band:1')).toBeUndefined();
    await screen.ready('grainatlas-band:1');expect(screen.resolved('grainatlas-band:1')).toBe('grainatlas-band:1');
    expect(pictureResidentBytes()).toBeLessThanOrEqual(PRINT_PICTURE_BUDGET);
  }finally{if(held)releasePicture(held);screen.release();clearPrintPictureHistory();}
  expect(pictureResidentBytes()).toBe(0);
});
it('input aborts the actual idle crop signal and a foreground join retries with its own live signal',async()=>{
  clearPrintPictureHistory();
  const {core,printTask}=fixture(),pictures=await printTask(1,'sharp'),signals:AbortSignal[]=[];
  Object.assign(core,{printCropPictures:async()=>pictures});
  const placeholder='<svg data-print-deferred-sheet="1"/>',initial={pages:[placeholder],plan:{paper_mm:[100,100],um_per_mm:1,params:{},strips:[{area:'invented',bands:[{mosaic_rect_um:[0,0,10,10]}]}]}} as any;
  const source={request:()=>({}),grains:()=>[],provider:{crop:async(_request:unknown,signal:AbortSignal)=>{
    signals.push(signal);
    if(signals.length===1)await new Promise<void>((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    return {w:1,h:1,data:new Uint8Array([123])};
  }}} as any;
  const screen=new PrintScreen(core,1,()=>{},initial,'',null,source),controller=new AbortController();
  const warm=screen.warm(placeholder,1600,controller.signal).catch(error=>error);
  try {
    await vi.waitFor(()=>expect(signals).toHaveLength(1));
    const foreground=screen.complete(placeholder);
    controller.abort(new DOMException('Pointer input','AbortError'));
    expect(signals[0].aborted).toBe(true);expect((await warm).name).toBe('AbortError');
    expect(await foreground).toContain('grainatlas-band:0');expect(signals).toHaveLength(2);expect(signals[1].aborted).toBe(false);
    expect(screen.sharpReady(0)).toBe(true);expect(screen.error).toBe('');
  }finally{screen.release();clearPrintPictureHistory();}
});

it('33 unrelated screen replies preserve the displayed page, plan and item identities',async()=>{
  const printTask=vi.fn(async(_job:number,_action:string,page=0)=>new TextEncoder().encode(JSON.stringify({svg:`<svg>page ${page}</svg>`,items:{sheet:page+1,svg:`<svg>items ${page}</svg>`},spot_page:{sheet:page+1,markers:[]}})));
  const result={pages:Array.from({length:33},(_,i)=>`<svg data-print-deferred-sheet="${i+1}"/>`),items:Array.from({length:33},(_,i)=>({sheet:i+1,svg:'<svg/>'})),plan:{params:{},strips:[],item_context:{spot_pages:[]}}} as any;
  const screen=new PrintScreen({printTask} as unknown as Core,1,()=>{},result);
  try {
    await screen.complete(result.pages[0]);const displayed=screen.display(result,0),sheet=screen.page(0);
    for(let i=1;i<33;i++){await screen.complete(result.pages[i],160);expect(screen.display(result,0)).toBe(displayed);}
    screen.updateItems({pages:[],items:[{...sheet!.items}]} as any);
    expect(screen.page(0)).toBe(sheet);expect(screen.display(result,0)).toBe(displayed);
    expect(displayed.pages[32]).toBe(result.pages[32]);expect(result.pages[0]).toContain('deferred');
  }finally{screen.release();}
});
it('next zoom decodes in idle without a visible swap, then publishes immediately on foreground demand',async()=>{
  clearPrintPictureHistory();
  const {core,printTask}=fixture(),result={pages:['grainatlas-band:0 grainatlas-frame:0'],plan:{params:{},strips:[],paper_mm:[100,100]}} as any;
  const screen=new PrintScreen(core,1,()=>{},result),changed=vi.fn();screen.subscribeImages(changed);
  try {
    await screen.complete(result.pages[0]);const first=screen.image('grainatlas-band:0');changed.mockClear();
    await screen.warmZoom(result.pages[0],3200,new AbortController().signal);
    expect(screen.zoomReady(result.pages[0])).toBe(true);expect(changed).not.toHaveBeenCalled();expect(screen.image('grainatlas-band:0')).toBe(first);
    const calls=printTask.mock.calls.length;await screen.ready(result.pages[0],3200);
    expect(printTask.mock.calls).toHaveLength(calls);expect(changed).toHaveBeenCalledTimes(2);expect(screen.image('grainatlas-band:0')).not.toBe(first);
  }finally{screen.release();clearPrintPictureHistory();}
});
it('source-resolution metadata is published with the decoded foreground pair',async()=>{
  const {core,printTask}=fixture(),result={pages:['grainatlas-band:0'],plan:{params:{},strips:[{area:'invented',bands:[{mosaic_rect_um:[0,0,10,10]}]}],paper_mm:[100,100],um_per_mm:1}} as any;
  const crops={request:()=>({needed_um_per_px:.1,source_um_per_px:1}),provider:{crop:async()=>({})},grains:()=>[]} as any;
  Object.assign(core,{printCropPictures:async()=>printTask(1,'sharp',0)});
  const screen=new PrintScreen(core,1,()=>{},result,'invented source limit',null,crops);
  try {
    await screen.complete(result.pages[0]);expect(screen.sourceResolution('grainatlas-band:0')).toBe(true);expect(screen.atSourceResolution(0)).toBe(true);
  }finally{screen.release();clearPrintPictureHistory();}
});

function sizedPair(width:number,height:number) {
  const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF1cAAAAASUVORK5CYII='),c=>c.charCodeAt(0));
  const v=new DataView(png.buffer);v.setUint32(16,width);v.setUint32(20,height);
  const bytes=new Uint8Array(4+png.length*2);new DataView(bytes.buffer).setUint32(0,png.length,true);bytes.set(png,4);bytes.set(png,4+png.length);return bytes;
}
function memoryMount() {
  const pages=Array.from({length:33},(_,i)=>`<svg data-print-deferred-sheet="${i+1}"/>`);
  const printTask=vi.fn(async(_job:number,action:string,page=0)=>{
    if(action==='screen')return new TextEncoder().encode(JSON.stringify({svg:`<svg>grainatlas-band:${page} grainatlas-frame:${page}</svg>`}));
    const pixels=action==='sharp'?1600:Number(action.split(':')[1]);return sizedPair(pixels,Math.ceil(pixels/2));
  });
  const result={pages,plan:{paper_mm:[297,210],um_per_mm:1,params:{},strips:pages.map((_,i)=>({area:`invented-${i}`,sample:'Invented',bands:[{mosaic_rect_um:[0,0,297,148.5]}]}))}} as any;
  return {pages,result,printTask,core:{printTask} as unknown as Core};
}
it('33 pages survive repeated zoom in/out/Fit and navigation in both directions with next-zoom and neighbour speculation',async()=>{
  clearPrintPictureHistory();const f=memoryMount(),screen=new PrintScreen(f.core,1,()=>{},f.result,'Invented memory stress');
  let held:NonNullable<ReturnType<PrintScreen['retain']>>[]=[];
  try {
    for(let pass=0;pass<2;pass++)for(const page of [...Array.from({length:33},(_,i)=>i),...Array.from({length:33},(_,i)=>32-i)]) {
      const svg=await screen.complete(f.pages[page]);held.forEach(releasePicture);held=[];
      expect(screen.sharpReady(page)).toBe(true);
      for(const kind of ['band','frame']){const p=screen.retain(`grainatlas-${kind}:${page}`);expect(p).toBeDefined();held.push(p!);}
      await screen.warmZoom(f.pages[page],3200,new AbortController().signal);
      for(const pixels of [3200,6400,3200,1600]) {
        await screen.ready(f.pages[page],pixels);
        expect(screen.resolved(f.pages[page],pixels)).toBe(svg);
        expect(screen.image(`grainatlas-band:${page}`)).toMatch(/^blob:/);
        expect(pictureResidentBytes()).toBeLessThanOrEqual(PRINT_PICTURE_BUDGET);
      }
      const neighbour=page===32?31:page+1;
      if(screen.canPrefetch)await screen.warm(f.pages[neighbour],1600,new AbortController().signal);
      expect(screen.error).toBe('');
    }
  }finally{held.forEach(releasePicture);screen.release();clearPrintPictureHistory();}
  expect(pictureResidentBytes()).toBe(0);
});
it('foreground pressure reclaims staged pictures from another retained screen before reducing the visible page',async()=>{
  clearPrintPictureHistory();const f=memoryMount(),idle=new PrintScreen(f.core,1,()=>{},f.result,'Invented idle'),visible=new PrintScreen(f.core,2,()=>{},f.result,'Invented visible');
  try {
    await idle.complete(f.pages[0]);await idle.warmZoom(f.pages[0],3200,new AbortController().signal);
    expect(idle.zoomReady(f.pages[0])).toBe(true);
    await visible.complete(f.pages[1],3200);await visible.complete(f.pages[2],3200);
    expect(visible.dimensions('grainatlas-band:2')).toEqual([3200,1600]);
    expect(idle.zoomReady(f.pages[0])).toBe(false);expect(visible.memoryLimited(2)).toBe(false);
    expect(pictureResidentBytes()).toBeLessThanOrEqual(PRINT_PICTURE_BUDGET);
  }finally{idle.release();visible.release();clearPrintPictureHistory();}
  expect(pictureResidentBytes()).toBe(0);
});
it('a single over-budget page completes at a fitting density and reports the preview limit without repeated jobs',async()=>{
  clearPrintPictureHistory();const f=memoryMount(),screen=new PrintScreen(f.core,1,()=>{},f.result);
  try {
    await screen.complete(f.pages[0],12800);
    expect(screen.resolved(f.pages[0],12800)).toBeDefined();expect(screen.sharpReady(0)).toBe(true);
    expect(screen.memoryLimited(0)).toBe(true);expect(screen.memoryResolution('grainatlas-band:0')).toBe(true);
    expect(screen.error).toBe('');expect(pictureResidentBytes()).toBeLessThanOrEqual(PRINT_PICTURE_BUDGET);
    const calls=f.printTask.mock.calls.length;await screen.ready(f.pages[0],12800);expect(f.printTask.mock.calls).toHaveLength(calls);
  }finally{screen.release();clearPrintPictureHistory();}
  expect(pictureResidentBytes()).toBe(0);
});
it('a page that fits decoded memory is kept at the requested density even when conservative prefetch estimates are larger',async()=>{
  clearPrintPictureHistory();const f=memoryMount();
  f.result.plan.strips.forEach((s:any)=>s.bands[0].mosaic_rect_um=[0,0,297,297]);
  const original=f.printTask.getMockImplementation()!;
  f.printTask.mockImplementation(async(job,action,page)=>action==='screen'?original(job,action,page):sizedPair(Number(action.split(':')[1])||1600,Number(action.split(':')[1])||1600));
  const screen=new PrintScreen(f.core,1,()=>{},f.result);
  try {
    // 81.92 MB for the pair fits the 96 MiB cap; its conservative speculation
    // estimate exceeds it. A foreground page must not be downgraded for that.
    await screen.complete(f.pages[0],3200);
    expect(screen.dimensions('grainatlas-band:0')).toEqual([3200,3200]);
    expect(screen.memoryLimited(0)).toBe(false);
    const before=f.printTask.mock.calls.length;
    await screen.warmZoom(f.pages[0],3200,new AbortController().signal);
    expect(f.printTask.mock.calls).toHaveLength(before);
  }finally{screen.release();clearPrintPictureHistory();}
});

it('a short-text resize updates the displayed selection box even when its painted SVG is identical',async()=>{
 const item={sheet:1,key:'invented',svg:'<svg><text>Invented</text></svg>',items:[{id:'added.1',w:30,h:10}]};
 const svg='<svg><text>Invented</text></svg>',source={pages:['initial'],items:[item],plan:{params:{},strips:[]}} as any;
 const printTask=vi.fn(async()=>new TextEncoder().encode(JSON.stringify({svg,items:item})));
 const screen=new PrintScreen({printTask} as unknown as Core,1,()=>{},source);
 try{
  await screen.complete('initial');const before=screen.page(0)!;
  const resized={...item,items:[{...item.items[0],w:42}]};
  screen.updateItems({...source,items:[resized]});
  expect(screen.page(0)?.svg).toBe(before.svg);expect(screen.page(0)?.items?.items[0].w).toBe(42);
  expect(screen.display({...source,items:[resized]},0).items?.[0].items[0].w).toBe(42);
  expect(printTask).toHaveBeenCalledOnce();
 }finally{screen.release();}
});

it('six area completions under the real page-cache budget cannot evict the visible Arrange frame',async()=>{
 const padding=' '.repeat(Math.floor(SCREEN_PAGE_BUDGET/8));
 const printTask=vi.fn(async(_job:number,_action:string,page=0)=>new TextEncoder().encode(JSON.stringify({svg:`<svg><text>Invented ${page}</text>${padding}</svg>`,items:{sheet:page+1,svg:'<svg/>'},spot_page:{sheet:page+1,markers:[]}})));
 const result={pages:Array.from({length:33},(_,i)=>`<svg data-print-deferred-sheet="${i+1}"/>`),plan:{params:{},strips:[],item_context:{spot_pages:[]}}} as any;
 const screen=new PrintScreen({printTask} as unknown as Core,1,()=>{},result);
 try{
  await screen.show(result.pages[0],0,33,()=>{});
  const displayed=screen.display(result,0),visible=screen.page(0);
  for(let area=1;area<=6;area++){
   await screen.complete(result.pages[area],160);
   expect(screen.page(0),`area ${area}: mounted frame stays cached`).toBe(visible);
   expect(screen.display(result,0),`area ${area}: no Arrange source/plan churn`).toBe(displayed);
   expect(screen.retainedBytes).toBeLessThanOrEqual(SCREEN_PAGE_BUDGET);
  }
 }finally{screen.release();}
});

it('metadata pressure that cannot fit both pages reports the limit and leaves the visible cache intact',async()=>{
 const padding=' '.repeat(Math.floor(SCREEN_PAGE_BUDGET*.3));
 const initial={pages:['current','next'],plan:{params:{},strips:[]}} as any;
 const core={printTask:async(_job:number,_action:string,page:number)=>new TextEncoder().encode(JSON.stringify({svg:`<svg><text>Invented ${page}</text>${padding}</svg>`}))} as unknown as Core;
 const screen=new PrintScreen(core,1,()=>{},initial);
 try{
  await screen.show(initial.pages[0],0,2,()=>{});const current=screen.page(0),bytes=screen.retainedBytes;
  await expect(screen.complete(initial.pages[1],160)).rejects.toThrow('displayed sheet exceed the print preview memory limit');
  expect(screen.page(0)).toBe(current);expect(screen.page(1)).toBeUndefined();expect(screen.retainedBytes).toBe(bytes);
 }finally{screen.release();}
});

it('an item edit accepted while an older screen reply is in flight never republishes the old layer',async()=>{
 let reply!:(bytes:Uint8Array)=>void;
 const layer=(text:string)=>({sheet:1,key:'invented',svg:`<svg><g data-page-item="added.1"><text>${text}</text></g></svg>`,items:[{id:'added.1',resolved:text}]});
 const old=layer('Old invented text'),next=layer('Invented current text');
 const frame=(items:typeof old)=>new TextEncoder().encode(JSON.stringify({svg:`<svg><rect width="10"/>${items.svg.slice(5,-6)}</svg>`,items}));
 const printTask=vi.fn().mockImplementationOnce(()=>new Promise<Uint8Array>(resolve=>reply=resolve)).mockResolvedValue(frame(next));
 const initial={pages:['initial'],items:[old],plan:{params:{},strips:[]}} as any;
 const screen=new PrintScreen({printTask} as unknown as Core,1,()=>{},initial);
 try{
  const pending=screen.complete(initial.pages[0]),waiter=screen.complete(initial.pages[0]);
  screen.updateItems({...initial,pages:['latest'],items:[next]});
  reply(frame(old));for(const svg of await Promise.all([pending,waiter]))expect(svg).toContain('Invented current text');
  expect(screen.page(0)?.items?.svg===next.svg,'late old item reply must be retired').toBe(true);
  expect(screen.page(0)?.svg).toContain('Invented current text');
 }finally{screen.release();}
});

it('an item edit accepted while a cached frame is sharpening returns the current layer to every waiter',async()=>{
 const layer=(text:string)=>({sheet:1,key:'invented',svg:`<svg><text>${text}</text></svg>`,items:[]});
 const old=layer('Old invented text'),next=layer('Invented current text');
 const initial={pages:['initial'],items:[old],plan:{params:{},strips:[]}} as any;
 const screen=new PrintScreen({printTask:async()=>new TextEncoder().encode(JSON.stringify({svg:old.svg,items:old}))} as unknown as Core,1,()=>{},initial);
 try{
  await screen.complete(initial.pages[0]);
  let decoded!:()=>void;
  screen.ready=()=>new Promise<void>(resolve=>decoded=resolve);
  const pending=screen.complete(initial.pages[0]);
  screen.updateItems({...initial,items:[next]});decoded();
  expect(await pending,'the completed SVG must agree with the current cached item layer').toContain('Invented current text');
 }finally{screen.release();}
});
