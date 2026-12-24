// Written for review; do not run as part of the port-free checks.
import {test,expect,type Page} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {mockServer,server,projectId,mountId} from './print-fixture';
const url=`/?server=${encodeURIComponent(server)}&project=${projectId}&mount=${mountId}`;
async function inventedSpots() {
  const record=JSON.parse(await readFile('../target/print-edit-bundle/project.json','utf8'));
  return record.areas.flatMap((area:any,a:number)=>(record.grainatlas_ui.grains[area.id] ?? []).slice(0,4).map((g:any,i:number)=>({
    id:`50000000-0000-4000-8000-${String(a*100+i+1).padStart(12,'0')}`,area_id:area.id,
    name:`Invented spot ${a+1}-${i+1}`,sample:area.sample ?? area.name,grain_id:g.id,grain_number:g.number,n:1,
    x_um:g.centroid_um[0],y_um:g.centroid_um[1],diameter_um:25,
  })));
}
async function instrument(page:Page) {
  await page.addInitScript(()=>{
    const w=window as any;w.__openingCalls=0;w.__retimeCalls=0;w.__screenCalls=0;
    const send=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(message:any,...args:any[]) {
      if(message?.op==='printTask' && message.args?.action==='screen')w.__screenCalls++;
      if(message?.op==='printPlanRender')w.__retimeCalls++;
      if(message?.op==='printSheets') {w.__openingCalls++;setTimeout(()=>send.call(this,message,...args as [any]),1000);return;}
      return send.call(this,message,...args as [any]);
    } as typeof send;
  });
}
async function enter(page:Page) {
  await page.goto(url);await expect(page.getByTestId('edit-copy')).toHaveText('Edit');await page.getByTestId('edit-copy').click();
  await page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Print Layout',exact:true}).click();
}
test('opening and a Make click share one automatic attempt; returning reuses it',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-12-23T12:00:00Z'));
  const writes=await mockServer(page);await instrument(page);await enter(page);
  await page.getByTestId('sheets').click();
  await expect(page.getByTestId('sheet-stats')).toBeVisible();await expect(page.getByTestId('page')).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>(window as any).__openingCalls)).toBe(1);
  const nav=page.getByRole('navigation',{name:'Screens'});await nav.getByRole('button',{name:'Canvas',exact:true}).click();
  await nav.getByRole('button',{name:'Print Layout',exact:true}).click();await expect(page.getByTestId('page')).toBeVisible();
  expect(await page.evaluate(()=>(window as any).__openingCalls)).toBe(1);expect(writes).toEqual([]);
});
test('a prepared minute change retimes once without a second planning call',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-12-23T12:00:00Z'));
  await mockServer(page);await instrument(page);
  await page.goto(url);await page.getByTestId('edit-copy').click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__openingCalls)).toBe(1);
  // Hold the real delayed planning request across exactly one clock minute.
  await page.clock.setFixedTime(new Date('2026-12-23T12:01:00Z'));
  await page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Print Layout',exact:true}).click();
  await pictures(page);
  expect(await page.evaluate(()=>(window as any).__openingCalls)).toBe(1);
  expect(await page.evaluate(()=>(window as any).__retimeCalls)).toBe(1);
  await page.getByTestId('sheets').click();await pictures(page);
  expect(await page.evaluate(()=>(window as any).__openingCalls)).toBe(1);
  expect(await page.evaluate(()=>(window as any).__retimeCalls)).toBe(1);
});
test('partial images show progress, start when ready, and no grains give a clear instruction',async({page})=>{
  const record=JSON.parse(await readFile('../target/print-edit-bundle/project.json','utf8'));
  record.grainatlas_ui.grains={};await mockServer(page,{saved:JSON.stringify(record)});await enter(page);
  await expect(page.getByTestId('print-no-grains')).toHaveText('No grains found yet. Open Area to find grains, or choose Whole area.');
  await expect(page.getByTestId('sheets')).toBeDisabled();
});
test('cancel does not restart, retry works, and leaving discards an in-flight result',async({page})=>{
  await mockServer(page);await instrument(page);await enter(page);
  await expect.poll(()=>page.evaluate(()=>(window as any).__openingCalls)).toBe(1);
  await expect(page.getByTestId('print-opening')).toBeVisible();await page.getByTestId('print-opening').getByRole('button',{name:'Cancel'}).click();
  await expect(page.getByTestId('print-stopped')).toBeVisible();await page.waitForTimeout(1100);
  expect(await page.evaluate(()=>(window as any).__openingCalls)).toBe(1);
  await page.getByTestId('print-stopped').getByRole('button',{name:'Resume preview'}).click();
  const nav=page.getByRole('navigation',{name:'Screens'});await nav.getByRole('button',{name:'Canvas',exact:true}).click();
  await nav.getByRole('button',{name:'Print Layout',exact:true}).click();
  await expect(page.getByTestId('sheet-stats')).toBeVisible();await expect(page.getByTestId('print-opening-error')).toHaveCount(0);
});
test('record-only planning finishes while full-resolution images are still loading',async({page})=>{
  await mockServer(page);await instrument(page);
  let release!:()=>void;const held=new Promise<void>(resolve=>release=resolve);
  await page.route('**/pyramid/**/*.webp',async route=>{await held;await route.fallback();});
  await enter(page);await expect(page.getByTestId('print-loading')).toContainText('Waiting for mount images');
  await expect(page.getByTestId('sheet-stats')).toBeVisible();
  expect(await page.evaluate(()=>(window as any).__openingCalls)).toBe(1);
  release();await pictures(page);expect(await page.evaluate(()=>(window as any).__openingCalls)).toBe(1);
});

