import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {compileModule} from 'svelte/compiler';
import {effect_root} from 'svelte/internal/client';
import '../../../scripts/perf/store-loader.mjs';
import {SharpPrintView} from './print-zoom.ts';
import {fit,matrix} from './canvas/view.ts';
import {composeAffine,inverseAffine,applyAffine} from './image-edits.ts';
const {flushSync,untrack}=await import(new URL('index-client.js',import.meta.resolve('svelte')).href);
function script(path){const text=readFileSync(new URL(path,import.meta.url),'utf8');return ts.createSourceFile(path,text.slice(text.indexOf('>')+1,text.indexOf('</script>')),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);}
async function module(source,name){const js=compileModule(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText,{filename:name+'.svelte.ts',generate:'client'}).js.code.replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')));return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);}
const ast=script('./canvas/PanZoom.svelte');
const body=ast.statements.filter(n=>!ts.isImportDeclaration(n)&&!n.getText(ast).includes('$props()')&&!ts.isExportDeclaration(n)).map(n=>n.getText(ast).replace(/^export /,'')).join('\n');
globalThis.__printFit={fit,matrix,untrack,flushSync,SharpPrintView,composeAffine,inverseAffine};
const {model}=await module(`
const {fit,matrix,untrack,flushSync,SharpPrintView,composeAffine,inverseAffine}=globalThis.__printFit;
export function model(initial){
 let w=$state(initial.w),h=$state(initial.h),fitKey=$state('paper'),layoutKey=$state('automatic');
 const label='invented',children=()=>{};let hooks=[],resize,handlers,fitCalls=[];
 const gestures={onpress:()=>{initial.presses++;return true;},oncancel:()=>{initial.cancelled=(initial.cancelled??0)+1;}};
 const window={dispatchEvent(){}},onMount=fn=>hooks.push(fn),registerZoomView=()=>()=>{};
 const animatedView=()=>({clear(){},dispose(){},zoomBy(){}});
 const attachGestures=options=>{handlers=options;return ()=>{};};
 const ResizeObserver=class{constructor(fn){resize=fn;}observe(){}disconnect(){}};
 const onfit=key=>fitCalls.push(key);
 ${body}
 return {node(value){host=value;},mount(){return hooks.map(fn=>fn());},resize(rect){resize([{contentRect:rect}]);},press(){return handlers.onpress({});},point(rect){return handlers.contentTransform(rect);},hold(value){sharpView.set(value);},
 get view(){return view;},get calls(){return fitCalls;},get ready(){return typeof fitReady!=='undefined' && fitReady;},
 change(key,width=w,height=h){layoutKey=key;w=width;h=height;},pan(){view={...view,cx:3,cy:4,zoom:2};}};
}`, 'print-fit');
delete globalThis.__printFit;

test('real PanZoom first publication fits the mounted workspace before any observer or frame',()=>{
 for(const [width,height] of [[931,650],[895,610],[638,540]]){
  let app,rect={width,height},reads=0;const props={w:1782,h:1260,presses:0};
  const stop=effect_root(()=>{app=model(props);});
  try{
   assert.equal(app.ready,false);app.node({dispatchEvent(){},getBoundingClientRect(){reads++;return rect;}});flushSync();
   assert.deepEqual(app.view,fit(width,height,props.w,props.h));assert.equal(app.ready,true);
   assert.equal(reads,1);assert.deepEqual(app.calls,['automatic']);
   const cleanup=app.mount(),before=app.view;
   app.resize(rect);flushSync();assert.equal(app.view,before,'first observer delivery cannot correct the fit');assert.equal(reads,1);
   assert.equal(app.press(),true);assert.equal(props.presses,1);
   for(const mode of ['arrange','items','automatic','folded','expanded']){
    rect={width:rect.width-17,height:rect.height-11};app.change(mode);
    assert.equal(app.ready,false,'old position cannot be used after a mode/side-panel change');
    assert.equal(app.press(),true);assert.equal(props.presses,1,'unfitted pointerdown is swallowed');
    flushSync();assert.deepEqual(app.view,fit(rect.width,rect.height,props.w,props.h));assert.equal(app.ready,true);
    const before=app.view;app.resize(rect);flushSync();assert.equal(app.view,before);
   }
   app.change('new-paper',1260,1782);flushSync();assert.deepEqual(app.view,fit(rect.width,rect.height,1260,1782));
   assert.equal(props.cancelled,6,'each changed fit cancels a gesture in the former coordinates');
   app.pan();flushSync();rect={width:500,height:400};app.resize(rect);
   assert.deepEqual(app.view,fit(500,400,1260,1782),'resize commits the final camera inside the observer delivery');
   cleanup.forEach(fn=>fn?.());
  }finally{stop();}
 }
});
test('a grain press during a held zoom uses the painted coordinates and cancels the unpainted camera',async()=>{
 let app,finish;const wait=new Promise(resolve=>finish=resolve),props={w:1260,h:1782,presses:0},oldDpr=globalThis.devicePixelRatio;globalThis.devicePixelRatio=1;
 const stop=effect_root(()=>app=model(props));
 try {
  app.node({getBoundingClientRect:()=>({width:900,height:650}),dispatchEvent:event=>{if(event.detail)event.detail.wait=wait;}});flushSync();const cleanup=app.mount(),shown=app.view;
  app.hold({...shown,cx:10,cy:20,zoom:shown.zoom*3});assert.equal(app.view,shown);
  const at=applyAffine(app.point({left:10,top:20}),[110,120]);
  assert.ok(Math.abs(at[0]-((100-shown.w/2)/shown.zoom+shown.cx))<1e-8);
  assert.ok(Math.abs(at[1]-((100-shown.h/2)/shown.zoom+shown.cy))<1e-8);
  app.press();finish();await Promise.resolve();flushSync();assert.equal(app.view,shown);assert.equal(props.presses,1);
  cleanup.forEach(fn=>fn?.());
 }finally{stop();if(oldDpr===undefined)delete globalThis.devicePixelRatio;else globalThis.devicePixelRatio=oldDpr;}
});

test('Layout readiness and export blocking change with the mode before the next fit acknowledgement',async()=>{
 const ast=script('../screens/Layout.svelte'),names=['wantsStripEditing','stripEditing','printMode','viewportKey','fittedViewport','viewportReady','exportBlocked'];
 const code=ast.statements.filter(n=>ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>names.includes(d.name.getText(ast)))||ts.isFunctionDeclaration(n)&&n.name?.text==='fitted').map(n=>n.getText(ast)).join('\n');
 const {layout}=await module(`export function layout(){
 const panel=$state({printCollapsed:false}),app={readOnly:false,busy:false,layout:panel},automaticPlan={},sheets={problems:[]};let result=$state({paper_mm:[297,210]});
 let editMode=$state(false),editor=$state({arrange:false}),compactEditing=$state(false);
 let editorPixelsReady=$state(true);const style='sheets',sheetMode='grains',moveLabels=false,isSheetsStyle=()=>true;
 const presentationReason='',itemEnginePending=false,openingState={busy:false},stale=false,madeWith='',fingerprint=()=>'',pending=false;
 ${code}
 return {get key(){return viewportKey},get mode(){return printMode},get ready(){return viewportReady},get blocked(){return exportBlocked},fitted,
 pixels(value){editorPixelsReady=value;},mode(value){editMode=value!=='automatic';editor.arrange=value==='arrange';compactEditing=value==='items';},fold(){app.layout.printCollapsed=!app.layout.printCollapsed;},paper(){result={paper_mm:[210,297]};}};
 }`, 'print-fit-layout');
 const state=layout();assert.equal(state.ready,false);state.fitted(state.key);assert.equal(state.blocked,false);
 for(const change of [()=>state.mode('arrange'),()=>state.mode('items'),()=>state.mode('automatic'),()=>state.fold(),()=>state.paper()]){
  const old=state.key;change();assert.equal(state.ready,false);assert.equal(state.blocked,true);
  state.fitted(old);assert.equal(state.ready,false,'late acknowledgement of the previous mode is harmless');
  state.fitted(state.key);assert.equal(state.ready,true);assert.equal(state.blocked,false);
 }
});

test('a mode waiting for pixels cannot be acknowledged by the old Automatic preview',async()=>{
 // The ready/export model above is compiled from the production declarations.
 const ast=script('../screens/Layout.svelte');
 const ready=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='fitted').getText(ast);
 const run=new Function('stripEditing','printMode',ts.transpileModule(`const viewportKey='new';let fittedViewport='old';${ready};fitted('new');return fittedViewport;`,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText);
 assert.equal(run(false,'arrange'),'old');assert.equal(run(true,'arrange'),'new');assert.equal(run(false,'automatic'),'new');
});
