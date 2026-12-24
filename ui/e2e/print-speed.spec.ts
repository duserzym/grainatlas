import {assertPrintPageInvariant} from './print-page-invariant';
import {test,expect as baseExpect,type Page,type Locator} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {mockServer,server} from './print-fixture';
import {printSpeedFixture} from './print-speed-fixture';
import {arrangeSpeedValues,runPrintSpeedStep,savedPrintSpots,firstSpotPage,printSpeedRecord} from './print-speed-steps';
import {displayedPageSvg,readDisplayedPageSvg} from './displayed-page';

const expect=baseExpect.configure({timeout:4000});
test.use({actionTimeout:4000,navigationTimeout:15_000});
const rate=Number(process.env.PRINT_SPEED_RATE ?? 1);
async function instrument(page:Page) {
  await page.addInitScript({content:`window.__readDisplayedPageSvg = ${displayedPageSvg.toString()}`});
  await page.addInitScript(()=>{
    const w=window as any;
    w.__speed={armed:false,start:0};
    const begin=(event:Event)=>{const s=w.__speed;if(s.name==='opening' && event.type!=='click')return;if(s.armed && !s.start){s.start=event.timeStamp;s.armed=false;s.lastChange=s.start;}};
    for(const event of ['pointerdown','input','change','keydown','click'])document.addEventListener(event,begin,true);
    new PerformanceObserver(list=>{const s=w.__speed;for(const e of list.getEntries())if(s.start && e.startTime+e.duration>=s.start)s.longest=Math.max(s.longest,e.duration);}).observe({type:'longtask',buffered:true});
    let lastHost:Element|null=null,lastRoot:ParentNode|null=null,observer:MutationObserver|undefined;
    const changed=()=>{const s=w.__speed;if(s.start){s.lastChange=performance.now();s.settled=null;}};
    function frame(now:number) {
      const s=w.__speed,host=document.querySelector('[data-testid="page"]'),root=host?.shadowRoot ?? host;
      if(host!==lastHost || root!==lastRoot) {
        observer?.disconnect();observer=new MutationObserver(changed);
        if(root)observer.observe(root,{subtree:true,childList:true,attributes:true,characterData:true});
        if(host && root!==host)observer.observe(host,{attributes:true});
        lastHost=host;lastRoot=root;changed();
      }
      if(s.start) {
        const refusal=document.querySelector('[data-print-refusal]');
        if(refusal?.getAttribute('data-print-refusal-sequence')!==s.refusalBefore)s.refused ||= refusal?.getAttribute('data-print-refusal') ?? null;
        s.failure=document.querySelector('[data-testid="print-opening-error"], [data-testid="app-error"]')?.textContent?.trim() ?? null;
        s.frames++;
        if(s.lastChange>s.start && s.response===null)s.response=s.lastChange-s.start;
        const images=root?[...root.querySelectorAll('image')].filter(i=>!i.hasAttribute('data-foreign-mask')):[];
        const bitmap=host instanceof HTMLImageElement?host:host?.shadowRoot?.querySelector('img');
        const empty=!!document.querySelector('[data-testid="empty-page-offer"]');
        let complete=images.length>0 || empty || !!(bitmap?.complete && bitmap.naturalWidth),blur=false,missing=false;
        for(const image of images) {
          const href=image.getAttributeNS('http://www.w3.org/1999/xlink','href')??image.getAttribute('href')??'';
          const width=Number(image.getAttribute('data-source-width')),height=Number(image.getAttribute('data-source-height'));
          if(!href || /^grainatlas-/.test(href)){complete=false;missing=true;continue;}
          if(!image.hasAttribute('data-screen-image'))continue;
          if(!width || !height){complete=false;missing=true;continue;}
          if(image.getAttribute('data-screen-image')?.startsWith('grainatlas-frame:') && width===1 && height===1)continue;
          const box=image.getBoundingClientRect(),limited=image.getAttribute('data-source-resolution')==='true' || image.getAttribute('data-preview-resolution-limited')==='true';
          if(!limited && (width+1<box.width*devicePixelRatio || height+1<box.height*devicePixelRatio))blur=true;
        }
        for(const image of document.querySelectorAll<HTMLImageElement>('[data-testid="layout-view"] .band-preview img')) {
          const box=image.getBoundingClientRect();if(box.width<=0 || box.height<=0)continue;
          if(!image.complete || !image.naturalWidth || !image.naturalHeight){complete=false;missing=true;continue;}
          if(image.naturalWidth+1<box.width*devicePixelRatio || image.naturalHeight+1<box.height*devicePixelRatio)blur=true;
        }
        if(complete && s.visible===null)s.visible=now-s.start;
        const busy=!!document.querySelector('[data-testid="print-screen-progress"], [data-testid="print-opening"], [data-testid="print-loading"]') || host?.getAttribute('data-print-ready')==='false' || document.querySelector('[data-testid="layout-view"]')?.getAttribute('data-print-ready')==='false';
        // Read the painted page, including Arrange's SVG host. Worker replies,
        // thumbnails, notices and neighbouring pages never reset this clock.
        if(host && !s.inspectPending && s.inspectedChange!==s.lastChange) {
          s.inspectedChange=s.lastChange;s.inspectPending=true;
          void w.__readDisplayedPageSvg(host,{inlinePictures:false}).then((svg:string)=>{
            if(w.__speed!==s)return;
            s.contentChanged=s.before!==undefined && svg!==s.before;
            const doc=new DOMParser().parseFromString(svg,'image/svg+xml');
            const labels=[...doc.querySelectorAll('text[data-spot-label]')];
            const marks=doc.querySelectorAll('[data-spot-marker]').length;
            const headings=[...doc.querySelectorAll('[data-page-item^="sample."], [data-page-item="on.this.sheet.sample"]')].map(n=>n.textContent?.trim());
            const expected=s.expected;
            s.contentMatched=!expected || expected.kind==='observe' ? true
              : expected.kind==='none' ? marks===0 && labels.length===0
              : expected.kind==='placed' ? marks>0 && labels.length>0
              : expected.kind==='names' ? labels.length>0 && labels.every(n=>{
                const id=n.getAttribute('data-spot-label'),spot=expected.spots.find((spot:any)=>id?.includes(spot.id));
                if(!spot)return false;
                const short=spot.name.startsWith(spot.sample) && headings.includes(spot.sample) ? spot.name.slice(spot.sample.length).replace(/^[ _:-]+/,'').split('-').at(-1)?.trim() : spot.name;
                return n.textContent?.trim()===(expected.short?short:spot.name);
              })
              : expected.kind==='numbers' ? (!!doc.querySelector('[data-page-item^="grainlabel."]')===expected.checked)
              : expected.kind==='text' ? (doc.documentElement.textContent??'').includes(expected.text)
              : expected.kind==='item-box' ? s.contentMatched
              : expected.kind==='label-size' ? labels.length>0 && labels.every(n=>Math.abs(Number(n.getAttribute('font-size'))-expected.size)<.01)
              : expected.kind==='label-pin' ? !!document.querySelector('[data-testid="spot-label-handle"][data-pin="true"]') && s.contentChanged
              : s.contentChanged;
          }).catch(()=>{s.contentMatched=false;}).finally(()=>{s.inspectPending=false;});
        }
        if(s.expected?.kind==='item-box') {
          const item=document.querySelector(`[data-testid="page-item"][data-item-id="${s.expected.id}"]`);
          const box=item?['x','y','width','height'].map(key=>item.getAttribute(key)).join(','):'';
          if(s.itemBox!==box){s.itemBox=box;s.lastChange=now;s.settled=null;}
          s.contentMatched=!!box && box!==s.expected.before;
        }
        const sharp=complete && !blur && !busy;
        if(sharp && s.sharp===null)s.sharp=now-s.start;
        if(!sharp){s.lastUnready=now;s.settled=null;}
        const doneAt=Math.max(s.lastChange,s.lastUnready??s.start);
        if(sharp && s.actionDone && s.contentMatched && now-Math.max(doneAt,s.actionDone)>=450)s.settled=doneAt-s.start;
        if(s.name!=='opening' && !empty) {s.blurred ||= blur;s.blank ||= !host || !images.length && !bitmap;s.missing ||= missing;}
        else if(s.visible!==null){s.blurred ||= blur;s.blank ||= !host;s.missing ||= missing;}
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
}
async function arm(page:Page,name:string,expected?:unknown) {
  const before=await page.getByTestId('page').count()?await readDisplayedPageSvg(page,false).catch(()=>undefined):undefined;
  await page.evaluate(({name,expected,before})=>{(window as any).__speed={name,expected,before,refusalBefore:document.querySelector('[data-print-refusal]')?.getAttribute('data-print-refusal-sequence'),contentChanged:false,contentMatched:!expected,armed:true,start:0,response:null,visible:null,sharp:null,settled:null,longest:0,blurred:false,blank:false,missing:false,frames:0,actionDone:0};},{name,expected,before});
}
async function finish(page:Page,name:string,error?:unknown) {
  await page.evaluate(()=>{(window as any).__speed.actionDone=performance.now();});
  let waitError='';
  if(!error)try {await page.waitForFunction(()=>{const s=(window as any).__speed;return s.settled!==null || s.refused || s.failure;},{},{timeout:rate===1?2500:5000});}catch(e){waitError=String(e);}
  const result=await page.evaluate(()=>{const s=(window as any).__speed;return {refused:s.refused,failure:s.failure,settled:s.settled,visible:s.visible,sharp:s.sharp,first_response:s.response,longest_ui_task:s.longest,
    blurred:s.blurred,blank:s.blank,missing:s.missing,frames:s.frames,content_matched:s.contentMatched,content_changed:s.contentChanged,started:!!s.start,
    source_resolution:(()=>{const host=document.querySelector('[data-testid="page"]');return !!(host?.shadowRoot ?? host)?.querySelector('[data-source-resolution="true"]');})(),
    marks:performance.getEntriesByType('measure').filter(e=>e.startTime>=s.start).map(e=>({name:e.name,ms:e.duration}))};});
  if(result.settled!==null || result.refused)try {await assertPrintPageInvariant(page);}catch(invariantError){error ??= invariantError;}
  const line={name,...result,rate,settled_definition:'last page DOM change, decoded, sharp and not busy for 450 ms',
    ...(result.refused?{status:`refused: ${result.refused}`}:{}),
    ...(!result.content_changed?{content_note:'The displayed page content did not change.'}:{}),...(result.failure||error||waitError?{error:String(result.failure??error??waitError)}:{})};
  console.log(JSON.stringify(printSpeedRecord(line)));
  expect.soft(line.error,`${name}: action completed`).toBeUndefined();
  if(result.refused){expect.soft(result.refused,`${name}: refusal explanation`).toMatch(/\S/);expect.soft(result.started,`${name}: real user input`).toBe(true);return printSpeedRecord(line);}
  expect.soft(result.content_matched,`${name}: expected displayed content`).toBe(true);
  expect.soft(result.started,`${name}: real user input`).toBe(true);
  expect.soft(result.settled,`${name}: settled page`).not.toBeNull();
  if(rate===1 && result.settled!==null)expect.soft(result.settled,`${name}: settled latency`).toBeLessThanOrEqual(1000);
  if(rate===1)expect.soft(result.longest_ui_task,`${name}: UI task`).toBeLessThanOrEqual(name==='opening'?250:100);
  expect.soft([result.blurred,result.blank,result.missing],`${name}: every picture frame`).toEqual([false,false,false]);
  return printSpeedRecord(line);
}
async function number(page:Page|Locator,label:string,value:string) {const field=page.getByLabel(label,{exact:true});await field.fill(value);await field.press('Tab');}
async function drag(page:Page,target:Locator,dx=12,dy=8) {
  const box=await target.boundingBox();if(!box)throw new Error('Missing drag target');
  const x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y+dy,{steps:8});await page.mouse.up();
}

test.describe.configure({mode:'parallel'});
// Each category owns a fresh page and job. A selector/action failure consumes
// at most four seconds and is recorded before the next operation starts.
for(const category of ['opening','automatic','zoom and navigation','strips and pages','arrange','items and labels'] as const) {
 test(`published print speed: ${category}`,async({page,context,browserName},info)=>{
  test.setTimeout(category==='zoom and navigation'?600_000:300_000);
  if(browserName!=='chromium')throw new Error('Print speed requires Chromium CPU throttling');
  if(!Number.isFinite(rate)||rate<1)throw new Error('PRINT_SPEED_RATE must be at least 1');
  const directory=await printSpeedFixture(),record=JSON.parse(await readFile(path.join(directory,'project.json'),'utf8'));
  await mockServer(page,{directory,standalone:true});await instrument(page);
  const cdp=await context.newCDPSession(page);await cdp.send('Emulation.setCPUThrottlingRate',{rate});
  await page.goto(`/?server=${encodeURIComponent(server)}&project=${record.uuid}&mount=${record.upbdb.mount_id}`);
  await page.getByTestId('edit-copy').click();
  page.setDefaultTimeout(4000);
  const lines:unknown[]=[];
  const run=async(name:string,action:()=>Promise<unknown>,expected?:unknown)=>{
    const line=await runPrintSpeedStep(()=>arm(page,name,expected),()=>test.step(name,action,{timeout:4000}),error=>finish(page,name,error),error=>{
      const line=printSpeedRecord({name,rate,error:String(error),status:'step failed'});
      console.log(JSON.stringify(line));expect.soft(line.error,`${name}: step completed`).toBe('');return line;
    });
    lines.push(line);return line;
  };
  // The capture listener starts at this click, before opening work runs.
  await run('opening',()=>page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Print Layout',exact:true}).click());
  const mode='automatic';
  const call=async(name:string,action:()=>Promise<unknown>,expected?:unknown)=>{
    try {
    if(/page-spots|page-spot-names|grain numbers/.test(name)) {
      const svg=await readDisplayedPageSvg(page,false).catch(()=>'');
      const names=await page.evaluate(svg=>{const d=new DOMParser().parseFromString(svg,'image/svg+xml');return [...d.querySelectorAll('[data-spot-label], [data-page-item^="spotname."]')].map(n=>n.textContent?.trim()).join('|');},svg);
      expected=name==='page-spots none'?{kind:'none'}:name==='page-spots placed'?{kind:'placed'}
        :name.startsWith('page-spot-names')?{kind:'names',before:names,short:name.endsWith('short'),spots:record.grainatlas_ui.spots}
        :name==='grain numbers'?{kind:'numbers',checked:!(await page.getByTestId('grain-numbers').isChecked())}
        :{kind:'text',text:`Invented ${mode} details`};
    }
    if(['Largest grain on paper (mm)','details done','split direction'].includes(name))expected={kind:'observe'};
    if(name==='label drag')expected={kind:'label-pin'};
    if(!expected && /^(template |Paper$|Orientation$|Margin \(mm\)$|Largest grain on paper \(mm\)$|scale$|page (switch|back|one)$|strip move|strip label|Hide$|Show$|Section scale|Sample scale|Use shared scale|Automatic sample scale|Join$|grain move|Unplace |Re-pack |re-run |arrange (drag|corner|Position|Width|Height|Piece)|Fit width$|Reset size$|Rotate |Auto-arrange$|item (text|move|resize|font|colour|Font|Rotation)|label (drag|size))/.test(name)) expected={kind:'changed',before:await readDisplayedPageSvg(page,false).catch(()=>'')};
    return run(`${category}: ${name}`,action,expected);
    }catch(error){return run(`${category}: ${name}`,async()=>{throw error;});}
  };
  const edit=call;
  const notApplicable=(name:string)=>{const line=printSpeedRecord({name:`${category}: ${name}`,rate,status:'not applicable on this mount'});lines.push(line);console.log(JSON.stringify(line));};
  const click=async(target:Locator)=>{
    if(!await target.count())throw new Error('Control is not available on this page');
    if(!await target.isEnabled()) {
      const reason=await target.getAttribute('title') || 'This action is unavailable in the current layout';
      await page.evaluate(reason=>{const s=(window as any).__speed;s.start=performance.now();s.lastChange=s.start;s.armed=false;s.refused=reason;},reason);return;
    }
    await target.click();
  };
  const runButton=(name:string)=>edit(name,()=>click((['Auto-arrange','Back to automatic'].includes(name)
    ? page.getByTestId('arrange-toolbar').getByRole('button',{name,exact:true})
    : page.getByTestId('print-controls-scroll').locator('[data-strip-edit-controls]').getByRole('button',{name,exact:true})).first()));
  const savedSpots=savedPrintSpots(record);
  console.log(JSON.stringify({category,saved_spots:record.grainatlas_ui?.spots?.length??0,placed_candidates:savedSpots.length}));
  const goToPage=async(index:number)=>{
    const pager=page.locator('.pager .num');
    const current=()=>pager.textContent().then(text=>Number(text?.split('/')[0])-1);
    for(let at=await current();at!==index;at=await current()) {
      await page.getByRole('button',{name:at<index?'Next page':'Previous page',exact:true}).click();
      await expect.poll(current).toBe(at+(at<index?1:-1));
      await expect(page.getByTestId('layout-view')).toHaveAttribute('data-print-ready','true');
    }
  };
  const visitSpotPage=async(named=false)=>{
    const value=await page.evaluate(async()=>{
      const oracle=(window as any).__freshPrintPage;
      if(!oracle)throw Error('Page verification is unavailable');
      return (await oracle()).pageAreas as string[][];
    });
    const index=firstSpotPage(value,savedSpots,named);
    if(index>=0)await goToPage(index);
    return index>=0;
  };
  const spotStep=async(name:string,action:()=>Promise<unknown>,named=false,expected?:unknown)=>{
    try {
      if(!await visitSpotPage(named)){notApplicable(name);return false;}
      await call(name,action,expected);return true;
    }catch(error){await call(name,async()=>{throw error;});return true;}
    finally{try{await goToPage(0);}catch(error){await call(`return to page one after ${name}`,async()=>{throw error;});}}
  };
  if(category==='automatic') {
    for(const template of ['header','side','corner','bottom','strip'])await call(`template ${template}`,()=>page.getByTestId(`quick-layout-${template}`).click());
    for(const [id,value] of [['page-spots','none'],['page-spots','placed'],['page-spot-names','short'],['page-spot-names','full']]) {
      await spotStep(`${id} ${value}`,()=>page.getByTestId(id).selectOption(value),id==='page-spot-names');
    }
    await call('grain numbers',()=>page.getByTestId('grain-numbers').click());
    await call('template header for details',()=>page.getByTestId('quick-layout-header').click());
    await call('details open',()=>page.getByTestId('sample-details').click());
    await call('details typing',async()=>{for(const note of await page.getByTestId('sample-details-dialog').getByTestId('sample-detail-note').all())await note.fill(`Invented ${mode} details`);});
    await call('details done',()=>page.getByTestId('sample-details-done').click());
    for(const [label,value] of [['Paper',mode==='automatic'?'a3':'a4'],['Orientation',mode==='automatic'?'portrait':'landscape']])await call(label,async()=>{await page.getByLabel(label,{exact:true}).selectOption(value);await page.getByTestId('sheets').click();});
    for(const [label,value] of [['Margin (mm)',mode==='automatic'?'9':'8'],['Largest grain on paper (mm)',mode==='automatic'?'55':'60']])await call(label,async()=>{await number(page,label,value);await page.getByTestId('sheets').click();});
    await call('scale',async()=>{await page.getByTestId('sheet-scale').fill(mode==='automatic'?'3.5':'4');await page.getByTestId('sheets').click();});
    for(const name of ['Zoom in','Zoom out','Fit'])await call(name,()=>page.getByRole('button',{name,exact:true}).last().click());
    await call('page switch',()=>page.getByTestId('next-page').click());
    await call('page back',()=>page.getByRole('button',{name:'Previous page',exact:true}).click());

  }
  if(category==='zoom and navigation') {
    // Keep the original 33-page settings; exercise the exact former failure
    // after every zoom-in/zoom-out/Fit sequence, in both directions.
    const total=Number((await page.locator('.pager .num').textContent())?.split('/')[1]);
    expect.soft(total).toBeGreaterThan(0);
    const steps=process.env.PRINT_SPEED_FULL==='1'?total-1:Math.min(5,total-1);
    for(const direction of [1,-1])for(let step=0;step<steps;step++) {
      for(const name of ['Zoom in','Zoom in','Zoom out','Fit'])await call(`page ${direction>0?step+1:steps+1-step}: ${name}`,()=>page.getByRole('button',{name,exact:true}).last().click());
      await call(direction>0?'page switch':'page back',()=>page.getByRole('button',{name:direction>0?'Next page':'Previous page',exact:true}).click());
    }
  }
  if(category==='strips and pages') {
    await call('enter layout editor',()=>page.getByTestId('layout-edit-mode').click());
  const band=page.getByTestId('strip-block').first();
  await edit('select strip',()=>band.click());
  await edit('strip move',()=>drag(page,band));
  await edit('crop',()=>page.getByTestId('crop-edge-0').first().press('ArrowRight'));
  await edit('crop finish',()=>page.getByTestId('crop-edge-0').first().press('Enter'));
  // Current page designs keep this label for the piece list and do not print
  // it, so the visible answer is the message, never a refusal or a page change.
  await edit('strip label message',async()=>{
    const started=Date.now();await number(page,'Strip label','Invented strip');
    await expect(page.getByTestId('layout-edit-status')).toContainText('Strip label saved');
    const elapsed=Date.now()-started;console.log(JSON.stringify({name:'strip label message',elapsed}));
    if(rate===1)expect.soft(elapsed,'strip label message').toBeLessThan(1000);
    await expect(page.locator('[data-print-refusal]')).toHaveCount(0);
  },{kind:'observe'});
  await runButton('Hide');
  await edit('select hidden strip',()=>page.getByLabel('Hidden strips',{exact:true}).selectOption({index:1}));
  await runButton('Show');
  for(const name of [/^Lock row /,/^Unlock row /])await edit(String(name),()=>page.getByRole('button',{name}).first().click());
  for(const [label,value] of [['Section scale (µm/mm)','4'],['Sample scale (µm/mm)','5']])await edit(label,()=>number(page,label,value));
  await runButton('Use shared scale');await runButton('Automatic sample scale');
  await edit('show grain bounds for split',()=>page.getByTestId('select-grains').click());
  let cut:{key:string;fraction:{x:number;y:number};horizontal:boolean}|null=null;
  // Select an actual free gap before timing Split, on either axis. Each setup
  // selection is reported too; dense first bands are not assumed to have a gap.
  const thumbs=page.getByTestId('page-thumb');
  try {
  for(let sheet=0;sheet<await thumbs.count() && !cut;sheet++) {
    if(sheet)await edit(`split candidate page ${sheet+1}`,()=>thumbs.nth(sheet).click());
    const candidates=await page.getByTestId('layout-grain').evaluateAll(nodes=>[...new Set(nodes.map(n=>n.getAttribute('data-band')))]);
    for(let candidate=0;candidate<candidates.length && !cut;candidate++) {
      const target=page.getByTestId('layout-grain').and(page.locator(`[data-band=${JSON.stringify(candidates[candidate])}]`)).first();
      await edit(`split candidate band ${sheet+1}.${candidate+1}`,()=>target.click());
      const bands=page.getByTestId('strip-band');
      for(let i=0;i<await bands.count() && !cut;i++) {
        const gap=await bands.nth(i).evaluate(element=>{
          const band=element.getBoundingClientRect(),group=element.closest('[data-strip]'),key=element.closest('[data-band]')?.getAttribute('data-band');
          const grains=[...(group?.querySelectorAll('[data-testid=layout-grain]') ?? [])].filter(g=>g.getAttribute('data-band')===key).map(g=>g.getBoundingClientRect());
          for(const horizontal of [false,true]) {
            const lo=horizontal?'top':'left',hi=horizontal?'bottom':'right',sorted=[...grains].sort((a,b)=>a[lo]-b[lo]);
            let right=sorted[0]?.[hi] ?? band[hi];
            for(const grain of sorted.slice(1)) {
              const at=(grain[lo]+right)/2;
              if(grain[lo]-right>2 && at>band[lo]+1 && at<band[hi]-1)return {key:key!,horizontal,fraction:horizontal?{x:.5,y:(at-band.top)/band.height}:{x:(at-band.left)/band.width,y:.5}};
              right=Math.max(right,grain[hi]);
            }
          }
          return null;
        });
        if(gap)cut=gap;
      }
    }
  }
  if(cut) {
  await runButton('Split');
  if(cut)await edit('split direction',async()=>{const field=page.getByLabel('Horizontal line',{exact:true});if(await field.isChecked()===cut!.horizontal){await field.focus();await field.press(' ');}await field.setChecked(cut!.horizontal);});
  await edit('split line',async()=>{
    if(!cut)throw new Error('No band on this mount has a free interior split gap');
    const target=page.locator(`g[data-band=${JSON.stringify(cut.key)}]`).getByTestId('strip-band');
    const box=await target.boundingBox();if(!box)throw new Error('The split band is no longer visible');
    await target.click({position:{x:box.width*cut.fraction.x,y:box.height*cut.fraction.y}});
    await expect(page.getByTestId('layout-edit-status')).toHaveAttribute('data-layout-edits',/"op":"split"/);
  });
  if(await page.getByTestId('layout-edit-status').getAttribute('data-layout-edits').then(value=>value?.includes('"op":"split"')))await runButton('Join');
  else await edit('Join',async()=>{throw new Error('Split did not create two pieces; Join cannot be measured');});
  }else {for(const name of ['Split','split direction','split line','Join'])notApplicable(name);}
  }catch(error){await edit('split setup failure',async()=>{throw error;});}
  await edit('grain mode',()=>page.getByTestId('select-grains').click());
  await edit('grain select',()=>page.getByTestId('layout-grain').first().click());
  await edit('grain move',()=>drag(page,page.getByTestId('layout-grain').first()));
  await runButton('Unplace selected grains');
  for(const key of ['ControlOrMeta+z','ControlOrMeta+Shift+z'])await edit(key,()=>page.keyboard.press(key));
  await runButton('Re-pack the others');
  await edit('re-run unlocked',()=>page.keyboard.press('ControlOrMeta+Shift+r'));
  for(const name of ['Add page','Page earlier','Page later','Remove empty page'])await runButton(name);
  await edit('page one',()=>page.locator('[data-testid=page-thumb][data-sheet="0"]').click());

  }
  if(category==='arrange') {
    const band=page.getByTestId('strip-block').first(),toolbar=page.getByTestId('arrange-toolbar');
    await edit('arrange',()=>page.getByTestId('arrange-mode').click());
    await edit('arrange select',()=>page.locator('[aria-label="Piece list"]').getByRole('button').first().click());
    const edits=()=>page.getByTestId('layout-edit-status').getAttribute('data-layout-edits').catch(()=>null);
    const measure=async(name:string,action:()=>Promise<unknown>,deliberateRefusal=false)=>{
      const before=await edits(),line=await edit(name,action);
      if(!process.env.PRINT_SPEED_PROJECT){
        expect.soft('refused' in line && !!line.refused,`${name}: ${deliberateRefusal?'deliberate refusal':'applied'}`).toBe(deliberateRefusal);
        if(!deliberateRefusal)expect.soft(await edits(),`${name}: a real layout edit`).not.toBe(before);
      }
      if(await edits()!==before)await edit(`restore piece after ${name}`,()=>toolbar.getByRole('button',{name:'Undo',exact:true}).click(),{kind:'observe'});
    };
    let values:ReturnType<typeof arrangeSpeedValues>|undefined;
    const setupBefore=await edits();
    const setupLine=await edit('prepare fitting size',async()=>{
      const read=async(label:string)=>Number(await page.getByLabel(label,{exact:true}).inputValue());
      values=arrangeSpeedValues({x:await read('Position x (mm)'),y:await read('Position y (mm)'),width:await read('Width (mm)'),height:await read('Height (mm)'),scale:await read('Piece scale')});
      await number(page,'Width (mm)',String(values.setupWidth));
    });
    if(!process.env.PRINT_SPEED_PROJECT){
      expect.soft(setupLine.refused,'first-piece size setup must apply').toBeFalsy();
      expect.soft(await edits(),'first-piece size setup saves a real edit').not.toBe(setupBefore);
    }
    await measure('arrange drag',async()=>{
      // Convert paper mm to screen px at the current fit/zoom. The old 4,3 px
      // gesture is inside the 2 mm snap tolerance after fitting-size setup.
      const paper=page.getByTestId('page'),box=await paper.boundingBox();
      const width=await paper.evaluate(el=>Number(el.getAttribute('viewBox')?.split(/\s+/)[2]));
      if(!box || !width)throw Error('Missing Arrange paper coordinates');
      await drag(page,band,8*box.width/width,6*box.width/width);
    });
    await measure('Fit width',()=>click(page.getByRole('button',{name:'Fit width',exact:true})));
    // Fit-width pieces deliberately reject corner resizing. Undo only a real
    // setup edit. The invented mount must accept every fitting operation.
    const beforeFit=await edits();await runButton('Fit width');
    await measure('full-width explanation',()=>drag(page,page.getByTestId('resize-corner-2'),4,3),true);
    if(await edits()!==beforeFit)await edit('restore piece after full-width setup',()=>toolbar.getByRole('button',{name:'Undo',exact:true}).click(),{kind:'observe'});
    await measure('arrange corner resize',()=>drag(page,page.getByTestId('resize-corner-2'),4,3));
    for(const label of ['Position x (mm)','Position y (mm)','Width (mm)','Height (mm)','Piece rotation','Piece scale'])await measure(`arrange ${label}`,async()=>{
      const field=values?.fields.find(([name])=>name===label);if(!field)throw Error('Fitting size setup failed');
      await number(page,label,String(field[1]));
    });
    for(const name of ['Reset size','Rotate left 90 degrees','Rotate right 90 degrees','Auto-arrange'])await measure(name,()=>click(name==='Auto-arrange'?toolbar.getByRole('button',{name,exact:true}):page.getByRole('button',{name,exact:true})));
    await edit('Back to automatic',async()=>{
      await click(toolbar.getByRole('button',{name:'Back to automatic',exact:true}));
      const dialog=page.getByRole('dialog',{name:'Back to automatic',exact:true});
      if(await dialog.isVisible())await dialog.getByRole('button',{name:'Drop edits',exact:true}).click();
    },{kind:'observe'});
  }
  if(category==='items and labels') {
  await edit('page items',()=>page.getByTestId('layout-edit-mode').click());
  const inspector=page.getByTestId('item-inspector');
  await edit('item add',()=>inspector.getByTitle('Add a text box',{exact:true}).click());
  const item=page.locator('[data-testid="page-item"][data-item-id^="added."]').first();
  await edit('item text',async()=>{await item.dblclick();await page.getByTestId('page-item-text-editor').fill('Invented text');await page.getByTestId('item-inspector').click({position:{x:2,y:2}});});
  await edit('item move',()=>drag(page,item));
  const itemBox=await item.evaluate(el=>({id:el.getAttribute('data-item-id'),before:['x','y','width','height'].map(key=>el.getAttribute(key)).join(',')})).catch(()=>({id:'missing',before:''}));
  await edit('item resize',()=>drag(page,page.getByTestId('item-handle-e').first(),12,0),{kind:'item-box',...itemBox});
  expect.soft(await page.locator('[data-print-refusal]').count(),'item resize accepted').toBe(0);
  for(const [label,value] of [['Font size in points','11'],['Rotation in degrees','5']])await edit(`item ${label}`,()=>number(inspector,label,value));
  await edit('item font',()=>inspector.getByLabel('Font family',{exact:true}).selectOption('plex-serif'));
  await edit('item colour',()=>inspector.getByLabel('Custom text colour picker',{exact:true}).fill(mode==='automatic'?'#135790':'#975310'));
  await edit('show automatic controls',()=>page.getByRole('button',{name:'Switch to automatic layout',exact:true}).click());
  const spotSheetApplicable=await spotStep('spot sheet',()=>page.getByTestId('style-spots').check());
  await spotStep('label mode',async()=>{await page.getByTestId('move-labels').check();await expect(page.getByTestId('spot-label-handle').first()).toBeVisible();},true);
  await spotStep('label drag',()=>drag(page,page.getByTestId('spot-label-handle').first().locator('rect'),18,12),true);
  // Read label size on the selected spot page before arming the recorder.
  let size=4;
  try {
    if(await visitSpotPage(true)) {
      const shown=await readDisplayedPageSvg(page,false);
      const prior=await page.evaluate(svg=>Number(new DOMParser().parseFromString(svg,'image/svg+xml').querySelector('text[data-spot-label]')?.getAttribute('font-size')),shown);
      size=prior<2.8?4:1.6;
    }
    await goToPage(0);
  }catch(error){await call('label size setup',async()=>{throw error;});}
  await spotStep('label size',()=>number(page,'Label size (mm)',String(size)),true,{kind:'label-size',size});
  if(spotSheetApplicable)await edit('return to sheets',()=>page.getByTestId('style-sheets').check());
  else notApplicable('return to sheets');

  }
  await info.attach('print-speed.json',{body:JSON.stringify({rate,directory,category,lines}),contentType:'application/json'});
 });
}