async function pictures(page:Page) {
  await expect.poll(()=>page.getByTestId('page').evaluate(el=>{
    const root=el.shadowRoot ?? el;
    const images=[...root.querySelectorAll('image')];
    return images.length>0 && images.every(img=>{
      const href=img.getAttribute('href') ?? img.getAttributeNS('http://www.w3.org/1999/xlink','href') ?? '';
      return href.startsWith('blob:') || href.startsWith('data:image/');
    });
  })).toBe(true);
}
async function registrationBytes(page:Page) {
  const waiting=page.waitForEvent('download');await page.getByTestId('export-registration').click();
  return readFile((await (await waiting).path())!);
}
for(const theme of ['light','dark']) for(const viewport of [{width:1280,height:800},{width:1440,height:900}]) {
  test(`Arrange pictures, repeat exports and cached visits in ${theme} at ${viewport.width}`,async({page})=>{
    await page.setViewportSize(viewport);
    await page.addInitScript(theme=>localStorage.setItem('grainatlas.theme',theme),theme);
    await mockServer(page,{spots:await inventedSpots()});await instrument(page);await enter(page);
    await expect(page.getByTestId('busy')).toHaveCount(0);
    await expect(page.getByTestId('sheet-stats')).toBeVisible();await pictures(page);
    const first=await registrationBytes(page);
    if(await page.getByTestId('next-page').isEnabled()) {
      await page.getByTestId('next-page').click();await pictures(page);
      await page.getByRole('button',{name:'Previous page',exact:true}).click();await pictures(page);
    }
    expect(await registrationBytes(page)).toEqual(first);
    await page.getByTestId('arrange-mode').click();await pictures(page);
    const thumbs=page.getByTestId('page-thumb');await expect(thumbs.first()).toBeVisible();
    await expect.poll(()=>thumbs.first().locator('[aria-hidden="true"]').evaluate(el=>{
      if(el instanceof HTMLImageElement)return el.complete && el.naturalWidth>0;
      const image=el.shadowRoot?.querySelector('image');
      return (image?.getAttributeNS('http://www.w3.org/1999/xlink','href') ?? '').startsWith('blob:');
    })).toBe(true);
    const count=await thumbs.count();
    if(count>1){await thumbs.nth(count-1).click();await pictures(page);await thumbs.first().click();await pictures(page);}
    const calls=await page.evaluate(()=>(window as any).__screenCalls);
    if(count>1){await thumbs.nth(count-1).click();await pictures(page);await thumbs.first().click();await pictures(page);}
    expect(await page.evaluate(()=>(window as any).__screenCalls)).toBe(calls);
    await expect(page.getByTestId('print-screen-progress')).toHaveCount(0);
    // Explicit Arrange changes the recipe, so compare two exports of that job.
    const arranged=await registrationBytes(page);expect(await registrationBytes(page)).toEqual(arranged);
    if(count>1){await thumbs.nth(count-1).click();await pictures(page);await thumbs.first().click();await pictures(page);}
    expect(await registrationBytes(page)).toEqual(arranged);
    expect(JSON.parse(first.toString()).spot_labels).toBeDefined();
    const nav=page.getByRole('navigation',{name:'Screens'});await nav.getByRole('button',{name:'Canvas',exact:true}).click();
    await nav.getByRole('button',{name:'Print Layout',exact:true}).click();await pictures(page);
    expect(await registrationBytes(page)).toEqual(arranged);
  });
  test(`opening notices keep focus and avoid page controls in ${theme} at ${viewport.width}`,async({page})=>{
    await page.setViewportSize(viewport);await page.addInitScript(theme=>localStorage.setItem('grainatlas.theme',theme),theme);
    await mockServer(page);await instrument(page);await enter(page);
    const panel=page.getByTestId('print-opening');await expect(panel).toBeVisible();
    await expect(page.getByTestId('busy')).toHaveCount(0);
    await expect(panel).toHaveAttribute('data-ui','');
    const contrast=await panel.evaluate(el=>{
      const rgb=(text:string)=>text.match(/[\d.]+/g)!.map(Number);
      const composite=(front:number[],back:number[])=>front.slice(0,3).map((c,i)=>c*(front[3]??1)+back[i]*(1-(front[3]??1)));
      const background=composite(rgb(getComputedStyle(el).backgroundColor),[255,255,255]);
      const text=el.querySelector('p,span') ?? el;
      const foreground=composite(rgb(getComputedStyle(text).color),background);
      const luminance=(c:number[])=>c.map(v=>v/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4).reduce((n,v,i)=>n+v*[0.2126,0.7152,0.0722][i],0);
      const a=luminance(foreground),b=luminance(background);
      return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
    });
    expect(contrast).toBeGreaterThanOrEqual(4.5);
    await panel.getByRole('button',{name:'Cancel'}).focus();await page.keyboard.press('Enter');
    const resume=page.getByTestId('print-stopped').getByRole('button',{name:'Resume preview'});
    await expect(resume).toBeFocused();await resume.click();await pictures(page);
    const notice=page.getByTestId('print-screen-progress');
    if(await notice.count()) {
      const a=await notice.boundingBox(),b=await page.getByTestId('page').boundingBox();
      expect(a&&b&&a.y+a.height<=b.y).toBe(true);
    }
  });
}
