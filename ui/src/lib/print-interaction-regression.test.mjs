import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {compileModule} from 'svelte/compiler';
import {effect_root} from 'svelte/internal/client';
import '../../../scripts/perf/store-loader.mjs';
import * as arrange from './arrange.ts';
import * as strip from './strip-edit.ts';
import {PrintGesture} from './print-gesture.ts';
const client=new URL('index-client.js',import.meta.resolve('svelte')).href;
const {flushSync,untrack,tick}=await import(client);
const {releasePicture}=await import('./print-picture.ts');
function script(path) {
  const text=readFileSync(new URL(path,import.meta.url),'utf8');
  return ts.createSourceFile(path,text.slice(text.indexOf('>')+1,text.indexOf('</script>')),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
}
function named(ast,names) {
  return ast.statements.filter(n=>
    ts.isFunctionDeclaration(n)&&names.includes(n.name?.text) ||
    ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>names.includes(d.name.getText(ast)))
  ).map(n=>n.getText(ast).replace(/^export /,'')).join('\n');
}
const ast=script('../components/ArrangePage.svelte');
const preparation=ast.statements.find(n=>ts.isExpressionStatement(n)&&n.expression.expression?.getText(ast)==='$effect'&&n.getText(ast).includes('owner.complete')).getText(ast);
const readiness=ast.statements.find(n=>ts.isExpressionStatement(n)&&n.expression.expression?.getText(ast)==='$effect'&&n.getText(ast).includes('onready(ready)')).getText(ast);
const logic=named(ast,['prepared','pageReady','pageCurrent','hint','guides','preview','drag','displayedStrips','selected','labels','selectionLabel','shown','group','active','cancel','pressPage','press','update','release']);
const moduleCode=compileModule(ts.transpileModule(`
 const {PrintGesture,untrack,tick,releasePicture,arrange,strip}=globalThis.__printInteraction;
 const {chosen,groupRect,pieceLabels,pieceRect,placed,snapGroup,groupMove,groupScale,clampGroup}=arrange;
 const {sameKey,keyId,contains,intersects,firstFreePlace}=strip;
 const screenPage=()=>undefined;
 export function model(initial,screen,pageFrame){
   let plan=$state.raw(initial),page=$state(0),pages=$state.raw(['first','second']),urls=[];
   let viewportReady=$state(true);let selections=$state([]);const select=keys=>selections=keys,edits=[],edit=(...args)=>edits.push(args),snap=false,PX=6;
   const readyEvents=[],onready=value=>readyEvents.push(value);
   const gesture=new PrintGesture();let releasePrepared=()=>{};
   ${logic}
   ${preparation}
   ${readiness}
   return {press:pressPage,update,release,cancel,edits,readyEvents,get ready(){return pageReady},get current(){return pageCurrent},get prepared(){return prepared},get selections(){return selections},get label(){return selectionLabel},get active(){return active()},set fitted(v){viewportReady=v},set plan(p){plan=p},set source(s){pages=[s,'second']},set page(p){page=p}};
 }
`,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText,{filename:'print-interaction.svelte.ts',generate:'client'}).js.code;
globalThis.__printInteraction={PrintGesture,untrack,tick,releasePicture,arrange,strip};
const {model}=await import(`data:text/javascript;base64,${Buffer.from(moduleCode.replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')))).toString('base64')}`);
delete globalThis.__printInteraction;
const flush=async()=>{for(let i=0;i<12;i++){flushSync();await Promise.resolve();}};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const layout=()=>({paper_mm:[210,297],params:{},sheet_bodies:[{body_rect_mm:[5,20,205,290]},{body_rect_mm:[5,20,205,290]}],strips:[0,1].map(i=>({key:{area:'a',grains_hash:`invented-${i}`,split:0},area:'a',sample:'Invented',label:`band ${i}`,sheet:0,origin_mm:[10+i*50,30],size_mm:[30,20],bands:[]}))});
const pointer=(x,y,type='pointermove')=>({x:x*6,y:y*6,ev:{type,clientX:x*6,clientY:y*6,shiftKey:false,target:{closest:()=>null,getAttribute:()=>null}}});

test('Arrange box selection survives a same-page source/plan refresh before, during and after the drag',async()=>{
  const plan=layout(),replacement=deferred();let app;
  const screen={resolved:source=>source==='first'?'<svg/>':undefined,complete:()=>replacement.promise,fail:e=>{throw e;}};
  const stop=effect_root(()=>{app=model(plan,screen);});
  try {
    await flush();assert.equal(app.current,true);assert.equal(app.ready,true);
    app.source='new labels';app.plan={...plan};await flush();
    assert.equal(app.ready,false);assert.equal(app.current,true,'same displayed page stays interactive');
    assert.equal(app.readyEvents.at(-1),false,'engine completion cannot announce the retained old frame as ready');
    app.press(pointer(8,28,'pointerdown'));app.update(pointer(95,55));
    const shown=app.prepared;replacement.resolve('<svg><text>Sharper labels</text></svg>');await flush();
    assert.equal(app.prepared,shown,'no replacement during selection');assert.equal(app.active,true);
    app.release(pointer(95,55,'pointerup'));await flush();
    assert.equal(app.label,'2 pieces selected');assert.equal(app.selections.length,2);assert.equal(app.ready,true);
    assert.equal(app.readyEvents.at(-1),true,'ready follows matching installation after gesture release');
    assert.notEqual(app.prepared,shown);assert.equal(app.edits.length,0,'selection is not a project edit');
  }finally{stop();}
});
test('Arrange blocks a retained other page, but a completed next page waits for the existing gesture',async()=>{
  const next=deferred();let app;
  const screen={resolved:s=>s==='first'?'<svg/>':undefined,complete:s=>s==='second'?next.promise:new Promise(()=>{}),fail:e=>{throw e;}};
  const stop=effect_root(()=>{app=model(layout(),screen);});
  try {
    await flush();app.press(pointer(8,28,'pointerdown'));app.update(pointer(95,55));
    app.page=1;await flush();assert.equal(app.current,false);const shown=app.prepared;
    next.resolve('<svg><text>Page 2</text></svg>');await flush();assert.equal(app.prepared,shown);
    app.release(pointer(95,55,'pointerup'));await flush();
    assert.equal(app.selections.length,2,'release uses the page actually pressed');assert.equal(app.current,true);
    app.page=0;app.source='pending';await flush();
    app.press(pointer(8,28,'pointerdown'));assert.equal(app.active,false,'another retained page has no hit targets');
  }finally{stop();}
});
test('entering Arrange uses the retained same-page frame immediately while labels are pending',async()=>{
  let app;const wait=deferred(),screen={resolved:()=>undefined,complete:()=>wait.promise,fail:e=>{throw e;}};
  const frame={read:label=>label==='Page 1'?'<svg><text>Retained sharp page</text></svg>':undefined,remember(){}};
  const stop=effect_root(()=>{app=model(layout(),screen,frame);});
  try {
    await flush();assert.equal(app.current,true);assert.equal(app.ready,false);
    app.press(pointer(8,28,'pointerdown'));app.release(pointer(95,55,'pointerup'));
    assert.equal(app.label,'2 pieces selected');assert.equal(app.edits.length,0);
    wait.resolve('<svg><text>New labels</text></svg>');await flush();assert.equal(app.ready,true);
  }finally{stop();}
});
test('the real Strip/Page-items press gate uses displayed page identity, never sharpness readiness',()=>{
  const ast=script('../components/StripPage.svelte'),fn=named(ast,['pressPage']);
  const run=new Function('pageCurrent','pageReady','viewportReady','gesture','itemEditor','press',ts.transpileModule(`const split=false;${fn};return pressPage;`,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText);
  for(const fitted of [false,true])for(const sharp of [false,true])for(const current of [false,true]) {
    let presses=0;const gate=new PrintGesture(),items={press:()=>{presses++;return true;}};
    run(current,sharp,fitted,gate,items,()=>{throw Error('wrong handler');})(pointer(8,28,'pointerdown'));
    assert.equal(presses,current && fitted?1:0);assert.equal(gate.active,current && fitted);
  }
});
test('Escape cancels an active band/Arrange gesture without losing selection; a second Escape clears it',()=>{
  const text=readFileSync(new URL('../components/StripEditor.svelte',import.meta.url),'utf8');
  const start=text.indexOf("      if (e.key === 'Escape'"),end=text.indexOf('\n',start);
  const handler=ts.transpileModule(text.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
  const editorState={selections:['invented'],selection:'invented',splitting:false};let active=true;
  const view={active:()=>active,cancel:()=>active=false};
  const run=new Function('e','el','view','editorState',handler),e={key:'Escape',preventDefault(){},stopImmediatePropagation(){}},el={closest:()=>null};
  run(e,el,view,editorState);assert.deepEqual(editorState.selections,['invented']);assert.equal(active,false);
  run(e,el,view,editorState);assert.deepEqual(editorState.selections,[]);
});
test('page-item measurement waits for the gesture and is independent of preview cancellation tokens',async()=>{
  const ast=script('../components/page-items/PageItemsEditor.svelte');
  const effect=ast.statements.find(n=>ts.isExpressionStatement(n)&&n.expression.expression?.getText(ast)==='$effect'&&n.getText(ast).includes('measurePage')).getText(ast);
  const code=ts.transpileModule(`
    const page=0,frameReady=true,raw=undefined,plan={params:{}},result={plan:{params:{}}},app={core:Promise.resolve({})},$state={snapshot:x=>x},untrack=f=>f();
    const next={key:'invented',sheet:1,items:[]},itemPages=()=>[next],readItems=()=>undefined,emptyItems=()=>({}),loadFonts=()=>fontWait??Promise.resolve(),measurePage=async()=>next;
    let sequence=0,measurementSequence=0,liveBase,disposed=false,fontsReady=warm,measured=null,livePage=null,drag={},draft={old:true},previewPage=null,note='',cleanup;
    const $effect=f=>cleanup=f();${effect}
    return {cancelPreview(){sequence++;drag=null;},get measured(){return measured},get note(){return note},dispose(){disposed=true;measurementSequence++;cleanup?.();}};
  `,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
  for(const dispose of [false,true]) {
    const gesture=new PrintGesture();gesture.begin();const state=new Function('gesture','warm','fontWait',code)(gesture,false);
    await flush();assert.equal(state.measured,null);state.cancelPreview();if(dispose)state.dispose();
    gesture.end();assert.equal(state.measured?.key,dispose?undefined:'invented');assert.equal(state.note,'');
  }
  const fontWait=deferred(),warm=new Function('gesture','warm','fontWait',code)(undefined,true,fontWait.promise);
  assert.equal(warm.measured?.key,'invented','a matching warm engine reply installs before font/default promises');
  fontWait.resolve();await flush();warm.dispose();
});

test('Arrange swallows page input until the new viewport has fitted, even with a sharp current page',async()=>{
 let app;const screen={resolved:()=>'<svg/>',fail:e=>{throw e;}};
 const stop=effect_root(()=>{app=model(layout(),screen);});
 try {
  await flush();app.fitted=false;app.press(pointer(8,28,'pointerdown'));assert.equal(app.active,false);
  app.fitted=true;app.press(pointer(8,28,'pointerdown'));app.release(pointer(95,55,'pointerup'));
  assert.equal(app.selections.length,2);assert.equal(app.edits.length,0);
 }finally{stop();}
});
