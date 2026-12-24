// Written only. Requires the generated invented print mount and a manual browser run.
import {assertPrintPageInvariant} from './print-page-invariant';
import {test,expect as baseExpect,type Page,type TestInfo} from '@playwright/test';
import {mockServer,server,projectId,mountId} from './print-fixture';
import {readFile} from 'node:fs/promises';
import {sevenSamplePrintFixture} from '../../scripts/perf/print-browser-fixture.mjs';
const expect=baseExpect.configure({timeout:15_000});
test.use({actionTimeout:15_000,navigationTimeout:15_000});
test.beforeEach(({page})=>{page.setDefaultTimeout(15_000);});

async function observe(page:Page) {
  await page.addInitScript(()=>{
    const w=window as any;
    w.__printFrames=[];w.__printCalls=[];w.__printPending=new Set();w.__printFunction='opening';w.__printObserve=true;
    const send=Worker.prototype.postMessage;
    const workers=new WeakMap<Worker,number>();let sequence=0;
    Worker.prototype.postMessage=function(message:any,...args:any[]) {
      if(!workers.has(this)){workers.set(this,++sequence);this.addEventListener('message',event=>{if(!event.data?.progress)w.__printPending.delete(`${workers.get(this)}:${event.data?.id}`);});}
      if(/^print/.test(message?.op))w.__printPending.add(`${workers.get(this)}:${message.id}`);
      if(/^print/.test(message?.op))w.__printCalls.push({function:w.__printFunction,op:message.op,action:message.args?.action,page:message.args?.page,job:message.args?.job,at:performance.now()});
      return send.call(this,message,...args as [any]);
    } as typeof send;
    let previous=performance.now();
    function frame(now:number) {
      if(!w.__printObserve)return;
      const page=document.querySelector('[data-testid="page"]');
      const root=page?.shadowRoot ?? page;
      const images=root?[...root.querySelectorAll('image')]:[];
      const samples=images.filter(image=>image.hasAttribute('data-screen-image')).map(image=>{
        const r=image.getBoundingClientRect(),href=image.getAttribute('href')??image.getAttributeNS('http://www.w3.org/1999/xlink','href')??'';
        const width=Number(image.getAttribute('data-source-width')),height=Number(image.getAttribute('data-source-height'));
        return {key:image.getAttribute('data-screen-image'),href,width,height,deviceWidth:r.width*devicePixelRatio,deviceHeight:r.height*devicePixelRatio,
          density:Math.min(width/Math.max(1,r.width*devicePixelRatio),height/Math.max(1,r.height*devicePixelRatio))};
      });
      w.__printFrames.push({function:w.__printFunction,at:now,gap:now-previous,present:!!page,ready:page?.getAttribute('data-print-ready'),label:page?.getAttribute('alt')??page?.getAttribute('aria-label'),deferred:!!root?.querySelector('[data-print-deferred-sheet]'),empty:!!document.querySelector('[data-testid="empty-page-offer"]'),images:samples});
      previous=now;requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
}
async function settled(page:Page) {
  await expect(page.getByTestId('layout-view')).toHaveAttribute('data-print-ready','true');
  await expect(page.getByTestId('page')).toBeVisible();
  await expect.poll(()=>page.getByTestId('page').evaluate(el=>{
    const images=[...(el.shadowRoot??el).querySelectorAll('image[data-screen-image]')];
    return (images.length>0 || !!document.querySelector('[data-testid="empty-page-offer"]'))&&images.every(i=>(i.getAttributeNS('http://www.w3.org/1999/xlink','href')??'').startsWith('blob:'));
  })).toBe(true);
  await expect(page.getByTestId('print-screen-progress')).toHaveCount(0);
  await expect(page.getByTestId('print-loading')).toHaveCount(0);
  await expect(page.getByTestId('page')).not.toHaveAttribute('data-print-ready','false');
}
async function action(page:Page,name:string,run:()=>Promise<unknown>) {
  await test.step(name,async()=>{
    await page.evaluate(name=>{(window as any).__printFunction=name;},name);
    await run();
    if(name==='Arrange' || name==='Edit layout') {
      await expect(page.getByTestId('layout-view')).toHaveAttribute('data-print-mode',name==='Arrange'?'arrange':'items');
      await expect(page.getByTestId('layout-view')).toHaveAttribute('data-print-ready','true');
    }
    // Keep sampling steady frames after readiness; this is an observation window.
    await page.waitForTimeout(180);await settled(page);
    await expect.poll(()=>page.evaluate(()=>(window as any).__printPending.size)).toBe(0);
    await assertPrintPageInvariant(page);
  },{timeout:15_000});
}

test('functions keep decoded sharp pictures and answer without a 200 ms frame block at 4× CPU slowdown',async({page,context,browserName},testInfo)=>{
  test.setTimeout(180_000);
  if(browserName!=='chromium')throw new Error('This performance contract requires Chromium CPU throttling');
  await openObserved(page,context);
  await page.evaluate(()=>{(window as any).__printFrames=[];});
  await action(page,'page next',()=>page.getByTestId('next-page').click());
  await action(page,'visited page',()=>page.getByRole('button',{name:'Previous page',exact:true}).click());
  for(const [id,value] of [['page-spot-names','short'],['page-spot-names','full'],['page-spots','none'],['page-spots','placed']]) {
    await action(page,`${id} ${value}`,()=>page.getByTestId(id).selectOption(value));
  }
  await action(page,'grain numbers',()=>page.getByTestId('grain-numbers').click());
  for(const name of ['Zoom in','Zoom out','Fit'])await action(page,name,()=>page.getByRole('button',{name,exact:true}).click());
  await action(page,'Arrange',()=>page.getByTestId('arrange-mode').click());
  await action(page,'select piece',()=>clickBand(page,page.getByTestId('strip-block').first()));
  for(const key of ['ArrowRight','ArrowDown','ArrowLeft','ArrowUp','Escape'])await action(page,`keyboard ${key}`,()=>page.keyboard.press(key));
  for(const key of ['ControlOrMeta+z','ControlOrMeta+Shift+z'])await action(page,key,()=>page.keyboard.press(key));
  await finishObservation(page,testInfo);
});

async function finishObservation(page:Page,testInfo:TestInfo) {
  const output=await page.evaluate(()=>{const w=window as any;w.__printObserve=false;return {frames:w.__printFrames,calls:w.__printCalls};});
  await testInfo.attach('every-animation-frame.json',{body:JSON.stringify(output),contentType:'application/json'});
  const failures:string[]=[];let previous:any=null;
  for(const frame of output.frames) {
    if(frame.gap>200)failures.push(`${frame.function}: blocked ${frame.gap.toFixed(1)} ms`);
    if(!frame.present||(!frame.images.length&&!frame.empty))failures.push(`${frame.function}: blank page`);
    if(frame.deferred)failures.push(`${frame.function}: deferred placeholder shown`);
    for(const image of frame.images) {
      if(!image.href.startsWith('blob:')||!image.width||!image.height)failures.push(`${frame.function}: missing decoded ${image.key}`);
      // The frame is an intentionally constant 1×1 background swatch. Its
      // scale says nothing about the resolution of the mosaic picture.
      if(image.width===1&&image.height===1&&image.key?.startsWith('grainatlas-frame:'))continue;
      const old=previous?.images.find((p:any)=>p.key===image.key);
      // Compare at the same device size; zoom separately requires fresh density.
      if(old&&Math.abs(old.deviceWidth-image.deviceWidth)<1&&image.density+1e-6<Math.min(old.density,1))failures.push(`${frame.function}: resolution fell for ${image.key}`);
    }
    previous=frame;
  }
  expect(failures).toEqual([]);
}

// These cases are deliberately ordinary user actions; none call the core in
// place of a UI handler. Missing controls fail, rather than being silently skipped.
async function openObserved(page:Page,context:import('@playwright/test').BrowserContext) {
  const cdp=await context.newCDPSession(page);await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
  const {record,areaSources}=sevenSamplePrintFixture(JSON.parse(await readFile('../target/print-edit-bundle/project.json','utf8')));
  const spots=record.areas.flatMap((a:any,n:number)=>(record.grainatlas_ui.grains[a.id]??[]).slice(0,4).map((g:any,i:number)=>({id:`50000000-0000-4000-8000-${String(n*100+i+1).padStart(12,'0')}`,area_id:a.id,name:`Invented spot ${n}-${i}`,sample:a.sample??a.name,grain_id:g.id,grain_number:g.number,n:1,x_um:g.centroid_um[0],y_um:g.centroid_um[1],diameter_um:25})));
  record.grainatlas_ui.spots=spots;
  await mockServer(page,{saved:JSON.stringify(record),areaSources,spots});await observe(page);
  await page.goto(`/?server=${encodeURIComponent(server)}&project=${projectId}&mount=${mountId}`);
  await page.getByTestId('edit-copy').click();
  await page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Print Layout',exact:true}).click();await settled(page);await assertPrintPageInvariant(page);
  await page.evaluate(()=>{(window as any).__printFrames=[];});
}
async function number(page:Page|import('@playwright/test').Locator,label:string,value:string) {
  const field=page.getByLabel(label,{exact:true});await field.fill(value);await field.press('Tab');
}
async function drag(page:Page,target:import('@playwright/test').Locator,dx:number,dy:number,cancel=false) {
  const box=await target.boundingBox();if(!box)throw Error('Missing drag handle');
  const {x,y}=await target.getAttribute('data-testid')==='strip-block'?await freeBandPoint(target):{x:box.x+box.width/2,y:box.y+box.height/2};
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y+dy,{steps:12});
  if(cancel)await page.keyboard.press('Escape');await page.mouse.up();
}
// Spot circles and text boxes are real interactive items above the band. Choose
// the centre of a free rectangle bounded by their boxes, then verify the hit.
async function freeBandPoint(target:import('@playwright/test').Locator) {
  return target.evaluate(el=>{
    const band=el.getBoundingClientRect(),key=el.closest('[data-strip]')?.getAttribute('data-strip');
    const view=el.closest('.paper-view')!.getBoundingClientRect();
    const left=Math.max(0,view.left,band.left)+2,right=Math.min(innerWidth,view.right,band.right)-2,top=Math.max(0,view.top,band.top)+2,bottom=Math.min(innerHeight,view.bottom,band.bottom)-2;
    const boxes=[...document.querySelectorAll('[data-testid="page-item"], [data-item-handle], [data-edge], [data-corner], [data-grain]')].map(n=>n.getBoundingClientRect()).filter(r=>r.width && r.height && r.left<right && r.right>left && r.top<bottom && r.bottom>top);
    const xs=[left,right,...boxes.flatMap(r=>[Math.max(left,r.left-2),Math.min(right,r.right+2)])].sort((a,b)=>a-b);
    const ys=[top,bottom,...boxes.flatMap(r=>[Math.max(top,r.top-2),Math.min(bottom,r.bottom+2)])].sort((a,b)=>a-b);
    const cells=xs.slice(1).flatMap((x,i)=>ys.slice(1).map((y,j)=>({x:(x+xs[i])/2,y:(y+ys[j])/2,area:(x-xs[i])*(y-ys[j])}))).sort((a,b)=>b.area-a.area);
    for(const p of cells) {
      if(p.area<=0 || boxes.some(r=>p.x>=r.left-1&&p.x<=r.right+1&&p.y>=r.top-1&&p.y<=r.bottom+1))continue;
      const hit=document.elementFromPoint(p.x,p.y);
      if(hit?.closest('[data-strip]')?.getAttribute('data-strip')===key && !hit.closest('[data-page-item], [data-item-handle], [data-edge], [data-corner], [data-grain]'))return {x:p.x,y:p.y};
    }
    throw Error(`Band ${key} has no unobstructed point`);
  });
}
async function clickBand(page:Page,target:import('@playwright/test').Locator) {
  const point=await freeBandPoint(target);await page.mouse.click(point.x,point.y);
  await expect(target).toHaveClass(/selected/);
}

test('settings, templates, details, brightness and exports retain each sharp frame',async({page,context},testInfo)=>{
  test.setTimeout(300_000);await openObserved(page,context);
  await action(page,'Fold controls',()=>page.getByRole('button',{name:'Fold print controls'}).click());
  await action(page,'Unfold controls',()=>page.getByRole('button',{name:'Show print controls'}).click());
  for(const id of ['header','side','corner','bottom','strip'])await action(page,`Template ${id}`,()=>page.getByTestId(`quick-layout-${id}`).click());
  await action(page,'Set default',()=>page.getByRole('button',{name:'Set as default',exact:true}).click());
  await action(page,'Clear default',()=>page.getByRole('button',{name:'Clear default',exact:true}).click());
  await action(page,'Sample details open',()=>page.getByTestId('sample-details').click());
  const details=page.getByTestId('sample-details-dialog');
  for(const field of ['mineral','location','note'])await action(page,`Details ${field}`,async()=>{await details.getByTestId(`sample-detail-${field}`).fill('Invented print detail');});
  await action(page,'Copy details to all',()=>details.getByTestId('sample-detail-copy-mineral').click());
  await action(page,'Sample details done',()=>page.getByTestId('sample-details-done').click());
  for(const [label,value] of [['Margin (mm)','9'],['Writing space between rows (mm)','10'],['Largest grain on paper (mm)','55']]) {
    await action(page,label,()=>number(page,label,value));await action(page,`Apply ${label}`,()=>page.getByTestId('sheets').click());
  }
  for(const [label,value] of [['Paper','a3'],['Orientation','portrait']]) {
    await action(page,label,()=>page.getByLabel(label,{exact:true}).selectOption(value));await action(page,`Apply ${label}`,()=>page.getByTestId('sheets').click());
  }
  await action(page,'Paper brightness',()=>page.getByRole('switch',{name:'Paper brightness',exact:true}).click());
  await action(page,'Brightness latest burst',()=>page.getByLabel('Paper brightness amount',{exact:true}).evaluate((el:any)=>{for(let n=100;n<=180;n+=5){el.value=String(n/100);el.dispatchEvent(new Event('input',{bubbles:true}));}}));
  for(const [name,id] of [['Registration','export-registration'],['PDF','export-pdf']])await action(page,name,async()=>{const download=page.waitForEvent('download');await page.getByTestId(id).click();await download;});
  await action(page,'Save test strip PDF',async()=>{const download=page.waitForEvent('download');await page.getByRole('button',{name:'Save test strip PDF',exact:true}).click();await download;});
  await finishObservation(page,testInfo);
});

test('all item editing families keep sharp crops with only item work',async({page,context},testInfo)=>{
  test.setTimeout(300_000);await openObserved(page,context);
  await action(page,'Edit layout',()=>page.getByTestId('layout-edit-mode').click());
  await action(page,'Add text',()=>page.getByTestId('item-inspector').getByTitle('Add a text box',{exact:true}).click());
  const item=page.locator('[data-testid="page-item"][data-item-id^="added."]').first();
  await action(page,'Inline edit',async()=>{await item.dblclick();await page.getByTestId('page-item-text-editor').fill('Invented text');await page.getByTestId('item-inspector').click({position:{x:2,y:2}});});
  const inspector=page.getByTestId('item-inspector');
  for(const name of ['Bold','Italic','Underline','Increase font size','Decrease font size','Looser line spacing','Tighter line spacing'])await action(page,name,()=>inspector.getByRole('button',{name,exact:true}).click());
  for(const [label,value] of [['Font size in points','11'],['Line spacing','1.2'],['Position X in mm','20'],['Position Y in mm','16'],['Width in mm','40'],['Height in mm','12'],['Rotation in degrees','5']])await action(page,label,()=>number(inspector,label,value));
  await action(page,'Text colour burst',()=>inspector.getByLabel('Custom text colour picker',{exact:true}).evaluate((el:any)=>{for(const value of ['#123456','#345678','#567890']){el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));}}));
  await action(page,'Item drag',()=>drag(page,item,12,8));
  await action(page,'Item resize',()=>drag(page,page.getByTestId('item-handle-e').first(),12,0));
  await action(page,'Item rotation',()=>page.getByTestId('item-rotation').press('ArrowRight'));
  await action(page,'Focus item',()=>item.click());
  for(const key of ['ArrowRight','Shift+ArrowDown','ControlOrMeta+d','ControlOrMeta+c','ControlOrMeta+v','Delete','ControlOrMeta+z','ControlOrMeta+Shift+z'])await action(page,`Item ${key}`,()=>page.keyboard.press(key));
  for(const name of ['Add a straight line','Add a box'])await action(page,name,async()=>{await page.keyboard.press('Escape');await inspector.getByTitle(name,{exact:true}).click();});
  await finishObservation(page,testInfo);
});

