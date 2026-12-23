// Written for a supervisor run; never run by the screen implementer.
// pnpm exec playwright test -c playwright.perf.config.ts e2e/perf-interactions.spec.ts
// Self-contained invented 6-area / 2,200 x 32-point / 340-spot database mount.
import { test, expect } from './mock-session';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { initSync, default_params } from '../src/lib/core/pkg/grainatlas.js';
import { screenPerformanceMount } from '../src/lib/screen-performance-fixture';
import { mockImageServer, projectId, projectURL, server } from './support/image-edit';
import { distribution, report } from './support/perf';

// Force software rasterization; the product rejects slow software WebGL and
// must exercise its Canvas2D fallback. No hardware-renderer escape hatch.
test.use({ launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'] } });
test.beforeAll(async()=>initSync({module:await readFile(new URL('../src/lib/core/pkg/grainatlas_bg.wasm',import.meta.url))}));

async function bundle(page: Page) {
  const mount=screenPerformanceMount(),params=JSON.parse(default_params());
  const levels: {z:number;level:number;w:number;h:number;cols:number;rows:number;scale:number}[]=[];
  for(let z=0,w=13500,h=2000;;z++,w=Math.ceil(w/2),h=Math.ceil(h/2)){
    const cols=Math.ceil(w/256),rows=Math.ceil(h/256);levels.push({z,level:z,w,h,cols,rows,scale:2**z});if(cols===1&&rows===1)break;
  }
  const dimensions=[...new Set(levels.flatMap(l=>Array.from({length:l.cols*l.rows},(_,i)=>`${Math.min(256,l.w-(i%l.cols)*256)}/${Math.min(256,l.h-Math.floor(i/l.cols)*256)}`)))];
  await page.goto('about:blank');
  const pictures=await page.evaluate(dimensions=>Object.fromEntries(dimensions.map(size=>{
    const [w,h]=size.split('/').map(Number),c=document.createElement('canvas');c.width=w;c.height=h;
    const ctx=c.getContext('2d')!,image=ctx.createImageData(w,h);
    for(let i=0;i<w*h;i++){const v=(i*13+Math.floor(i/w)*7)%256;image.data.set([v,v,v,255],i*4);}
    ctx.putImageData(image,0,0);return [size,c.toDataURL('image/png').split(',')[1]];
  })),dimensions);
  const grainMap=Object.fromEntries(Object.entries(mount.grains).map(([id,gs],i)=>[i===0?'a':id,gs]));
  const idMap=new Map(Object.values(grainMap).flat().map((g,i)=>[g.id,`70000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`]));
  for(const g of Object.values(grainMap).flat())g.id=idMap.get(g.id)!;
  const spots=mount.elements.spots.map((s,i)=>({...s,id:`80000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,grain_id:idMap.get(s.grain_id!)!,area_id:s.area_id==='area-0'?'a':s.area_id,acquisition_ids:[`invented-measurement-${i}`]}));
  const areas=mount.areas.map((a,i)=>({uuid:`30000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,id:i===0?'a':a.id,name:`Invented ${i+1}`,sample:'invented',pixel_size_nm:1000,stage_sign:[1,1],tiles:[],params:structuredClone(params),placement:null,photometric:null,area_meta:{},mosaic:{w:13500,h:2000,um_per_px:1,origin_um:[0,0],tile_size:256,format:'webp',sha256:`invented-${i}`,levels}}));
  const project={schema_version:1,uuid:projectId,name:'Invented screen performance',created:'',package:{path:'',reader:'loose',name:'Invented',kind:'loose',meta:{}},upbdb:{mount_id:'20000000-0000-4000-8000-000000000001'},settings:{},areas,grainatlas_ui:{grains:grainMap,spots,labels:[],tone:Object.fromEntries(areas.map(a=>[a.id,a.params.tone]))}};
  const files=new Map<string,Buffer>();
  for(const area of areas)for(const l of levels)for(let row=0;row<l.rows;row++)for(let col=0;col<l.cols;col++)files.set(`pyramid/${area.id}/${l.z}/${col}_${row}.webp`,Buffer.from(pictures[`${Math.min(256,l.w-col*256)}/${Math.min(256,l.h-row*256)}`],'base64'));
  const saved=JSON.stringify(project);files.set('project.json',Buffer.from(saved));
  const atlas={format:'grainatlas-atlas',version:1,project_id:projectId,name:project.name,mount_id:project.upbdb.mount_id,opened_from:'loose',tile_size:256,tile_format:'webp',tile_encoding:'lossless',grainatlas_version:'invented',exported:'',package:{name:'Invented',path:'',nas_path:null,content_sha256:'',content_files:0},areas:areas.map(a=>({id:a.id,uuid:a.uuid,name:a.name,sample:a.sample,path:`pyramid/${a.id}`,w:13500,h:2000,um_per_px:1,origin_um:[0,0],levels,grains:grainMap[a.id].length,spots:spots.filter(s=>s.area_id===a.id).length})),files:[...files].map(([path,b])=>({path,size:b.length,sha256:createHash('sha256').update(b).digest('hex')}))};
  files.set('atlas.json',Buffer.from(JSON.stringify(atlas)));
  const unexpected=await mockImageServer(page,{saved,bundle:{atlas,files},syncOnSave:false});
  const grains=Object.entries(grainMap).flatMap(([area_id,gs])=>gs.map(g=>({...g,area_id,project_uuid:projectId})));
  await page.route(`${server}/v1/atlas/projects/${projectId}/elements`,route=>route.fulfill({headers:{'access-control-allow-origin':'*'},json:{grains,spots:spots.map(s=>({...s,project_uuid:projectId})),labels:[],mount_id:project.upbdb.mount_id,revision:1,hashes:{grains:'grains-1',spots:'spots-1',labels:'labels-1'},project_uuids:[projectId],current_project_uuid:projectId}}));
  return {project,unexpected};
}

async function instrument(page:Page) {
  await page.addInitScript(()=>{
    const w=window as any;
    const s=w.__screenPerf={active:false,started:0,input:null as number|null,response:null as number|null,dirty:false,frames:[] as number[],longTasks:[] as number[],last:0};
    for(const type of ['pointerdown','wheel','keydown','input','click'])document.addEventListener(type,()=>{if(s.active&&s.input===null){s.input=performance.now();s.dirty=false;}},{capture:true});
    new PerformanceObserver(list=>{if(s.active)for(const e of list.getEntries())s.longTasks.push(e.duration);}).observe({entryTypes:['longtask']});
    const dirty=()=>{if(s.active)s.dirty=true;};
    new MutationObserver(dirty).observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
    const draw=CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage=function(...args:any[]){const result=Reflect.apply(draw,this,args);dirty();return result;} as typeof draw;
    const frame=(now:number)=>{if(s.active){if(s.last)s.frames.push(now-s.last);s.last=now;if(s.input!==null&&s.response===null&&s.dirty)s.response=now-s.input;}requestAnimationFrame(frame);};
    requestAnimationFrame(frame);
  });
}
async function measure(page:Page,name:string,act:()=>Promise<unknown>) {
  await page.evaluate(()=>Object.assign((window as any).__screenPerf,{active:true,started:performance.now(),input:null,response:null,dirty:false,frames:[],longTasks:[],last:0}));
  await act();
  // Include deferred persistence, tile completion and camera settle in each trace.
  await page.waitForTimeout(750);
  const result=await page.evaluate(()=>{const s=(window as any).__screenPerf;s.active=false;return {firstResponseMs:s.response,frameMs:s.frames,longTasksMs:s.longTasks};});
  expect(result.firstResponseMs,`${name} produced a visible response`).not.toBeNull();
  return {name,timeToFirstResponseMs:result.firstResponseMs,longestTaskMs:Math.max(0,...result.longTasksMs),frames:distribution(result.frameMs),...result};
}
async function point(page:Page,p:number[]) {
  return page.getByTestId('canvas-um-space').evaluate((g:SVGGElement,p)=>{const m=g.getScreenCTM();if(!m)throw new Error('Missing canvas transform');const q=new DOMPoint(p[0],p[1]).matrixTransform(m);return {x:q.x,y:q.y};},p);
}
async function drag(page:Page,p:{x:number;y:number},button:'left'|'middle'='left') {
  await page.mouse.move(p.x,p.y);await page.mouse.down({button});await page.mouse.move(p.x+35,p.y+15,{steps:60});await page.mouse.up({button});
}
for(const rate of [1,4])test(`screen interactions at CPU ${rate}x with software GL`,async({page,context,browserName},testInfo)=>{
  test.skip(browserName!=='chromium','CDP CPU throttling requires Chromium');
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  const {project,unexpected}=await bundle(page);await instrument(page);
  const cdp=await context.newCDPSession(page);await cdp.send('Emulation.setCPUThrottlingRate',{rate});
  await page.goto(projectURL);await page.getByTestId('edit-copy').click();await expect(page.getByTestId('busy')).toHaveCount(0);
  // Load the current area's invented published pixels into the real worker so
  // the grain brush runs its real pixel algorithm as well as its pointer path.
  const nav=page.getByRole('navigation',{name:'Screens'});
  await nav.getByRole('button',{name:'Area',exact:true}).click();
  await expect(page.getByTestId('pixels-loading')).toHaveCount(0,{timeout:120000});
  await nav.getByRole('button',{name:'Canvas',exact:true}).click();
  await expect(page.getByTestId('busy')).toHaveCount(0);
  for(const dismiss of await page.getByRole('button',{name:'Dismiss',exact:true}).all())await dismiss.click();
  const layer=page.locator('details.layers');await layer.evaluate((d:HTMLDetailsElement)=>d.open=true);
  await page.getByLabel('info panel',{exact:true}).uncheck();await layer.evaluate((d:HTMLDetailsElement)=>d.open=false);
  const host=page.getByRole('application',{name:'Mosaic canvas'}),bounds=await host.boundingBox();if(!bounds)throw new Error('Missing canvas');
  const center={x:bounds.x+bounds.width*.5,y:bounds.y+bounds.height*.55},results=[];
  results.push(await measure(page,'pan',()=>drag(page,center,'middle')));
  results.push(await measure(page,'zoom',async()=>{await page.mouse.move(center.x,center.y);await page.mouse.wheel(0,-1600);}));
  await page.getByRole('button',{name:'Fit',exact:true}).first().click();
  const s=project.grainatlas_ui.spots[50];let p=await point(page,[s.x_um,s.y_um]);
  await page.mouse.move(p.x,p.y);await page.mouse.wheel(0,-1800);await page.waitForTimeout(400);
  await page.getByTestId('tool-select').click();p=await point(page,[s.x_um,s.y_um]);await page.mouse.click(p.x,p.y);
  results.push(await measure(page,'spot drag',()=>drag(page,p)));
  await page.keyboard.press('ControlOrMeta+z');
  const second=project.grainatlas_ui.spots[51],q=await point(page,[second.x_um,second.y_um]);await page.keyboard.down('Shift');await page.mouse.click(q.x,q.y);await page.keyboard.up('Shift');
  results.push(await measure(page,'multi-spot drag',()=>drag(page,p)));
  await page.keyboard.press('ControlOrMeta+z');await page.keyboard.press('Escape');
  await page.getByRole('tab',{name:/^Grains /}).click();
  // The table is virtualized: select by the visible canvas, preserving selection semantics.
  const grain=project.grainatlas_ui.grains.a[50];p=await point(page,grain.centroid_um);await page.mouse.click(p.x,p.y);
  await page.getByTestId('tool-edit-outline').click();const corner=await point(page,grain.polygon_um[0]);
  results.push(await measure(page,'vertex drag',()=>drag(page,corner)));
  results.push(await measure(page,'undo',()=>page.keyboard.press('ControlOrMeta+z')));
  await page.keyboard.press('b');
  await expect(page.getByTestId('tool-brush')).toBeEnabled();
  results.push(await measure(page,'brush',()=>drag(page,p)));
  await expect(page.getByTestId('busy')).toHaveCount(0,{timeout:120000});
  await page.keyboard.press('ControlOrMeta+z');
  await page.getByTestId('edit-image').click();
  await page.getByRole('button',{name:'Paint out',exact:true}).click();
  results.push(await measure(page,'mask brush',()=>drag(page,p)));
  const slider=page.getByTestId('tone-exposure');
  results.push(await measure(page,'tone slider',async()=>{await slider.focus();for(let i=0;i<30;i++)await page.keyboard.press('ArrowRight');}));
  await page.getByTestId('canvas-view').click();
  await page.getByRole('tab',{name:/^Spots /}).click();
  results.push(await measure(page,'grain table',()=>page.getByRole('tab',{name:/^Grains /}).click()));
  await page.getByTestId('tool-select').click();p=await point(page,grain.centroid_um);await page.mouse.click(p.x,p.y);
  results.push(await measure(page,'grain edit',async()=>{await page.getByTestId('tool-edit-outline').click();await drag(page,await point(page,grain.polygon_um[1]));}));
  results.push(await measure(page,'area switch',()=>page.getByRole('combobox',{name:'Area',exact:true}).selectOption('area-1')));
  await expect(page.locator('[data-testid="tone-gpu-canvas"]')).toHaveCount(0);
  const record={rate,renderer:'Canvas2D; software GL launch flags',mount:{areas:6,grains:2200,vertices:32,spots:340,mosaic:[13500,2000]},method:'Time to first input-caused DOM/canvas publication observed on the next animation frame; longtask observer and continuous frame intervals include 750 ms refinement/persistence after each action.',results};
  await testInfo.attach('screen-interactions',{body:Buffer.from(JSON.stringify(record,null,2)),contentType:'application/json'});
  await report(`interactions-cpu-${rate}`,record);
  expect(unexpected).toEqual([]);expect(errors).toEqual([]);
  // Strict product target is unchanged at both rates. Frame distributions are
  // reported separately because browser scheduling includes display cadence.
  for(const result of results){expect(result.longestTaskMs,result.name).toBeLessThanOrEqual(50);expect(result.timeToFirstResponseMs!,result.name).toBeLessThanOrEqual(50);}
});
