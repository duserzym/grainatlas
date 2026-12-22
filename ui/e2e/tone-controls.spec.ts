// Invented images only. Run against the preview server; no real package is needed.
import { test, expect } from './mock-session';
import type { Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { root, mockImageServer, projectURL, saveImageProject, type SavedFixture } from './support/image-edit';

test.beforeAll(()=>execFileSync('cargo',['run','-p','grainatlas-core','--example','print_edit_bundle'],{cwd:root,stdio:'pipe'}));
async function screen(page:Page,name:string){await page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name,exact:true}).click();}
async function range(page:Page,id:string,value:number){await page.getByTestId(id).evaluate((input:HTMLInputElement,v)=>{input.value=String(v);input.dispatchEvent(new Event('input',{bubbles:true}));},value);}
async function pixels(page:Page){return page.locator('.viewer > canvas').evaluateAll(nodes=>{
  const source=nodes.find(node=>getComputedStyle(node).display!=='none') as HTMLCanvasElement;
  if(!source)return '';
  const copy=document.createElement('canvas');copy.width=128;copy.height=80;const ctx=copy.getContext('2d')!;ctx.drawImage(source,0,0,128,80);return copy.toDataURL();
});}
async function neutralPixels(page:Page){return page.locator('.viewer').evaluate(viewer=>{
  const source=Array.from(viewer.querySelectorAll('canvas')).find(n=>getComputedStyle(n).display!=='none')!;
  const transform=viewer.querySelector<SVGGElement>('.overlay-layer svg > g')?.getScreenCTM();
  if(!transform||!source.width||!source.height)return '';
  const rect=source.getBoundingClientRect(),sx=source.width/rect.width,sy=source.height/rect.height;
  const point=(x:number,y:number)=>{const p=new DOMPoint(x,y).matrixTransform(transform);return {x:(p.x-rect.left)*sx,y:(p.y-rect.top)*sy};};
  const a=point(0,0),b=point(1600,2400);
  const full=document.createElement('canvas');full.width=source.width;full.height=source.height;
  const ctx=full.getContext('2d')!;ctx.drawImage(source,0,0);
  const data=ctx.getImageData(0,0,full.width,full.height).data;
  // This invented fixture is an opaque rectangle, min 35, with grains only at x<1040.
  // Check the whole interior so a few loaded tiles or edge colors cannot pass.
  if(b.x-a.x<10||b.y-a.y<10)return '';
  for(let y=Math.max(0,Math.ceil(a.y)+2);y<Math.min(full.height,Math.floor(b.y)-2);y++)
    for(let x=Math.max(0,Math.ceil(a.x)+2);x<Math.min(full.width,Math.floor(b.x)-2);x++){
      const i=(y*full.width+x)*4;
      if(data[i]<35||data[i]!==data[i+1]||data[i]!==data[i+2]||data[i+3]!==255)return '';
    }
  const p=point(1400,2200),i=(Math.floor(p.y)*full.width+Math.floor(p.x))*4;
  if(data[i]!==35)return ''; // Reject a stale gamma/LUT frame as well as missing tiles.
  const copy=document.createElement('canvas');copy.width=128;copy.height=80;
  copy.getContext('2d')!.drawImage(source,0,0,128,80);return copy.toDataURL();
});}
async function settledPixels(page:Page,read=pixels){
  let previous='',stable=0;
  await expect.poll(async()=>{
    const current=await read(page);
    stable=current&&current===previous?stable+1:0;previous=current;
    return stable;
  },{intervals:[100]}).toBeGreaterThanOrEqual(2);
  return previous;
}
async function shots(page:Page,state:string){
  if(process.env.SCREENSHOTS!=='1')return;
  const dir=path.join(root,'ui/test-results/tone-shots');await mkdir(dir,{recursive:true});
  for(const size of [{width:1280,height:800},{width:1440,height:900}]){
    await page.setViewportSize(size);
    await expect(page.getByTestId('tone-exposure')).toBeInViewport();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight)).toBe(true);
    await page.screenshot({path:path.join(dir,`${state}-${size.width}x${size.height}.png`)});
  }
}
for(const fallback of [false,true])test(`shared tone, Levels, persistence and pixels (${fallback?'Canvas2D':'WebGL2 preferred'})`,async({page})=>{
  await page.addInitScript(force=>{(window as any).__GRAINATLAS_CANVAS2D__=force;},fallback);
  const fixture:SavedFixture={syncOnSave:false};const unexpected=await mockImageServer(page,fixture);
  await page.goto(projectURL);await expect(page.getByTestId('edit-copy')).toHaveText('Edit');await page.getByTestId('edit-copy').click();
  await screen(page,'Area');
  await expect(page.locator('.viewer > canvas')).toHaveCount(1);
  if (fallback) await expect(page.getByTestId('tone-gpu-canvas')).toHaveCount(0);
  else await expect(page.getByTestId('tone-gpu-canvas')).toBeVisible();
  await expect(page.getByTestId('tone-more')).toHaveAttribute('aria-expanded','false');
  await expect(page.getByTestId('tone-highlights')).toHaveCount(0);await expect(page.getByTestId('levels-gamma')).toBeVisible();
  await shots(page,`area-collapsed-${fallback?'2d':'gpu'}`);
  await page.getByTestId('tone-more').click();await expect(page.getByTestId('tone-highlights')).toBeVisible();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('grainatlas.layout')||'{}').toneMore)).toBe(true);
  await page.getByTestId('tone-more').click();
  await expect(page.getByTestId('tone-more')).toHaveAttribute('aria-expanded','false');
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('grainatlas.layout')||'{}').toneMore)).toBe(false);
  await page.getByTestId('tone-more').click();
  await expect(page.getByTestId('tone-highlights')).toBeVisible();
  if(fallback)await expect(page.getByTestId('tone-show-clipping')).toHaveCount(0);
  await shots(page,`area-expanded-${fallback?'2d':'gpu'}`);
  const initial=await settledPixels(page,neutralPixels);
  const handle=page.getByTestId('levels-gamma');await handle.hover();await expect(handle).toBeInViewport();
  const box=await handle.boundingBox();expect(box).not.toBeNull();
  await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height/2);await page.mouse.down();await page.mouse.move(box!.x+box!.width/2-25,box!.y+box!.height/2,{steps:8});await page.mouse.up();
  await expect(page.getByTestId('tone-gamma-input')).not.toHaveValue('1');
  await handle.focus();await page.keyboard.press('ArrowLeft');
  await handle.dblclick();await expect(page.getByTestId('tone-gamma-input')).toHaveValue('1');
  await expect(page.getByTestId('levels-gamma')).toHaveAttribute('aria-valuenow','1');
  await expect(page.getByTestId('levels-black')).toHaveAttribute('aria-valuenow','0');
  await expect(page.getByTestId('levels-white')).toHaveAttribute('aria-valuenow','1');
  // The numeric reset precedes the worker reply and image paint. Wait for both.
  await expect.poll(()=>pixels(page)).toBe(initial);
  await range(page,'tone-exposure',.8);
  await expect.poll(()=>pixels(page)).not.toBe(initial);const exposed=await settledPixels(page);
  await page.getByTestId('tone-invert').check();await expect.poll(()=>pixels(page)).not.toBe(exposed);
  const adjusted=await settledPixels(page);
  await page.getByTestId('before-after').click();await expect.poll(()=>pixels(page)).toBe(initial);
  await page.getByTestId('before-after').click();await expect.poll(()=>pixels(page)).toBe(adjusted);
  await page.getByTestId('before-after').click();await expect.poll(()=>pixels(page)).toBe(initial);
  await range(page,'tone-exposure',.7);await expect(page.getByTestId('before-after')).toHaveAttribute('aria-pressed','false');
  await expect.poll(()=>pixels(page)).not.toBe(initial);
  await range(page,'tone-exposure',.8);await expect.poll(()=>pixels(page)).toBe(adjusted);
  if(!fallback){
    // Force clipping in the large dark background; the overlay must also bypass Before.
    await page.getByTestId('tone-black-input').fill('0.3');
    const unclipped=await settledPixels(page);
    await page.getByTestId('tone-show-clipping').check();
    await expect.poll(()=>pixels(page)).not.toBe(unclipped);const clipped=await settledPixels(page);
    await page.getByTestId('before-after').click();await expect.poll(()=>pixels(page)).toBe(initial);
    await expect(page.getByTestId('tone-show-clipping')).toBeChecked();
    await page.getByTestId('before-after').click();await expect.poll(()=>pixels(page)).toBe(clipped);
    await page.getByTestId('tone-show-clipping').uncheck();
    await page.getByTestId('tone-black-input').fill('0');await expect.poll(()=>pixels(page)).toBe(adjusted);
  }
  const saved=JSON.parse(await saveImageProject(page));
  // Published images retain the original record and bind display changes to its hash.
  expect(saved.grainatlas_ui.bundle_tone.a.display).toMatchObject({exposure:.8,invert:true});
  await screen(page,'Canvas');await page.getByTestId('edit-image').click();await expect(page.getByTestId('tone-exposure')).toHaveValue('0.8');await expect(page.getByTestId('tone-invert')).toBeChecked();
  await shots(page,`canvas-edit-${fallback?'2d':'gpu'}`);
  // Each pointer drag is one history transaction, even with several input events.
  const slider=page.getByTestId('tone-contrast'),s=await slider.boundingBox();await page.mouse.move(s!.x+s!.width/2,s!.y+s!.height/2);await page.mouse.down();await page.mouse.move(s!.x+s!.width*.7,s!.y+s!.height/2,{steps:12});await page.mouse.up();
  await page.getByTestId('image-edit-footer').getByRole('button',{name:'Undo',exact:true}).click();await expect(slider).toHaveValue('0');
  await page.getByTestId('image-edit-footer').getByRole('button',{name:'Redo',exact:true}).click();await expect(slider).not.toHaveValue('0');
  fixture.saved=JSON.stringify(saved);
  await page.goto(projectURL);await expect(page.getByTestId('edit-copy')).toHaveText('Edit');await page.getByTestId('edit-copy').click();await page.getByTestId('edit-image').click();
  await expect(page.getByTestId('tone-more')).toHaveAttribute('aria-expanded','true');
  await page.getByTestId('tone-more').click();
  await expect(page.getByTestId('tone-more')).toHaveAttribute('aria-expanded','false');
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('grainatlas.layout')||'{}').toneMore)).toBe(false);
  await page.getByTestId('tone-more').click();
  await expect(page.getByTestId('tone-more')).toHaveAttribute('aria-expanded','true');
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('grainatlas.layout')||'{}').toneMore)).toBe(true);
  await expect(page.getByTestId('tone-exposure')).toHaveValue('0.8');await expect(page.getByTestId('tone-invert')).toBeChecked();
  await page.getByTestId('reset-tone').click();await expect(page.getByTestId('tone-exposure')).toHaveValue('0');await expect(page.getByTestId('tone-invert')).not.toBeChecked();
  expect(unexpected).toEqual([]);
});

test('GPU context loss exposes the working fallback',async({page})=>{
  await mockImageServer(page,{syncOnSave:false});await page.goto(projectURL);await page.getByTestId('edit-copy').click();await page.getByTestId('edit-image').click();
  await expect(page.getByTestId('tone-gpu-canvas')).toBeVisible();
  const before=await pixels(page);
  expect(await page.getByTestId('tone-gpu-canvas').evaluate((canvas:HTMLCanvasElement)=>{const gl=canvas.getContext('webgl2'),extension=gl?.getExtension('WEBGL_lose_context');extension?.loseContext();return !!extension;})).toBe(true);
  await expect(page.getByTestId('tone-gpu-canvas')).toBeHidden();
  await expect(page.locator('.viewer > canvas')).toHaveCount(1);
  await expect(page.getByTestId('tone-show-clipping')).toHaveCount(0);await range(page,'tone-exposure',.6);await expect(page.getByTestId('tone-exposure')).toHaveValue('0.6');await expect.poll(()=>pixels(page)).not.toBe(before);
});