test('strip, grain, page, lock, crop, scale and undo families keep sharp crops',async({page,context},testInfo)=>{
  test.setTimeout(300_000);await openObserved(page,context);
  await action(page,'Edit strips',()=>page.getByTestId('edit-strips').click());
  const key=await page.getByTestId('strip-block').first().evaluate(el=>el.closest('[data-strip]')!.getAttribute('data-strip'));
  // Row/order operations must keep addressing this band, rather than whichever
  // band happens to become first after Band later or Row below.
  const band=page.locator(`[data-strip=${JSON.stringify(key)}] [data-testid="strip-block"]`);
  await action(page,'Select band',()=>clickBand(page,band));
  await action(page,'Snap',()=>page.getByTestId('layout-snap').click());
  await action(page,'Strip label',async()=>{const field=page.getByLabel('Strip label',{exact:true});await field.fill('Invented band');await field.press('Tab');});
  // A band can already touch the body edge. Move only within the actual
  // paper body; a free pointer endpoint alone does not keep its whole band in it.
  const body=page.locator('svg[aria-label="Strip boxes"] .body');
  const bandDrag=async(cancel=false)=>{
    const b=await band.boundingBox(),r=await body.boundingBox();if(!b||!r)throw Error('Missing band/body');
    const dx=Math.max(r.x-b.x,Math.min(12,r.x+r.width-b.x-b.width));
    const dy=Math.max(r.y-b.y,Math.min(8,r.y+r.height-b.y-b.height));
    expect(Math.hypot(dx,dy),'the invented band has room for a real drag').toBeGreaterThan(1);
    await drag(page,band,dx,dy,cancel);await expect(band).toHaveClass(/selected/);
  };
  await action(page,'Band drag',()=>bandDrag());
  await action(page,'Cancelled band drag',()=>bandDrag(true));
  const crop=page.locator(`[aria-label="Band handles"] [data-strip=${JSON.stringify(key)}] [data-testid="crop-edge-0"]`).first();
  await expect(crop).toBeVisible();
  await action(page,'Crop edge',()=>crop.press('ArrowRight'));
  await action(page,'Apply crop',()=>crop.press('Enter'));
  await action(page,'Section resize',()=>page.locator(`[aria-label="Band handles"] [data-strip=${JSON.stringify(key)}] [data-testid="section-corner-3"]`).press('ArrowLeft'));
  for(const label of ['Section scale (µm/mm)','Sample scale (µm/mm)']) {
    // Shrink from the actual scale; fixed numbers could enlarge a full-width
    // band beyond the body and test its refusal instead of its scale control.
    const value=Number(await page.getByLabel(label,{exact:true}).inputValue())*1.2;
    await action(page,label,()=>number(page,label,String(value)));
  }
  for(const name of ['Use shared scale','Automatic sample scale','Full-width bands','Band later','Row below','Re-pack the others'])await action(page,name,()=>page.getByRole('button',{name,exact:true}).click());
  await action(page,'Room for keyboard moves',async()=>{
    const label='Section scale (µm/mm)',value=Number(await page.getByLabel(label,{exact:true}).inputValue())*1.2;
    await number(page,label,String(value));
  });
  for(const key of ['ArrowRight','Shift+ArrowDown','l','l','ControlOrMeta+z','ControlOrMeta+Shift+z'])await action(page,`Band ${key}`,()=>band.press(key));
  await action(page,'Add page',()=>page.getByRole('button',{name:'Add page',exact:true}).click());
  await action(page,'Remove empty page',()=>page.getByRole('button',{name:'Remove empty page',exact:true}).click());
  await action(page,'First page',()=>page.locator('[data-testid=page-thumb][data-sheet="0"]').click());
  await action(page,'Page later',()=>page.getByRole('button',{name:'Page later',exact:true}).click());
  await action(page,'Page earlier',()=>page.getByRole('button',{name:'Page earlier',exact:true}).click());
  await finishObservation(page,testInfo);
});

