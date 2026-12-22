// Self-contained synthetic pixels; no fixture generation, cargo, or real images.
import { test, expect } from './mock-session';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { initSync, default_params } from '../src/lib/core/pkg/grainatlas.js';
import { mockImageServer, projectURL, projectId } from './support/image-edit';
import { distribution } from './support/perf';
import { viewerLaunchOptions, viewerRenderer, requireHardwareRenderer } from './support/viewer-renderer';
import type { Page } from '@playwright/test';

// Run with either --browser=chromium or --browser=webkit. No CDP-only capture.
test.use({ launchOptions: async ({browserName,launchOptions},use) => {
  await use(viewerLaunchOptions(launchOptions,browserName,process.platform));
} });
test.beforeAll(async () => {
  initSync({module:await readFile(new URL('../src/lib/core/pkg/grainatlas_bg.wasm',import.meta.url))});
});

const pageErrors = new WeakMap<Page, {name:string;message:string;stack?:string}[]>();
test.beforeEach(async ({page}) => {
  const errors: {name:string;message:string;stack?:string}[] = [];
  pageErrors.set(page,errors);
  page.on('pageerror',error=>errors.push({name:error.name,message:error.message,stack:error.stack}));
  await page.addInitScript(() => {
    const details: object[] = [];
    (window as any).__smoothErrors=details;
    window.addEventListener('error',e=>details.push({message:e.message,filename:e.filename,line:e.lineno,column:e.colno,
      name:e.error?.name,stack:e.error?.stack}));
    window.addEventListener('unhandledrejection',e=>details.push({rejection:String(e.reason),name:e.reason?.name,stack:e.reason?.stack}));
  });
});
test.afterEach(async ({page},testInfo) => {
  const errors=pageErrors.get(page)??[];
  if(errors.length) {
    const details=await page.evaluate(()=>(window as any).__smoothErrors??[]).catch(()=>[]);
    await testInfo.attach('page-error-details',{body:Buffer.from(JSON.stringify({errors,details},null,2)),contentType:'application/json'});
  }
  // A browser notice about layout timing, not an exception; everything else fails the test.
  expect(errors.filter((e: any) => e.message !== 'ResizeObserver loop completed with undelivered notifications.'),'Uncaught page errors, including errors with empty messages').toEqual([]);
});

