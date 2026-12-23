// Manual only. Generate: PRINT_PERF_ATLAS=1 cargo run --release -p grainatlas-core --example print_perf -- target/print-perf/synthetic
// PERF_PRINT_OPEN=1 [PRINT_PROJECT_PATH=/path/to/atlas/project.json] pnpm exec playwright test --config=playwright.perf.config.ts e2e/perf-print-open.spec.ts
import {test,expect} from '@playwright/test';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {mockServer,server} from './print-fixture';
test.use({launchOptions:{args:['--disable-gpu','--disable-gpu-compositing','--use-gl=swiftshader','--use-angle=swiftshader']}});
for(const rate of [1,4,6]) test(`manual print opening at ${rate}x CPU`,async({page},info)=>{
  test.skip(!process.env.PERF_PRINT_OPEN,'Manual CPU measurement, requires an explicitly started local server.');test.setTimeout(300_000);
  const input=process.env.PRINT_PROJECT_PATH ?? '../target/print-perf/synthetic/atlas/project.json';
  const record=JSON.parse(await readFile(input,'utf8')),directory=path.dirname(path.resolve(input));
  await mockServer(page,{directory});
  const cdp=await page.context().newCDPSession(page);await cdp.send('Emulation.setCPUThrottlingRate',{rate});
  await page.addInitScript(()=>{
    const w=window as any;w.__printOpen={startAt:Infinity,stages:[],workers:[],longestBlock:0,frames:[],longTasks:[]};
    new PerformanceObserver(list=>{for(const e of list.getEntries()){if(e.startTime<w.__printOpen.startAt)continue;w.__printOpen.longestBlock=Math.max(w.__printOpen.longestBlock,e.duration);w.__printOpen.longTasks.push({at:e.startTime,ms:e.duration});}}).observe({type:'longtask',buffered:true});
    let previous=performance.now();function frame(now:number){if(now>=w.__printOpen.startAt)w.__printOpen.frames.push(now-previous);previous=now;requestAnimationFrame(frame);}requestAnimationFrame(frame);
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      constructor(...args:ConstructorParameters<typeof Worker>){super(...args);const pending=new Map<number,{op:string;action?:string;at:number}>();const send=this.postMessage.bind(this);this.postMessage=((m:any,...rest:any[])=>{if(m?.op)pending.set(m.id,{op:m.op,action:m.args?.action,at:performance.now()});send(m,...rest as [any]);}) as typeof this.postMessage;this.addEventListener('message',event=>{const p=pending.get(event.data?.id);if(p&&!event.data?.progress&&p.at>=w.__printOpen.startAt){w.__printOpen.workers.push({...p,ms:performance.now()-p.at});pending.delete(event.data.id);}});}
    };
    let last='';new MutationObserver(()=>{const status=document.querySelector('[data-testid=print-opening],[data-testid=print-screen-progress]')?.textContent?.trim()??'';if(status!==last){w.__printOpen.stages.push({at:performance.now(),text:status});last=status;}}).observe(document,{subtree:true,childList:true,characterData:true});
  });
  await page.goto(`/?server=${encodeURIComponent(server)}&project=${record.uuid}&mount=${record.upbdb.mount_id??'20000000-0000-4000-8000-000000000001'}`);
  await page.getByTestId('edit-copy').click();
  const nav=page.getByRole('navigation',{name:'Screens'});const begin=await page.evaluate(()=>{const s=(window as any).__printOpen;s.startAt=performance.now();s.stages=[];s.workers=[];s.frames=[];s.longTasks=[];s.longestBlock=0;return s.startAt;});
  await nav.getByRole('button',{name:'Print Layout',exact:true}).click();
  await expect(page.getByTestId('page')).toBeVisible({timeout:240_000});const frames=await page.evaluate(()=>performance.now());
  await expect.poll(()=>page.evaluate(()=>(window as any).__printOpen.workers.some((v:any)=>v.op==='printTask'&&v.action==='screen')),{timeout:240_000}).toBe(true);
  await expect(page.getByTestId('print-screen-progress')).toHaveCount(0,{timeout:240_000});
  const sharp=await page.evaluate(()=>performance.now());
  const state=await page.evaluate(()=>(window as any).__printOpen);
  await mkdir('../target/print-perf/browser',{recursive:true});
  await writeFile(`../target/print-perf/browser/open-${rate}x.json`,JSON.stringify({cpuRate:rate,softwareGL:true,framesMs:frames-begin,sharpMs:sharp-begin,...state},null,2));
  await info.attach('opening-stages',{body:JSON.stringify(state),contentType:'application/json'});
  // These are measured goals, not an assertion that a Mac throttle models a real lab PC.
  expect(state.workers.filter((v:any)=>v.op==='printSheets')).toHaveLength(1);
});