test('arrange transforms, selection, alignment and automatic packing retain sharp crops',async({page,context},testInfo)=>{
  test.setTimeout(300_000);await openObserved(page,context);
  await action(page,'Arrange',()=>page.getByTestId('arrange-mode').click());
  const destination=await page.getByTestId('page-thumb').count();
  await page.getByRole('button',{name:'Add sheet',exact:true}).click();
  await expect(page.getByTestId('page-thumb')).toHaveCount(destination+1);
  await settled(page);await assertPrintPageInvariant(page);
  // The first sheet need not contain three pieces. Assemble three small
  // pieces on the added sheet through the same public controls used below.
  for(let n=0;n<3;n++) {
    let found=false;
    for(let source=0;source<destination;source++) {
      await page.locator(`[data-testid=page-thumb][data-sheet="${source}"]`).click();await settled(page);await assertPrintPageInvariant(page);
      const pieces=page.locator('[aria-label="Piece list"]').getByRole('button');
      if(!await pieces.count())continue;
      await pieces.first().click();
      await number(page,'Width (mm)','30');await expect(page.getByTestId('export-pdf')).toBeEnabled();await settled(page);await assertPrintPageInvariant(page);
      await page.getByLabel('Move to sheet',{exact:true}).selectOption(String(destination));await expect(page.getByTestId('export-pdf')).toBeEnabled();await settled(page);await assertPrintPageInvariant(page);
      found=true;break;
    }
    expect(found,`source for piece ${n+1}`).toBe(true);
  }
  await expect(page.locator('[aria-label="Piece list"]').getByRole('button')).toHaveCount(3);
  await page.evaluate(()=>{(window as any).__printFrames=[];});
  await action(page,'Choose piece',()=>page.locator('[aria-label="Piece list"]').getByRole('button').first().click());
  for(const [label,value] of [['Position x (mm)','20'],['Position y (mm)','25'],['Width (mm)','60'],['Height (mm)','30'],['Piece rotation','5'],['Piece scale','4']])await action(page,label,()=>number(page,label,value));
  for(const name of ['Fit width','Reset size','Rotate left 90 degrees','Rotate right 90 degrees'])await action(page,name,()=>page.getByRole('button',{name,exact:true}).click());
  await action(page,'Select second piece',()=>page.locator('[aria-label="Piece list"]').getByRole('button').nth(1).click({modifiers:['Shift']}));
  for(const name of ['Left','Centre','Right','Top','Middle','Bottom'])await action(page,`Align ${name}`,()=>page.getByTestId('arrange-toolbar').getByRole('button',{name,exact:true}).click());
  await action(page,'Select third piece',()=>page.locator('[aria-label="Piece list"]').getByRole('button').nth(2).click({modifiers:['Shift']}));
  await action(page,'Distribute',()=>page.getByTestId('arrange-toolbar').getByRole('button',{name:'Distribute',exact:true}).click());
  await action(page,'Choose moved piece',()=>page.locator('[aria-label="Piece list"]').getByRole('button').first().click());
  await action(page,'Size moved piece',()=>number(page,'Width (mm)','25'));
  await action(page,'Move piece to sheet',()=>page.getByLabel('Move to sheet',{exact:true}).selectOption('0'));
  await expect(page.locator('[data-testid=page-thumb][data-sheet="0"]')).toHaveAttribute('aria-current','page');
  await action(page,'Auto-arrange',()=>page.getByTestId('arrange-toolbar').getByRole('button',{name:'Auto-arrange',exact:true}).click());
  await finishObservation(page,testInfo);
});