async function syntheticBundle(page: Page) {
  // Generate pixels without starting and immediately tearing down the app's
  // wasm/tile workers. The fixture needs only an inert canvas document.
  await page.goto('about:blank');
  const generated = await page.evaluate(() => {
    const width=2048,height=1536,T=256;
    const full=document.createElement('canvas'); full.width=width;full.height=height;
    const ctx=full.getContext('2d')!, img=ctx.createImageData(width,height);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++) {
      // Fine diagonal texture, broad structures, and deterministic detail.
      const v=Math.round(118+28*Math.sin(x*.67+y*.31)+22*Math.cos(y*.53)+18*Math.sin(x*.031)*Math.cos(y*.043));
      const i=(y*width+x)*4;img.data.set([v,v,v,255],i);
    }
    ctx.putImageData(img,0,0);
    const files:{path:string;data:string}[]=[],levels:{z:number;w:number;h:number;cols:number;rows:number;scale:number}[]=[];
    for(let z=0,w=width,h=height;;z++,w=Math.ceil(w/2),h=Math.ceil(h/2)) {
      const level=document.createElement('canvas');level.width=w;level.height=h;
      level.getContext('2d')!.drawImage(full,0,0,w,h);
      const cols=Math.ceil(w/T),rows=Math.ceil(h/T);levels.push({z,w,h,cols,rows,scale:2**z});
      for(let row=0;row<rows;row++)for(let col=0;col<cols;col++) {
        const tile=document.createElement('canvas');tile.width=Math.min(T,w-col*T);tile.height=Math.min(T,h-row*T);
        tile.getContext('2d')!.drawImage(level,col*T,row*T,tile.width,tile.height,0,0,tile.width,tile.height);
        // PNG is lossless and supported by both engines; decoding sniffs bytes.
        files.push({path:`pyramid/a/${z}/${col}_${row}.webp`,data:tile.toDataURL('image/png').split(',')[1]});
      }
      if(cols===1&&rows===1)break;
    }
    return {width,height,levels,files};
  });
  const params=JSON.parse(default_params());
  params.tone={...params.tone,low_pct:0,high_pct:100,black:0,white:1,gamma:1,exposure:0,contrast:0};
  const mosaic={w:generated.width,h:generated.height,um_per_px:1,origin_um:[0,0],tile_size:256,format:'webp',sha256:'synthetic',
    levels:generated.levels.map(l=>({...l,level:l.z}))};
  const project={schema_version:1,uuid:projectId,name:'Synthetic smooth tone',created:'',
    package:{path:'',reader:'loose',name:'Synthetic',kind:'loose',meta:{}},upbdb:{mount_id:null},settings:{},
    areas:[{uuid:'30000000-0000-4000-8000-000000000001',id:'a',name:'Synthetic',sample:'Synthetic',pixel_size_nm:1000,
      stage_sign:[1,1],tiles:[],params,placement:null,photometric:null,mosaic,area_meta:{}}],
    grainatlas_ui:{grains:{a:[]},spots:[],labels:[],tone:{a:params.tone}}};
  const files=new Map(generated.files.map(f=>[f.path,Buffer.from(f.data,'base64')]));
  files.set('project.json',Buffer.from(JSON.stringify(project)));
  const atlas={format:'grainatlas-atlas',version:1,project_id:projectId,name:project.name,mount_id:null,opened_from:'loose',
    tile_size:256,tile_format:'webp',tile_encoding:'lossless',grainatlas_version:'synthetic',exported:'',
    package:{name:'Synthetic',path:'',nas_path:null,content_sha256:'',content_files:0},
    areas:[{id:'a',uuid:project.areas[0].uuid,name:'Synthetic',sample:'Synthetic',path:'pyramid/a',w:mosaic.w,h:mosaic.h,
      um_per_px:1,origin_um:[0,0],levels:generated.levels,grains:0,spots:0}],
    files:[...files].map(([path,b])=>({path,size:b.length,sha256:createHash('sha256').update(b).digest('hex')}))};
  files.set('atlas.json',Buffer.from(JSON.stringify(atlas)));
  return {saved:JSON.stringify(project),bundle:{atlas,files},syncOnSave:false};
}

async function installCapture(page: Page) {
  await page.addInitScript(() => {
    const w=window as any;
    w.__smooth={lut:[],frames:[],gaps:[],running:false};
    const proto=WebGL2RenderingContext.prototype, original=proto.texSubImage2D;
    proto.texSubImage2D=function(...args:any[]) {
      if(args[4]===256&&args[5]===1&&args[8]?.length===256)w.__smooth.lut=Array.from(args[8]);
      return Reflect.apply(original,this,args);
    } as typeof original;
    w.__smooth.sample=(save=false) => {
      const source=document.querySelector<HTMLCanvasElement>('[data-testid="tone-gpu-canvas"]')!;
      const copy=document.createElement('canvas');copy.width=source.width;copy.height=source.height;
      const ctx=copy.getContext('2d',{willReadFrequently:true})!;ctx.drawImage(source,0,0);
      const {data}=ctx.getImageData(0,0,copy.width,copy.height),pixels:number[]=[];
      // Patches throughout the mosaic catch individual tiles falling back, not
      // just a global mean. This pass intentionally excludes performance timing.
      for(let gy=1;gy<=6;gy++)for(let gx=1;gx<=8;gx++) {
        const x=Math.floor(copy.width*gx/9),y=Math.floor(copy.height*gy/7);
        for(let dy=0;dy<12;dy++)for(let dx=0;dx<12;dx++)pixels.push(data[((y+dy)*copy.width+x+dx)*4]);
      }
      // Fingerprint every RGBA byte as well as keeping explicit patch pixels;
      // no tile or edge can silently disappear outside the sampled patches.
      let a=2166136261,b=5381;
      for(let i=0;i<data.length;i++){a=Math.imul(a^data[i],16777619);b=Math.imul(b,33)^data[i];}
      const signature=`${copy.width}/${copy.height}/${a>>>0}/${b>>>0}`;
      return {lut:[...w.__smooth.lut],pixels,signature,png:save?copy.toDataURL('image/png'):''};
    };
  });
}

