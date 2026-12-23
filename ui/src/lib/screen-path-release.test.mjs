import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { compileModule } from 'svelte/compiler';
const canvas=readFileSync(new URL('../screens/Canvas.svelte',import.meta.url),'utf8');
const handlers=canvas.slice(canvas.indexOf('  function drag(p:'),canvas.indexOf('  function cancelGesture('));
const source=`
import {pointerFrame} from '${new URL('./canvas/pointer-frame.ts',import.meta.url).href}';
import {appendPathPoint,simplifyPath} from '${new URL('./split-path.ts',import.meta.url).href}';
export function create(straight=false){
 const app={tool:'grain-split',busy:false},ro=false,isViewer=false,umPerPx=1,k=1,CLICK_SLOP=4;
 let pressScreen=null,dragCrossedSlop=false,gesture=null,previousSpot=null,livePrevious=null,pendingMoveSnap=null;
 let vertexDrag=null,addBox=null,imageDrag=null,rectangle=null,lasso=null,stroke=null,drawing=null,snapHint=null;
 let splitStroke={points:[[0,0]],end:[0,0],straight},next=0;const callbacks=new Map(),cuts=[];
 const dragFrame=pointerFrame(dragNow,()=>!!splitStroke,run=>{callbacks.set(++next,run);return next;},id=>callbacks.delete(id));
 const doSplit=async points=>cuts.push(points);
 ${handlers}
 return {drag,release,cuts,callbacks};
}`;
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ESNext}}).outputText;
const compiled=compileModule(js,{filename:'path-release.svelte.ts',generate:'client'}).js.code.replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')));
const {create}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
const point=(x,y,shiftKey=false)=>({x,y,sx:x,sy:y,ev:{shiftKey}});
for(const straight of [false,true])test(`split release flushes every buffered sample and includes a final unreported pointer position (${straight?'straight':'freehand'})`,async()=>{
 const model=create(straight);
 for(let i=1;i<=1000;i++)model.drag(point(i,i%2?10:0,straight));
 assert.equal(model.callbacks.size,1);assert.equal(model.cuts.length,0);
 await model.release(point(1001,20,straight));
 assert.equal(model.callbacks.size,0);assert.equal(model.cuts.length,1);
 assert.deepEqual(model.cuts[0][0],[0,0]);assert.deepEqual(model.cuts[0].at(-1),[1001,20]);
 if(straight)assert.deepEqual(model.cuts[0],[[0,0],[1001,20]]);
 else assert.equal(model.cuts[0].length,1002);
});