test('sheets → spots → sheets and Make retain header, spots and safe PDF readiness',async({page,context},testInfo)=>{
 test.setTimeout(180_000);await openObserved(page,context);
 const primitives=()=>page.getByTestId('page').evaluate(el=>{
  const root=el.shadowRoot??el;
  return {circles:root.querySelectorAll('circle').length,text:[...root.querySelectorAll('text')].map(t=>t.textContent),header:root.querySelector('[data-page-item="fact.total.value"]')?.textContent??''};
 });
 const before=await primitives();expect(before.circles).toBeGreaterThan(1);expect(before.text.length).toBeGreaterThan(6);expect(before.header).not.toBe('');
 await expect(page.getByTestId('export-pdf')).toBeEnabled();
 for(let n=0;n<2;n++) {
  await action(page,'Grains with spots',()=>page.getByTestId('style-spots').click());
  await action(page,'Return to print sheets',()=>page.getByTestId('style-sheets').click());
  expect(await primitives()).toEqual(before);await expect(page.getByTestId('export-pdf')).toBeEnabled();
  await action(page,'Make returned print sheets',()=>page.getByTestId('sheets').click());
  expect(await primitives()).toEqual(before);await expect(page.getByTestId('export-pdf')).toBeEnabled();
 }
 await action(page,'Second page',()=>page.getByTestId('next-page').click());const second=await primitives();
 await action(page,'Second page spots',()=>page.getByTestId('style-spots').click());
 await action(page,'Second page sheets',()=>page.getByTestId('style-sheets').click());expect(await primitives()).toEqual(second);
 await finishObservation(page,testInfo);
 // Canvas intentionally has no print page; finish its frame observation first.
 await action(page,'Spots before cached return',()=>page.getByTestId('style-spots').click());
 const nav=page.getByRole('navigation',{name:'Screens'});
 await nav.getByRole('button',{name:'Canvas',exact:true}).click();
 await nav.getByRole('button',{name:'Print Layout',exact:true}).click();await settled(page);
 await action(page,'Cached return to sheets',()=>page.getByTestId('style-sheets').click());
 expect(await primitives()).toEqual(second);await expect(page.getByTestId('export-pdf')).toBeEnabled();
 // Sheets made as Grains with spots stay on screen, with a way back.
 await page.getByTestId('style-spots').click();const margin=page.getByRole('spinbutton',{name:'Margin (mm)',exact:true});
 await margin.fill('12');await margin.blur();await page.getByTestId('sheets').click();await expect(page.getByTestId('export-pdf')).toBeEnabled({timeout:30_000});
 await page.getByTestId('style-sheets').click();const notice=page.getByTestId('print-cut-mismatch');
 await expect(notice).toBeVisible();await expect(page.getByTestId('export-pdf')).toBeDisabled();
 await notice.getByRole('button',{name:'Make print sheets'}).click();await expect(notice).toHaveCount(0);await expect(page.getByTestId('export-pdf')).toBeEnabled({timeout:30_000});
});