for(const control of ['exposure','contrast'] as const)test(`${control}: 60 drag frames retain settled detail and meet the frame budget`,async({page,browserName},testInfo)=>{
  test.setTimeout(240_000);
  const fixture=await syntheticBundle(page);
  await installCapture(page);
  const unexpected=await mockImageServer(page,fixture);
  await page.goto(projectURL);await page.getByTestId('edit-copy').click();await page.getByTestId('edit-image').click();
  await expect(page.getByTestId('tone-gpu-canvas')).toBeVisible();
  const renderer=await viewerRenderer(page,browserName);requireHardwareRenderer(browserName,renderer);
  await page.waitForLoadState('networkidle');
  // Await the initial full visible set, not merely the first overview frame.
  await expect.poll(()=>page.evaluate(()=>{
    const s=(window as any).__smooth, current=s.sample().signature;const same=current===s.last;s.last=current;return same;
  }),{intervals:[200,200,200]}).toBe(true);
  const steps=Array.from({length:60},(_,i)=>control==='exposure'?Math.round((-.4+i*.8/59)*100)/100:Math.round(-20+i*40/59));
  const slider=page.getByTestId(`tone-${control}`);
  // Correctness pass: capture immediately after each draw while pointer is held.
  const frames=await slider.evaluate(async(el,steps)=>{
    const s=(window as any).__smooth, input=el as HTMLInputElement;
    const frame=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
    const result:{value:number;lut:number[];pixels:number[];signature:string;png:string}[]=[];
    input.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:1}));
    for(const value of steps){input.value=String(value);input.dispatchEvent(new Event('input',{bubbles:true}));await frame();await frame();result.push({value,...s.sample(result.length%10===0)});}
    input.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1}));return result;
  },steps);
  expect(frames).toHaveLength(60);
  for(let i=0;i<frames.length;i+=10)await testInfo.attach(`drag-${i}`,{body:Buffer.from(frames[i].png.split(',')[1],'base64'),contentType:'image/png'});
  // Replay to settled references, keyed by the table actually displayed in each
  // captured frame (worker replies may trail the requested slider by a frame).
  const settled=new Map<string,{pixels:number[];signature:string}>();
  for(const value of [0,...steps]) {
    await slider.evaluate((el,value)=>{(el as HTMLInputElement).value=String(value);el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:1}));el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1}));},value);
    await page.waitForTimeout(160);
    const sample=await page.evaluate(()=>(window as any).__smooth.sample()) as typeof frames[number];
    settled.set(sample.lut.join(','),sample);
  }
  for(const [index,frame] of frames.entries()) {
    const reference=settled.get(frame.lut.join(','));expect(reference,`reference for frame ${index}`).toBeDefined();
    // Pixel equality is stronger than normalized gradient energy: no local
    // detail may disappear or recover while a tone is held.
    expect(frame.signature,`entire drag frame ${index} matches settled pixels`).toBe(reference!.signature);
    expect(frame.pixels,`drag frame ${index} equals settled image at its displayed tone`).toEqual(reference!.pixels);
  }
  // Timing pass: continuous rAF intervals, no readback/PNG encoding in this loop.
  const gaps=await slider.evaluate(async(el,steps)=>{
    const input=el as HTMLInputElement,gaps:number[]=[];let last=0,active=true;
    const measure=(now:number)=>{if(last)gaps.push(now-last);last=now;if(active)requestAnimationFrame(measure);};
    requestAnimationFrame(measure);
    input.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:1}));
    for(const value of steps){input.value=String(value);input.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(requestAnimationFrame);}
    input.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1}));active=false;return gaps.slice(2);
  },steps);
  const stats=distribution(gaps),budget=browserName==='webkit'?{p95:20,max:34}:{p95:17,max:34};
  await testInfo.attach('frame-times',{body:Buffer.from(JSON.stringify({renderer,stats,budget})),contentType:'application/json'});
  expect(stats.n).toBeGreaterThanOrEqual(55);expect(stats.p95!).toBeLessThanOrEqual(budget.p95);expect(stats.max!).toBeLessThanOrEqual(budget.max);
  expect(unexpected).toEqual([]);
});
