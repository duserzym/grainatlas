import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {compileModule} from 'svelte/compiler';
import '../../../scripts/perf/store-loader.mjs';
const layout=readFileSync(new URL('../screens/Layout.svelte',import.meta.url),'utf8');
const section=(start,end)=>{const at=layout.indexOf(start),to=layout.indexOf(end,at);assert.ok(at>=0&&to>at,start);return layout.slice(at,to);};
const script=layout.slice(layout.indexOf('>')+1,layout.indexOf('</script>'));
const ast=ts.createSourceFile('Layout.ts',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const declarations=(names)=>ast.statements.filter(n=>ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>names.includes(d.name.getText(ast)))).map(n=>n.getText(ast)).join('\n');
const harness=`
import {presentedPrintPlan,presentedPrintEdits,printCutMatches} from '${new URL('./print-presentation.ts',import.meta.url).href}';
import {tick} from '${import.meta.resolve('svelte')}';
import {printProjectJson} from '${new URL('./print-project.ts',import.meta.url).href}';
export function createDisplay(core,persistence=()=>Promise.resolve()) {
 const app=$state({busy:null,readOnly:false,core:Promise.resolve(core),project:{sample_metadata:{},print_items:undefined},spots:[],printLabels:{size_mm:1,pins:{}},grains:{},tone:{},error:null,dirty:false});
 app.persist=()=>{};app.checkpoint=()=>{};
 let destroyed=false,result={},pageIdx=0,style='spots',sheetMode='grains',renderedGeometry='',displayRequest=0,madeControls,madeWith;
 let automaticPlan={meta:{sample_metadata:{}},params:{}},sheets={plan:automaticPlan};
 const stripEditing=false;let pageReady=$state(true);
 const sheet={spots:'placed',spot_names:'full',grain_labels:false},history={count:0},unreadablePrint=false;
 const stripEditor={setPrintDisplay:persistence,setPageDesign:persistence};
 const isSheetsStyle=()=>true,geometryKey=()=>'',controls=()=>({}),fingerprint=()=>'',spotDisplay=p=>({...p}),readItems=()=>null,readPrintEdits=()=>null;
 const publishedPrintTones=state=>state.tone,revision=v=>v.length;
 let installs=0;const showSheets=()=>installs++;
 const generateSheets=async()=>{};
 ${declarations(['displayKey','displayFailure','editorPending','refreshPending','settingsPending','displayPending','displayReadyPending','pending'])}
 let renderedDisplay=$state(displayKey());
 ${section('  async function refreshLabels()', '  $effect(() => {\n    const key = displayKey();')}
 ${section('  async function changePrintDisplay()', '  function saveItemDefault()')}
 return {refresh:refreshLabels,settings:changePrintDisplay,get pending(){return pending;},get debug(){return {refreshPending,editorPending,settingsPending,renderedDisplay,key:displayKey()};},get failedKey(){return displayFailure;},get error(){return app.error;},get installs(){return installs;},get app(){return app;},
  ready(value){pageReady=value;},size(value){app.printLabels={...app.printLabels,size_mm:value};},pin(){app.printLabels={...app.printLabels,pins:{invented:[5,6]}};},details(){app.project.sample_metadata={Invented:{description:'Invented text'}};}};
}`;
const js=ts.transpileModule(harness,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
const code=compileModule(js,{filename:'print-pending.svelte.ts',generate:'client'}).js.code.replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')));
const {createDisplay}=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const started=async(releases,display)=>{for(let n=0;n<100&&!releases.length;n++)await Promise.resolve();assert.ok(releases.length,display.error??'render must start');};
test('labels and sample details become pending in the input turn and stay pending through a superseded reply',async()=>{
 for(const action of ['size','pin','details']) {
  const releases=[],cancelled=[];
  const display=createDisplay({printPlanRender:()=>new Promise(resolve=>releases.push(resolve)),printTask:async id=>cancelled.push(id),loadProject:async()=>{}});
  assert.equal(display.pending,false);display[action](2);assert.equal(display.pending,true,'before timer or worker');
  const first=display.refresh();await started(releases,display);
  display.size(3);releases.shift()({job_id:1});await first;
  assert.equal(display.pending,true,'old reply cannot clear the changed key');assert.equal(display.installs,0);assert.deepEqual(cancelled,[1]);
  const last=display.refresh();await started(releases,display);releases.shift()({job_id:2});await last;
  assert.equal(display.installs,1);assert.equal(display.pending,false,JSON.stringify(display.debug));
 }
});
test('settings stay pending across the persistence-to-render handoff and only clear after installation',async()=>{
 let stored;const saved=new Promise(resolve=>stored=resolve),releases=[];
 const display=createDisplay({printPlanRender:()=>new Promise(resolve=>releases.push(resolve))},()=>saved);
 const editing=display.settings();assert.equal(display.pending,true);
 stored();await started(releases,display);assert.equal(display.pending,true);
 releases.shift()({job_id:1});await editing;assert.equal(display.pending,false);assert.equal(display.installs,1);
});
test('a failed label refresh reports its error, retains the old result and cannot expose it as current',async()=>{
 let fail=true;const display=createDisplay({printPlanRender:async()=>{if(fail)throw Error('Invented label failure');return {job_id:2};}});
 display.size(2);await display.refresh();assert.match(display.error,/Invented label failure/);
 assert.equal(display.installs,0);assert.equal(display.pending,true);assert.ok(display.failedKey);
 fail=false;display.size(3);await display.refresh();assert.equal(display.failedKey,'');assert.equal(display.pending,false);
});
test('an automatic label reply stays pending until its sharp page is installed',async()=>{
 const display=createDisplay({printPlanRender:async()=>{display.ready(false);return {job_id:1};}});
 display.size(2);await display.refresh();assert.equal(display.installs,1);assert.equal(display.pending,true);
 display.ready(true);assert.equal(display.pending,false);
});
