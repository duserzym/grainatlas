// Port-free release profiling: actual Canvas click, rune store/App watcher and
// the window tone listener. Storage is memory-backed; core work is not needed
// for a spot commit. GRAINATLAS_SYNC_BASELINE_DIR selects git-show source copies
// through store-loader, plus App.svelte/Canvas.svelte from that directory.
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import './store-loader.mjs';
import { printBrowserFixture } from './print-browser-fixture.mjs';
const require=createRequire(new URL('../../ui/package.json',import.meta.url));
const ts=require('typescript'),{compileModule,parse}=require('svelte/compiler'),{flush:flushSync}=require('svelte/internal/client');
export const counts={};
globalThis.__placementCount=name=>{counts[name]=(counts[name]??0)+1;};
const hooks=registerHooks({load(url,context,next){
  const result=next(url,context);let source=String(result.source);
  const marks=[['actions.ts',/function grainsKey\([^)]*\)\s*\{/,'polygonKeys'],['project-print.ts',/const copyPrintJson[^\n]*=>\s*/,'recipeCopies'],['project-tone.ts',/export function toneOutliers[^\n]*\{/,'toneScans'],['store.svelte.ts',/snap\(\)\s*\{/,'historySnapshots']];
  for(const [file,pattern,name] of marks)if(url.endsWith('/'+file)) {
    if(name==='recipeCopies')source=source.replace('JSON.parse(JSON.stringify(value))',"(globalThis.__placementCount?.('recipeCopies'), JSON.parse(JSON.stringify(value)))");
    else source=source.replace(pattern,match=>match+`globalThis.__placementCount?.('${name}');`);
  }
  if(url.endsWith('/store.svelte.ts'))source=source.replace(/\$\.snapshot\(\s*(?:\/\/[^\n]*\n\s*)*this\.project\?\.print_sheets\s*\)/g,match=>`(globalThis.__placementCount?.('recipeCopies'), ${match})`);
  return {...result,source};
}});
const root=new URL('../../',import.meta.url);
const read=p=>process.env.GRAINATLAS_SYNC_BASELINE_DIR&&['App.svelte','Canvas.svelte'].includes(path.basename(p))?readFileSync(path.join(process.env.GRAINATLAS_SYNC_BASELINE_DIR,path.basename(p)),'utf8'):readFileSync(new URL(p,root),'utf8');
const canvas=read('ui/src/screens/Canvas.svelte'),appSource=read('ui/src/App.svelte');
const section=(source,start,end)=>{const a=source.indexOf(start),b=source.indexOf(end,a);if(a<0||b<0)throw new Error(start);return source.slice(a,b);};
const nodes=parse(appSource,{modern:true}).instance.content.body;
const watch=nodes.find(n=>appSource.slice(n.start,n.end).includes('const liveKeys = app.liveKeys'));
const harness=`
import {liveKey,liveChanged} from '${new URL('../../ui/src/lib/actions.ts',import.meta.url).href}';
import {bundlePixels} from '${new URL('../../ui/src/lib/bundle-tone.ts',import.meta.url).href}';
import {processingTone} from '${new URL('../../ui/src/lib/tone-table.ts',import.meta.url).href}';
import {untrack} from 'svelte';
export function observe(app){return $effect.root(()=>{${appSource.slice(watch.start,watch.end)}
  $effect(()=>{app.sync.state;app.sync.counts;app.sync.unsynced;app.toneOutliers;});
});}`;
const js=ts.transpileModule(harness,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
const compiled=compileModule(js,{filename:'placement-profile.svelte.ts',generate:'client'}).js.code.replaceAll("'svelte/internal/client'",JSON.stringify(pathToFileURL(require.resolve('svelte/internal/client')).href)).replaceAll("from 'svelte'",`from '${pathToFileURL(require.resolve('svelte')).href}'`);
const {observe}=await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
export async function placementHarness({normalise=false,recipe=false}={}) {
  const {current}=await import('../../ui/src/lib/store.svelte.ts');
  const {appStorage}=await import('../../ui/src/lib/app-storage.ts');
  const {flushWrites}=await import('../../ui/src/lib/deferred-writes.ts');
  const {grainAt,formatName,newId}=await import('../../ui/src/lib/spots.ts');
  const {spotSample}=await import('../../ui/src/lib/grain-owners.ts');
  const {SnapIndex}=await import('../../ui/src/lib/canvas-pointer.ts');
  const {installToneEvents}=await import('../../ui/src/lib/tone-work.ts');
  const doc=new EventTarget(),win=new EventTarget();
  // In the browser this window listener runs after the host's Canvas click.
  const removeEvents=appSource.includes('installToneEvents(document')?installToneEvents(doc,win,flushWrites):()=>{};
  const fixture=read('ui/e2e/support/viewer-perf.ts');
  const make=new Function('project',ts.transpileModule(section(fixture,'  const width =','  const files =')+'\nreturn {project,grains,spots};',{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText);
  const {project,grains,spots}=make(printBrowserFixture().project),app=current();
  project.areas[0].params.tone.grain_norm.enabled=normalise;
  project.grainatlas_ui.tone={a:structuredClone(project.areas[0].params.tone)};
  if(recipe)project.print_sheets={version:3,params:{planner_version:3},edits:[{op:'lock',target:{sheet:0},locked:true}],base_plan:{synthetic:grains}};
  const memory=new Map();appStorage.getItem=k=>memory.get(k)??null;appStorage.setItem=(k,v)=>memory.set(k,v);appStorage.track=(_app,_kind,write)=>write();
  app.loadingProject=true;app.project=project;app.adopt(project);app.pkg=null;app.remote={readOnly:false};app.bundle={a:{sha256:'synthetic',rawCurve:project.areas[0].params.tone,rawDisplay:project.areas[0].params.tone}};
  app.stitched={a:{mosaic:project.areas[0].mosaic}};app.areaId='a';app.tool='spot';app.diameter=80;app.nextN=351;app.link.syncAutomatically=false;app.link.syncOnSave=false;app.clearHistory();app.loadingProject=false;
  const base=JSON.parse(JSON.stringify(app.sync.elements));
  app.sync.draft={uuid:project.uuid,name:project.name,server:'https://synthetic.invalid',mount:project.upbdb.mount_id,base,base_revision:1,synced:true,changes:{spots:0,grains:0,labels:0},pending:null,pixels_base:null,pixels_changed:false,updated_at:'fixed'};
  const stop=observe(app);flushSync();
  // Existing paper edits have already established their history snapshot.
  app.checkpoint();app.clearHistory();flushWrites();flushSync();
  const env={app,current:()=>app,grains,owners:new Map(),sample:'synthetic',areaId:'a',ro:false,isViewer:false,editImage:false,imageTool:null,spotAfterGrain:null,umPerPx:1,k:10,snapHint:null,spotSample,formatName,newId,now:()=>'',patternFor:()=>'{sample}_{n}',grainAt,areaLabel:()=> 'A1',get nextRun(){return app.nextN;},get previousSpot(){return app.spots.at(-1);},snapIndex:new SnapIndex(grains,80),timed:(_name,run)=>run(),setSpotSelection:sel=>{app.selection=sel.ids;}};
  const bind=(start,end,name)=>new Function('env',`with(env){${ts.transpileModule(section(canvas,start,end),{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText};return ${name};}`)(env);
  env.snapped=bind('  function snapped(','  // ---- pointer','snapped');env.makeSpot=bind('  function makeSpot(','  function addSpot(','makeSpot');env.addSpot=bind('  function addSpot(','  function updateSpot(','addSpot');
  env.click=bind('  async function click(','  async function finishLasso(','click');
  const initialCounts={...counts};
  for(const key of Object.keys(counts))delete counts[key];
  const targets=grains.filter((_,i)=>i%3!==0);
  return {
    app, grains, spots, counts, initialCounts,
    flush:()=>flushSync(),
    drain:()=>{flushWrites();flushSync();},
    async place(i) {
      const g=targets[i];
      const work=env.click({x:g.centroid_um[0],y:g.centroid_um[1],ev:{altKey:false}});
      win.dispatchEvent(new Event('pointerup'));
      flushSync();await work;
    },
    dispose() {
      removeEvents();stop();app.loadingProject=true;
      flushWrites();app.sync.dispose();app.stopNumbering();
    }
  };
}
if(process.argv[1]===new URL(import.meta.url).pathname) {
  const h=await placementHarness({normalise:process.argv.includes('--normalise'),recipe:process.argv.includes('--recipe')}),times=[];
  for(let i=0;i<60;i++){const at=performance.now();await h.place(i);times.push(performance.now()-at);}
  times.sort((a,b)=>a-b);console.log(JSON.stringify({baseline:process.env.GRAINATLAS_SYNC_BASELINE_DIR??null,p50:times[30],p95:times[57],counts:h.counts}));h.dispose();
}
