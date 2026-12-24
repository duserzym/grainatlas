import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Execute the recorder's production callbacks in Node without a browser/port.
const source=readFileSync(new URL('../../e2e/print-speed.spec.ts',import.meta.url),'utf8');
const parsed=ts.createSourceFile('speed.ts',source,ts.ScriptTarget.Latest,true);
assert.equal(parsed.parseDiagnostics.length,0);
const functions=parsed.statements.filter(n=>ts.isFunctionDeclaration(n) && ['instrument','arm'].includes(n.name?.text)).map(n=>n.getText(parsed)).join('\n');
const js=ts.transpileModule(functions,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
function recorder() {
  const listeners=new Map(),attributes=new Map();let frame,reads=0,missingReads=0;
  const refusal={getAttribute:key=>attributes.get(key) ?? null};
  const context=vm.createContext({window:{},performance:{now:()=>200},devicePixelRatio:1,
    document:{addEventListener:(name,fn)=>listeners.set(name,fn),querySelector:selector=>selector==='[data-print-refusal]'?(attributes.has('data-print-refusal')?refusal:null):selector==='[data-testid="empty-page-offer"]'?{}:null,querySelectorAll:()=>[]},
    PerformanceObserver:class {observe(){}},MutationObserver:class {observe(){}disconnect(){}},HTMLImageElement:class {},requestAnimationFrame:fn=>frame=fn});
  const page={addInitScript:async fn=>{if(typeof fn==='function')vm.runInContext(`(${fn.toString()})()`,context);},
    evaluate:async(fn,arg)=>{context.argument=arg;return vm.runInContext(`(${fn.toString()})(argument)`,context);},
    getByTestId:()=>({count:async()=>{missingReads++;return 0;}})};
  const functions=new Function('displayedPageSvg','readDisplayedPageSvg',`${js};return {instrument,arm};`)(()=>{},()=>{reads++;throw Error('No page exists');});
  return {page,functions,context,listeners,attributes,frame:now=>frame(now),get reads(){return reads;},get missingReads(){return missingReads;}};
}
test('opening records the Print Layout click before work and never waits for a nonexistent page',async()=>{
  const r=recorder();await r.functions.instrument(r.page);await r.functions.arm(r.page,'opening');
  assert.equal(r.reads,0);assert.equal(r.missingReads,1);
  r.listeners.get('pointerdown')({type:'pointerdown',timeStamp:100});assert.equal(r.context.window.__speed.start,0);
  r.listeners.get('click')({type:'click',timeStamp:120});assert.equal(r.context.window.__speed.start,120);
  r.listeners.get('input')({type:'input',timeStamp:180});assert.equal(r.context.window.__speed.start,120);
});
test('only a new refusal belongs to the measured edit, including a repeated identical message',async()=>{
  const r=recorder();await r.functions.instrument(r.page);
  r.attributes.set('data-print-refusal','Invented collision');r.attributes.set('data-print-refusal-sequence','1');
  await r.functions.arm(r.page,'move');r.listeners.get('pointerdown')({type:'pointerdown',timeStamp:100});r.frame(210);
  assert.equal(r.context.window.__speed.refused,undefined);
  r.attributes.set('data-print-refusal-sequence','2');r.frame(220);
  assert.equal(r.context.window.__speed.refused,'Invented collision');
});
test('opening instrumentation counts planning and retiming separately; a minute-only render cannot increment __openingCalls',async()=>{
  const opening=ts.createSourceFile('opening.ts',readFileSync(new URL('../../e2e/print-opening.spec.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true);
  const fn=opening.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='instrument');
  const code=ts.transpileModule(fn.getText(opening),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  const sent=[],delayed=[];
  class Worker {postMessage(message){sent.push(message);}}
  const context=vm.createContext({window:{},Worker,setTimeout:fn=>delayed.push(fn)});
  const install=new Function(`${code};return instrument;`)();
  await install({addInitScript:async fn=>vm.runInContext(`(${fn.toString()})()`,context)});
  const worker=new Worker();
  worker.postMessage({op:'printSheets',args:{params:{printed:'2026-12-23 12:00 UTC'}}});
  worker.postMessage({op:'printPlanRender',args:{plan:{params:{printed:'2026-12-23 12:01 UTC'}}}});
  assert.equal(context.window.__openingCalls,1);assert.equal(context.window.__retimeCalls,1);
  assert.equal(sent.length,1);assert.equal(delayed.length,1);delayed[0]();assert.equal(sent.length,2);
});
