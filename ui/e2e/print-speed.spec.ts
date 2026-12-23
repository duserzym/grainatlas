import {test,expect as baseExpect,type Page,type Locator} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {mockServer,server} from './print-fixture';
import {printSpeedFixture} from './print-speed-fixture';
import {displayedPageSvg,readDisplayedPageSvg} from './displayed-page';

const expect=baseExpect.configure({timeout:15_000});
test.use({actionTimeout:15_000,navigationTimeout:15_000});
const rate=Number(process.env.PRINT_SPEED_RATE ?? 1);
async function instrument(page:Page) {
  await page.addInitScript({content:`window.__readDisplayedPageSvg = ${displayedPageSvg.toString()}`});
  await page.addInitScript(()=>{
    const w=window as any;
    w.__speed={name:'',armed:false,start:0,response:null,visible:null,sharp:null,ready:null,longest:0,blurred:false,blank:false,missing:false,pending:new Set(),frames:0,actionDone:0,lastWork:0,stable:0};
    const state=()=>w.__speed;
    const begin=(event:Event)=>{const s=state();if(s.armed && !s.start){s.start=event.timeStamp;s.armed=false;}};
    for(const event of ['pointerdown','input','change','keydown'])document.addEventListener(event,begin,true);
    new PerformanceObserver(list=>{const s=state();for(const e of list.getEntries())if(s.start && e.startTime+e.duration>=s.start)s.longest=Math.max(s.longest,e.duration);}).observe({type:'longtask',buffered:true});
    const send=Worker.prototype.postMessage,terminate=Worker.prototype.terminate;let nextWorker=0;const workers=new WeakMap<Worker,number>(),operations=new Map<string,string>();
    Worker.prototype.terminate=function(this:Worker){const prefix=`${workers.get(this)}:`;for(const key of state().pending)if(key.startsWith(prefix)){state().pending.delete(key);operations.delete(key);}return terminate.call(this);};
    Worker.prototype.postMessage=function(this:Worker,message:any,...args:any[]) {
      if(!workers.has(this)) {
        workers.set(this,++nextWorker);
        this.addEventListener('message',(event:MessageEvent)=>{if(event.data?.progress)return;const s=state();const key=`${workers.get(this)}:${event.data?.id}`,op=operations.get(key);operations.delete(key);if(s.pending.delete(key)){s.lastWork=performance.now();s.sharp=null;s.stable=0;if(s.start && (op==='printCropPixels' || op?.startsWith('printTask:sharp')))s.ready=s.lastWork-s.start;}});
      }
      if(/^print/.test(message?.op)){const s=state();const key=`${workers.get(this)}:${message.id}`;s.candidate=null;s.contentMatched=false;s.pending.add(key);operations.set(key,message.op==='printTask'?`printTask:${message.args?.action}`:message.op);s.lastWork=performance.now();s.sharp=null;s.stable=0;}
      return send.call(this,message,...args as [any]);
    } as typeof send;
    let changed=false,lastPage:Element|null=null,observer:MutationObserver|null=null;
    new MutationObserver(()=>{changed=true;}).observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
    function frame(now:number) {
      const s=state(),host=document.querySelector('[data-testid="page"]');
      const root=host?.shadowRoot ?? host;
      if(root!==lastPage) {observer?.disconnect();observer=new MutationObserver(()=>{changed=true;});if(root)observer.observe(root,{subtree:true,childList:true,attributes:true,characterData:true});lastPage=root as Element;changed=true;}
      if(s.start) {
        s.frames++;
        if(changed && s.response===null)s.response=now-s.start;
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
          const box=image.getBoundingClientRect();
          if(width+1<box.width*devicePixelRatio || height+1<box.height*devicePixelRatio)blur=true;
        }
        // Strip drags and page-item band moves paint a separate bitmap above
        // the stationary page. Audit that moving picture as well as the page.
        for(const image of document.querySelectorAll<HTMLImageElement>('[data-testid="layout-view"] .band-preview img')) {
          const box=image.getBoundingClientRect();if(box.width<=0 || box.height<=0)continue;
          if(!image.complete || !image.naturalWidth || !image.naturalHeight){complete=false;missing=true;continue;}
          if(image.naturalWidth+1<box.width*devicePixelRatio || image.naturalHeight+1<box.height*devicePixelRatio)blur=true;
        }
        if(complete && s.visible===null){s.visible=now-s.start;if(s.ready===null)s.ready=s.visible;}
        const progress=document.querySelector('[data-testid="print-screen-progress"], [data-testid="print-opening"], [data-testid="print-loading"]') || host?.getAttribute('data-print-ready')==='false';
        if(s.expected && host && !s.inspectPending) {
          s.inspectPending=true;
          void w.__readDisplayedPageSvg(host,{inlinePictures:false}).then((svg:string)=>{
            if(state()!==s)return;
            const doc=new DOMParser().parseFromString(svg,'image/svg+xml');
            const text=(selector:string)=>[...doc.querySelectorAll(selector)].map(n=>n.textContent?.trim()).join('|');
            const marks=doc.querySelectorAll('[data-spot-marker], [data-page-item^="spotmarker."]').length;
            const names=text('[data-spot-label], [data-page-item^="spotname."]');
            s.contentMatched = s.expected.kind==='none' ? marks===0 && !names
              : s.expected.kind==='placed' ? marks>0 && !!names
              : s.expected.kind==='names' ? !!names && names!==s.expected.before && [...doc.querySelectorAll('[data-spot-label], [data-page-item^="spotname."]')].every(n=>{const id=n.getAttribute('data-spot-label')??n.getAttribute('data-page-item')?.slice(9);const spot=s.expected.spots.find((spot:any)=>id?.includes(spot.id));return !!spot && n.textContent?.trim()===(s.expected.short?spot.name.split('-').at(-1):spot.name);})
              : s.expected.kind==='numbers' ? (!!doc.querySelector('[data-page-item^="grainlabel."]')===s.expected.checked)
              : s.expected.kind==='text' ? (doc.documentElement.textContent??'').includes(s.expected.text)
              : svg!==s.expected.before;
          }).catch(()=>{s.contentMatched=false;}).finally(()=>{s.inspectPending=false;});
        }
        if(complete && !blur && !progress && !s.pending.size && s.actionDone && (!s.expected || s.contentMatched)) {
          s.candidate ??= now;
          s.stable=(s.stable??0)+1;
          if(s.stable>=2 && now-Math.max(s.candidate,s.actionDone,s.lastWork)>120 && s.sharp===null)s.sharp=s.candidate-s.start;
        }else {s.stable=0;s.candidate=null;s.sharp=null;}
        if(s.name!=='opening' && !empty) {s.blurred ||= blur;s.blank ||= !host || !images.length && !bitmap && !empty;s.missing ||= missing;}
        // Opening begins with a progress view. After the first real picture,
        // losing it is still a blank/missing frame and is not excused.
        else if(s.visible!==null){s.blurred ||= blur;s.blank ||= !host;s.missing ||= missing;}
      }
      changed=false;requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
}
async function arm(page:Page,name:string,expected?:unknown) {
  await page.evaluate(({name,expected})=>{const w=window as any,pending=w.__speed.pending;w.__speed={name,expected,contentMatched:false,armed:true,start:0,response:null,visible:null,sharp:null,ready:null,longest:0,blurred:false,blank:false,missing:false,frames:0,pending,actionDone:0,lastWork:0,stable:0};},{name,expected});
}
async function finish(page:Page,name:string,error?:unknown,remaining=3000) {
  await page.evaluate(()=>{(window as any).__speed.actionDone=performance.now();});
  // A 120 ms observation guard catches delayed 80 ms label work. The reported
  // completion excludes that guard; new work invalidates the earlier candidate.
  // Two stable animation frames, no print worker work, real decoded pictures.
  // This does not wait for unrelated background full-area downloads.
  let waitError='';
  if(!error)try {await page.waitForFunction(()=>(window as any).__speed.sharp!==null,{},{timeout:Math.max(1,remaining)});}catch(e){waitError=String(e);}
  const result=await page.evaluate(()=>{const s=(window as any).__speed;return {name:s.name,ready:s.ready,visible:s.visible,sharp:s.sharp,first_response:s.response,longest_ui_task:s.longest,
    blurred:s.blurred,blank:s.blank,missing:s.missing,frames:s.frames,content_matched:!s.expected||s.contentMatched,started:!!s.start,marks:performance.getEntriesByType('measure').filter(e=>e.startTime>=s.start).map(e=>({name:e.name,ms:e.duration}))};});
  const line={...result,rate,ready_definition:'last required source raster reply, or cached decoded page',picture_check:'decoded source dimensions versus rendered device pixels',...(error||waitError?{error:String(error??waitError)}:{})};
  console.log(JSON.stringify(line));
  expect.soft(line.error,`${name}: action completed`).toBeUndefined();
  expect.soft(result.content_matched,`${name}: expected displayed content`).toBe(true);
  expect.soft(result.started,`${name}: real user input`).toBe(true);
  expect.soft(result.sharp,`${name}: sharp page`).not.toBeNull();
  if(result.sharp!==null)expect.soft(result.sharp,`${name}: sharp latency`).toBeLessThanOrEqual(1000);
  if(result.first_response!==null)expect.soft(result.first_response,`${name}: first response`).toBeLessThanOrEqual(1000);
  expect.soft(result.longest_ui_task,`${name}: UI task`).toBeLessThanOrEqual(50);
  expect.soft([result.blurred,result.blank,result.missing],`${name}: every picture frame`).toEqual([false,false,false]);
  return line;
}
async function number(page:Page|Locator,label:string,value:string) {const field=page.getByLabel(label,{exact:true});await field.fill(value);await field.press('Tab');}
async function drag(page:Page,target:Locator,dx=12,dy=8) {
  const box=await target.boundingBox();if(!box)throw new Error('Missing drag target');
  const x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y+dy,{steps:8});await page.mouse.up();
}

test.describe.configure({mode:'parallel'});
// Each category owns a fresh page and job. A selector/action failure consumes
// at most 15 seconds and is recorded before the next operation starts.
for(const category of ['opening','automatic','strips and pages','arrange, items and labels'] as const) {
 test(`published print speed: ${category}`,async({page,context,browserName},info)=>{
  test.setTimeout(300_000);
  if(browserName!=='chromium')throw new Error('Print speed requires Chromium CPU throttling');
  if(!Number.isFinite(rate)||rate<1)throw new Error('PRINT_SPEED_RATE must be at least 1');
  const directory=await printSpeedFixture(),record=JSON.parse(await readFile(path.join(directory,'project.json'),'utf8'));
  await mockServer(page,{directory,standalone:true});await instrument(page);
  const cdp=await context.newCDPSession(page);await cdp.send('Emulation.setCPUThrottlingRate',{rate});
  await page.goto(`/?server=${encodeURIComponent(server)}&project=${record.uuid}&mount=${record.upbdb.mount_id}`);
  await page.getByTestId('edit-copy').click();
  page.setDefaultTimeout(15_000);
  const lines:unknown[]=[];
  const run=async(name:string,action:()=>Promise<unknown>,expected?:unknown)=>{
    await arm(page,name,expected);const began=Date.now();let error:unknown;
    try{await test.step(name,action,{timeout:15_000});}catch(e){error=e;}
    lines.push(await finish(page,name,error,3000-(Date.now()-began)));
  };
  await run('opening',()=>page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Print Layout',exact:true}).click());
  const mode='automatic';
  const call=async(name:string,action:()=>Promise<unknown>)=>{
    let expected:unknown;
    if(/page-spots|page-spot-names|grain numbers|details done/.test(name)) {
      const svg=await readDisplayedPageSvg(page,false).catch(()=>'');
      const names=await page.evaluate(svg=>{const d=new DOMParser().parseFromString(svg,'image/svg+xml');return [...d.querySelectorAll('[data-spot-label], [data-page-item^="spotname."]')].map(n=>n.textContent?.trim()).join('|');},svg);
      expected=name==='page-spots none'?{kind:'none'}:name==='page-spots placed'?{kind:'placed'}
        :name.startsWith('page-spot-names')?{kind:'names',before:names,short:name.endsWith('short'),spots:record.grainatlas_ui.spots}
        :name==='grain numbers'?{kind:'numbers',checked:!(await page.getByTestId('grain-numbers').isChecked())}
        :{kind:'text',text:`Invented ${mode} details`};
    }
    if(!expected && /^(template |Paper$|Orientation$|Margin \(mm\)$|Largest grain on paper \(mm\)$|scale$|page (switch|back|one)$|strip move|strip label|Hide$|Show$|Section scale|Sample scale|Use shared scale|Automatic sample scale|Join$|grain move|Unplace |Re-pack |re-run |arrange (drag|corner|Position|Width|Height|Piece)|Fit width$|Reset size$|Rotate |Auto-arrange$|item (text|move|resize|font|colour|Font|Rotation)|label (drag|size))/.test(name)) expected={kind:'changed',before:await readDisplayedPageSvg(page,false).catch(()=>'')};
    return run(`${category}: ${name}`,action,expected);
  };
  const edit=call;
  const runButton=(name:string)=>edit(name,()=>page.getByRole('button',{name,exact:true}).click());
  if(category==='automatic') {
    for(const template of ['header','side','corner','bottom','strip'])await call(`template ${template}`,()=>page.getByTestId(`quick-layout-${template}`).click());
    for(const [id,value] of [['page-spots','none'],['page-spots','placed'],['page-spot-names','short'],['page-spot-names','full']])await call(`${id} ${value}`,()=>page.getByTestId(id).selectOption(value));
    await call('grain numbers',()=>page.getByTestId('grain-numbers').click());
    await call('details open',()=>page.getByTestId('sample-details').click());
    await call('details typing',()=>page.getByTestId('sample-details-dialog').getByTestId('sample-detail-note').first().fill(`Invented ${mode} details`));
    await call('details done',()=>page.getByTestId('sample-details-done').click());
    for(const [label,value] of [['Paper',mode==='automatic'?'a3':'a4'],['Orientation',mode==='automatic'?'portrait':'landscape']])await call(label,async()=>{await page.getByLabel(label,{exact:true}).selectOption(value);await page.getByTestId('sheets').click();});
    for(const [label,value] of [['Margin (mm)',mode==='automatic'?'9':'8'],['Largest grain on paper (mm)',mode==='automatic'?'55':'60']])await call(label,async()=>{await number(page,label,value);await page.getByTestId('sheets').click();});
    await call('scale',async()=>{await page.getByTestId('sheet-scale').fill(mode==='automatic'?'3.5':'4');await page.getByTestId('sheets').click();});
    for(const name of ['Zoom in','Zoom out','Fit'])await call(name,()=>page.getByRole('button',{name,exact:true}).last().click());
    await call('page switch',()=>page.getByTestId('next-page').click());
    await call('page back',()=>page.getByRole('button',{name:'Previous page',exact:true}).click());

  }
  if(category==='strips and pages') {
    await call('enter layout editor',()=>page.getByTestId('layout-edit-mode').click());
  const band=page.getByTestId('strip-block').first();
  await edit('select strip',()=>band.click());
  await edit('strip move',()=>drag(page,band));
  await edit('crop',()=>page.getByTestId('crop-edge-0').first().press('ArrowRight'));
  await edit('crop finish',()=>page.getByTestId('crop-edge-0').first().press('Enter'));
  await edit('strip label',()=>number(page,'Strip label','Invented strip'));
  await runButton('Hide');
  await edit('select hidden strip',()=>page.getByLabel('Hidden strips',{exact:true}).selectOption({index:1}));
  await runButton('Show');
  for(const name of [/^Lock row /,/^Unlock row /])await edit(String(name),()=>page.getByRole('button',{name}).first().click());
  for(const [label,value] of [['Section scale (µm/mm)','4'],['Sample scale (µm/mm)','5']])await edit(label,()=>number(page,label,value));
  await runButton('Use shared scale');await runButton('Automatic sample scale');
  await runButton('Split');
  // Grain rectangles expose the exact cut gaps. Switching mode retains Split.
  await edit('show grain bounds for split',()=>page.getByTestId('select-grains').click());
  await edit('split line',async()=>{
    const surface=page.getByTestId('strip-band').first();
    const position=await surface.evaluate(element=>{
      const band=element.getBoundingClientRect(),group=element.closest('[data-strip]'),key=element.closest('[data-band]')?.getAttribute('data-band');
      const grains=[...(group?.querySelectorAll('[data-testid=layout-grain]') ?? [])].filter(g=>g.getAttribute('data-band')===key).map(g=>g.getBoundingClientRect()).sort((a,b)=>a.left-b.left);
      let right=grains[0]?.right ?? band.right;
      for(const grain of grains.slice(1)){if(grain.left-right>2)return {x:(grain.left+right)/2-band.left,y:band.height/2};right=Math.max(right,grain.right);}
      throw new Error('No empty gap on this band for a valid split');
    });await surface.click({position});
  });
  await runButton('Join');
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
  if(category==='arrange, items and labels') {
    const band=page.getByTestId('strip-block').first();
  await edit('arrange',()=>page.getByTestId('arrange-mode').click());
  await edit('arrange select',()=>page.locator('[aria-label="Piece list"]').getByRole('button').first().click());
  await edit('arrange drag',()=>drag(page,band,4,3));
  await edit('arrange corner resize',()=>drag(page,page.getByTestId('resize-corner-2'),4,3));
  for(const [label,value] of [['Position x (mm)','20'],['Position y (mm)','25'],['Width (mm)','60'],['Height (mm)','30'],['Piece rotation','5'],['Piece scale','4']])await edit(`arrange ${label}`,()=>number(page,label,value));
  for(const name of ['Fit width','Reset size','Rotate left 90 degrees','Rotate right 90 degrees','Auto-arrange'])await runButton(name);
  await edit('reset layout',async()=>{await page.getByTestId('arrange-toolbar').getByRole('button',{name:'Back to automatic',exact:true}).click();await page.getByRole('dialog',{name:'Back to automatic',exact:true}).getByRole('button',{name:'Drop edits',exact:true}).click();});
  await edit('page items',()=>page.getByTestId('layout-edit-mode').click());
  const inspector=page.getByTestId('item-inspector');
  await edit('item add',()=>inspector.getByTitle('Add a text box',{exact:true}).click());
  const item=page.locator('[data-testid="page-item"][data-item-id^="added."]').first();
  await edit('item text',async()=>{await item.dblclick();await page.getByTestId('page-item-text-editor').fill('Invented text');await page.getByTestId('item-inspector').click({position:{x:2,y:2}});});
  await edit('item move',()=>drag(page,item));
  await edit('item resize',()=>drag(page,page.getByTestId('item-handle-e').first(),12,0));
  for(const [label,value] of [['Font size in points','11'],['Rotation in degrees','5']])await edit(`item ${label}`,()=>number(inspector,label,value));
  await edit('item font',()=>inspector.getByLabel('Font family',{exact:true}).selectOption('plex-serif'));
  await edit('item colour',()=>inspector.getByLabel('Custom text colour picker',{exact:true}).fill(mode==='automatic'?'#135790':'#975310'));
  await edit('show automatic controls',()=>page.getByRole('button',{name:'Switch to automatic layout',exact:true}).click());
  await edit('spot sheet',()=>page.getByTestId('style-spots').check());
  await edit('label mode',()=>page.getByTestId('move-labels').check());
  await edit('label drag',()=>drag(page,page.getByTestId('spot-label-handle').first()));
  await edit('label size',()=>number(page,'Label size (mm)',mode==='automatic'?'2.5':'2.6'));
  await edit('return to sheets',()=>page.getByTestId('style-sheets').check());

  }
  await info.attach('print-speed.json',{body:JSON.stringify({rate,directory,category,lines}),contentType:'application/json'});
 });
}
