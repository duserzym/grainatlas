// Synthetic raw tiles only. Run by the supervisor; this task does not bind a port.
import { test, expect } from './mock-session';
import type { Page } from '@playwright/test';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { lightingFiles, oldLightingProject } from './support/lighting-fixture.mjs';
import { areaTuningFiles, areaTuningSegment } from './support/area-tuning-fixture.mjs';
import { execFileSync } from 'node:child_process';
import { mockImageServer, projectURL, generated, root as fixtureRoot } from './support/image-edit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const directory=path.join(root,'target/area-tuning-synthetic');
const lightingDirectory=path.join(root,'target/lighting-update-synthetic');
const lightingProject=path.join(root,'target/lighting-update-synthetic.gaproj');
test.beforeAll(async()=>{
  const area=path.join(directory,'a');await mkdir(area,{recursive:true});
  for(const [name,bytes] of areaTuningFiles())await writeFile(path.join(directory,name),bytes);
  await mkdir(path.join(lightingDirectory,'a'),{recursive:true});
  for(const [name,bytes]of lightingFiles())await writeFile(path.join(lightingDirectory,name),bytes);
  const wasm=await import('../src/lib/core/pkg/grainatlas.js');
  await wasm.default({module_or_path:await readFile(path.join(root,'ui/src/lib/core/pkg/grainatlas_bg.wasm'))});
  const fixture=oldLightingProject(wasm.Session,wasm.default_params);
  await writeFile(lightingProject,JSON.stringify(fixture.project));fixture.s.free();
  execFileSync('cargo',['run','-p','grainatlas-core','--example','print_edit_bundle'],{cwd:fixtureRoot,stdio:'pipe'});
});
async function pixels(page:Page) {
  return page.locator('.area .viewer > canvas').evaluateAll(nodes=>{
    const source=nodes.find(n=>getComputedStyle(n).display!=='none') as HTMLCanvasElement|undefined;
    if(!source)return '';
    const c=document.createElement('canvas');c.width=120;c.height=80;c.getContext('2d')!.drawImage(source,0,0,120,80);
    return c.toDataURL();
  });
}
async function settledPixels(page:Page) {
  let last='';
  await expect.poll(async()=>{const next=await pixels(page),same=!!next&&next===last;last=next;return same;},{intervals:[250]}).toBe(true);
  return last;
}
async function slider(page:Page,id:string,value:number) {
  await page.getByTestId(id).evaluate((node:HTMLInputElement,v)=>{
    node.value=String(v);node.dispatchEvent(new Event('input',{bubbles:true}));
  },value);
}
async function idle(page:Page) {
  await expect(page.getByTestId('area-view')).toHaveAttribute('data-live','idle');
  await expect(page.getByTestId('area-tuning-busy')).toHaveCount(0);
}
async function configureGrains(page:Page, empty=false, thresholdValue=areaTuningSegment.threshold) {
  await page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Canvas',exact:true}).click();
  await page.getByRole('tab',{name:/^Grains /}).click();
  await page.getByText('Segmentation',{exact:true}).click();
  for(const [label,key] of [['flag exposure-step tile blocks','flag_blocks'],['flag tile-seam slivers (and cut seam lines)','flag_slivers'],['flag epoxy bubbles and their halos','flag_bubbles'],['flag specks','flag_specks']] as const) {
    await page.getByLabel(label,{exact:true}).setChecked(areaTuningSegment[key]);
  }
  const threshold=page.getByLabel('Fixed threshold (0–1, empty = automatic)',{exact:true});
  if(empty) {
    await threshold.fill('1');await page.getByTestId('find-grains').click();
    await expect(page.getByTestId('busy')).toHaveCount(0);
  }
  await threshold.fill(String(thresholdValue));
  if(!empty) {
    await page.getByTestId('find-grains').click();await expect(page.getByTestId('busy')).toHaveCount(0);
  }
  await page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Area',exact:true}).click();
}
async function grainControlsChangePixels(page:Page) {
  await expect(page.getByTestId('grain-norm')).toBeEnabled();
  for(const change of [
    ()=>page.getByTestId('grain-norm').check(),()=>slider(page,'grain-norm-strength',1),
    ()=>page.getByTestId('grain-norm-reference').selectOption({index:1}),
    ()=>page.getByTestId('grain-norm-feather').fill('20'),()=>slider(page,'grain-norm-strength',.25),
  ]) {
    const before=await pixels(page);await change();
    await expect(page.getByTestId('area-view')).toHaveAttribute('data-live','busy');await idle(page);
    await expect.poll(()=>pixels(page)).not.toBe(before);
  }
  await page.getByTestId('grain-norm-strength').evaluate((node:HTMLInputElement)=>{
    for(let i=0;i<40;i++){node.value=String(i/40);node.dispatchEvent(new Event('input',{bubbles:true}));}
    node.value='0.7';node.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await expect(page.getByTestId('area-view')).toHaveAttribute('data-live','busy');await idle(page);
  const last=await pixels(page);await slider(page,'grain-norm-strength',.2);await idle(page);
  await expect.poll(()=>pixels(page)).not.toBe(last);
  await slider(page,'grain-norm-strength',.7);await idle(page);await expect.poll(()=>pixels(page)).toBe(last);
}
for(const canvas2d of [false,true])test(`Area tuning reaches real pixels and latest drag wins (${canvas2d?'2D':'GPU'})`,async({page})=>{
  await page.setViewportSize({width:1280,height:800});
  await page.addInitScript(force=>{
    (window as any).__GRAINATLAS_CANVAS2D__=force;
    (window as any).__tuneRequests=[];
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      postMessage(message:any,options?:any) {
        if(['preview','recompute','toneLut'].includes(message.op)) (window as any).__tuneRequests.push(structuredClone(message));
        super.postMessage(message,options);
      }
    };
  },canvas2d);
  await page.goto('/');await page.getByTestId('package-input').setInputFiles(directory);
  await page.getByTestId('stitch').click();await expect(page.getByTestId('stitch')).toHaveText('Re-stitch');
  await expect(page.getByTestId('busy')).toHaveCount(0);
  await configureGrains(page);
  await expect(page.locator('.area .viewer > canvas')).toHaveCount(1);
  await page.getByTestId('tone-more').click();await idle(page);
  for(const [id,value] of [['tone-exposure',.7],['tone-contrast',40],['tone-highlights',-70],['tone-shadows',70],['tone-whites',-50],['tone-blacks',30]] as const) {
    const before=await pixels(page);await slider(page,id,value);await expect.poll(()=>pixels(page)).not.toBe(before);
  }
  for(const [id,value] of [['tone-black-input','0.07'],['tone-white-input','0.9'],['tone-gamma-input','1.4']] as const) {
    const before=await pixels(page);await page.getByTestId(id).fill(value);await expect.poll(()=>pixels(page)).not.toBe(before);
  }
  let before=await pixels(page);await page.getByTestId('tone-invert').check();await expect.poll(()=>pixels(page)).not.toBe(before);
  await page.getByTestId('tone-invert').uncheck();
  // Base operations use the same real worker and pyramid as sheet/print images.
  for(const [id,value] of [['low-pct','45'],['high-pct','96']] as const) {
    before=await pixels(page);await page.getByTestId(id).fill(value);
    await expect(page.getByTestId('area-view')).toHaveAttribute('data-live','busy');await idle(page);
    await expect.poll(()=>pixels(page)).not.toBe(before);
  }
  before=await pixels(page);await page.getByTestId('clahe').check();await idle(page);await expect.poll(()=>pixels(page)).not.toBe(before);
  for(const [id,value] of [['clahe-tile','128'],['clahe-clip','4']] as const) {
    before=await pixels(page);await page.getByTestId(id).fill(value);await idle(page);await expect.poll(()=>pixels(page)).not.toBe(before);
  }
  await page.getByTestId('clahe-clip').evaluate((node:HTMLInputElement)=>{
    for(let i=0;i<30;i++) {node.value=String(1+i/10);node.dispatchEvent(new Event('input',{bubbles:true}));}
    node.value='3.25';node.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await expect(page.getByTestId('area-view')).toHaveAttribute('data-live','busy');await idle(page);
  await expect.poll(()=>page.evaluate(()=>{
    const requests=(window as any).__tuneRequests.filter((m:any)=>m.op==='recompute');
    return requests.at(-1)?.args.params.tone.clahe_clip;
  })).toBe(3.25);
  // The canvas paints a frame after the area reports idle; take the settled picture.
  const processedLast=await settledPixels(page);
  await page.getByTestId('clahe-clip').fill('5');await expect(page.getByTestId('area-view')).toHaveAttribute('data-live','busy');await idle(page);
  await page.getByTestId('clahe-clip').fill('3.25');await expect(page.getByTestId('area-view')).toHaveAttribute('data-live','busy');await idle(page);
  await expect.poll(()=>pixels(page)).toBe(processedLast);
  // Safety may deliberately retain plain pixels. Verify every raw control reaches the
  // core, and any unchanged image has the explicit safety explanation instead of silence.
  for(const [id,change,key,value] of [
    ['gain-model',()=>page.getByTestId('gain-model').selectOption('gain'),'photometric.model','gain'],
    ['edge-steps',()=>page.getByTestId('edge-steps').uncheck(),'photometric.background_params.edge_steps',false],
    ['blend-mode',()=>page.getByTestId('blend-mode').selectOption('feather'),'blend.mode','feather'],
    ['background',()=>page.getByTestId('background').uncheck(),'photometric.background',false],
  ] as const) {
    before=await pixels(page);await change();await idle(page);
    await expect.poll(()=>page.evaluate(({key,value})=>{
      const parts=key.split('.');return (window as any).__tuneRequests.some((m:any)=>m.op==='recompute'&&parts.reduce((p:any,k:string)=>p?.[k],m.args.params)===value);
    },{key,value})).toBe(true);
    if(await pixels(page)===before)await expect(page.locator('.area .stats').getByText(/Plain stitching/)).toBeVisible();
    await expect(page.getByTestId(id)).toBeEnabled();
  }
  await expect(page.getByTestId('edge-steps')).toBeDisabled();
  await expect(page.getByTestId('grain-norm')).toBeEnabled();
  before=await pixels(page);await page.getByTestId('grain-norm').check();
  await expect(page.getByTestId('area-view')).toHaveAttribute('data-live','busy');await idle(page);
  await expect.poll(()=>pixels(page)).not.toBe(before);
  before=await pixels(page);await slider(page,'grain-norm-strength',.35);
  await expect(page.getByTestId('area-view')).toHaveAttribute('data-live','busy');await idle(page);
  await expect.poll(()=>pixels(page)).not.toBe(before);
  for(const change of [()=>page.getByTestId('grain-norm-feather').fill('80'),()=>page.getByTestId('grain-norm-reference').selectOption({index:1})]) {
    before=await pixels(page);await change();await expect(page.getByTestId('area-view')).toHaveAttribute('data-live','busy');await idle(page);
    await expect.poll(()=>pixels(page)).not.toBe(before);
  }
  // A drag's last value must equal a fresh independent render of that same value.
  for(let i=0;i<30;i++)await slider(page,'tone-exposure',i/30);
  await slider(page,'tone-exposure',.45);await idle(page);
  await expect(page.getByTestId('tone-exposure')).toHaveValue('0.45');
  let last='';await expect.poll(async()=>{const next=await pixels(page);const same=!!last&&next===last;last=next;return same;}).toBe(true);await slider(page,'tone-exposure',-.5);await expect.poll(()=>pixels(page)).not.toBe(last);
  await slider(page,'tone-exposure',.45);await expect.poll(()=>pixels(page)).toBe(last);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight)).toBe(true);
});


test('published pixels allow live tone while unavailable raw controls explain why they are disabled',async({page})=>{
  const project=JSON.parse(await readFile(path.join(generated,'project.json'),'utf8'));
  // A smaller synthetic mask samples a different median/spread from the procedural zoning.
  const grain=project.grainatlas_ui.grains.a[0], [x,y]=grain.polygon_um[0];
  grain.polygon_um=[[x,y],[x+16,y],[x+16,y+16],[x,y+16]];grain.bbox_um=[x,y,x+16,y+16];
  await mockImageServer(page,{syncOnSave:false,saved:JSON.stringify(project)});await page.goto(projectURL);await page.getByTestId('edit-copy').click();
  await page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Area',exact:true}).click();
  await expect(page.getByTestId('raw-tuning-reason')).toHaveText('Lighting and blending need the raw package.');
  for(const id of ['gain-model','background','edge-steps','blend-mode'])await expect(page.getByTestId(id)).toBeDisabled();
  const before=await pixels(page);await slider(page,'tone-exposure',.8);await expect.poll(()=>pixels(page)).not.toBe(before);
  await grainControlsChangePixels(page);
});

for(const published of [false,true])test(`Area explains missing grains and finds them without leaving the screen (${published?'published':'raw'})`,async({page})=>{
  if(published) {
    await mockImageServer(page,{syncOnSave:false});await page.goto(projectURL);await page.getByTestId('edit-copy').click();
    // Area loads the published pixel source; Canvas View deliberately stays tile-only.
    await page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Area',exact:true}).click();
    await expect(page.getByTestId('tone-exposure')).toBeEnabled();
  } else {
    await page.goto('/');await page.getByTestId('package-input').setInputFiles(directory);
    await page.getByTestId('stitch').click();await expect(page.getByTestId('stitch')).toHaveText('Re-stitch');
    await expect(page.getByTestId('busy')).toHaveCount(0);
  }
  // The published fixture has gray 35 epoxy; .08 would segment the background too.
  await configureGrains(page,true,published ? .3 : areaTuningSegment.threshold);
  await expect(page.getByTestId('grain-norm')).toBeDisabled();
  await expect(page.getByTestId('grain-norm-reason')).toContainText('Find at least two grains');
  await page.getByTestId('grain-norm-find').click();await expect(page.getByTestId('busy')).toHaveCount(0);
  await expect(page.getByTestId('area-view')).toBeVisible();
  await expect(page.getByTestId('grain-norm')).toBeEnabled();
  const before=await pixels(page);await page.getByTestId('grain-norm').check();await idle(page);
  await expect.poll(()=>pixels(page)).not.toBe(before);
});

test('one-click lighting update keeps the saved frame and tone and Undo restores the old image',async({page})=>{
  await page.setViewportSize({width:1280,height:800});
  await page.addInitScript(()=>{
    (window as any).__lightingOps=[];(window as any).__lightingProjects=[];
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      projectRequests=new Set<number>();
      constructor(url:string|URL,options?:WorkerOptions){super(url,options);this.addEventListener('message',event=>{
        if(this.projectRequests.has(event.data.id)&&event.data.ok)(window as any).__lightingProjects.push(JSON.parse(event.data.value));
      });}
      postMessage(message:any,options?:any){
        (window as any).__lightingOps.push(structuredClone(message));
        if(message.op==='projectJson')this.projectRequests.add(message.id);
        super.postMessage(message,options);
      }
    };
  });
  await page.goto('/');await page.getByTestId('package-input').setInputFiles(lightingDirectory);
  await expect(page.getByTestId('busy')).toHaveCount(0);
  // The project file is chosen on the Open screen; the package stays loaded.
  await page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Open',exact:true}).click();
  await page.getByTestId('project-input').setInputFiles(lightingProject);
  await expect(page.getByTestId('canvas-toolbar')).toBeVisible();
  await expect(page.getByTestId('busy')).toHaveCount(0);
  await page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Area',exact:true}).click();
  await expect(page.getByTestId('lighting-update-notice')).toContainText('This image uses the older lighting correction, which can leave a line across grains.');
  await expect(page.getByTestId('update-all-lighting')).toHaveText('Update all 1 image');
  let old='';await expect.poll(async()=>{const next=await pixels(page);const stable=!!old&&old===next;old=next;return stable;}).toBe(true);
  const before=await page.evaluate(()=>(window as any).__lightingProjects.at(-1));
  const count=await page.evaluate(()=>(window as any).__lightingOps.length);
  await page.getByTestId('update-lighting').click();
  await expect(page.getByTestId('busy')).toHaveCount(0);await expect(page.getByTestId('lighting-update-notice')).toHaveCount(0);
  await expect.poll(()=>pixels(page)).not.toBe(old);
  const after=await page.evaluate(()=>(window as any).__lightingProjects.at(-1));
  expect(after.areas[0].placement).toEqual(before.areas[0].placement);
  expect(after.areas[0].tiles).toEqual(before.areas[0].tiles);
  expect(after.areas[0].mosaic.origin_um).toEqual(before.areas[0].mosaic.origin_um);
  expect(after.areas[0].params.tone).toEqual(before.areas[0].params.tone);
  expect(after.areas[0].params.photometric.model).toBe('none');
  expect(await page.evaluate(start=>(window as any).__lightingOps.slice(start).some((m:any)=>m.op==='stitch'),count)).toBe(false);
  await page.getByRole('button',{name:'Undo',exact:true}).click();await idle(page);
  await expect(page.getByTestId('lighting-update-notice')).toBeVisible();await expect.poll(()=>pixels(page)).toBe(old);
  await page.getByRole('button',{name:'Dismiss lighting notice'}).click();
  await expect(page.getByTestId('lighting-update-notice')).toHaveCount(0);
  await page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Canvas',exact:true}).click();
  await page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Area',exact:true}).click();
  await expect(page.getByTestId('lighting-update-notice')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight)).toBe(true);
});
