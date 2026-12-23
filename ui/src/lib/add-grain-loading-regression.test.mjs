import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import '../../../scripts/perf/store-loader.mjs';
const published=await import('./published-pixels.ts');
const {detectGrainPreview}=await import('./add-grain.ts');
const source=readFileSync(new URL('../screens/Canvas.svelte',import.meta.url),'utf8');
const script=source.slice(source.indexOf('<script lang="ts">')+18,source.indexOf('</script>'));
const ast=ts.createSourceFile('Canvas.ts',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const declarations=['addNeedsPixels','addPixelsUnavailable','effectiveAddMode','addModeOptions'].map(name=>ast.statements.find(s=>ts.isVariableStatement(s)&&s.declarationList.declarations.some(d=>d.name.getText(ast)===name))?.getText(ast)??'').join('\n');
function modes(levels) {
 const run=new Function('publishedAreaLoadable','levels',ts.transpileModule(`const $derived=x=>x,app={remote:{atlas:{areas:[{id:'a',levels}]}},bundle:null,publishedAreas:{}},areaId='a',noPixels=true,ro=false,mosaic={},umPerPx=1,addMode='click';${declarations};return {mode:effectiveAddMode,options:addModeOptions};`,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText);
 return run(published.publishedAreaLoadable,levels);
}
test('real Add grain controls distinguish unavailable full pixels from load-on-demand tiles',()=>{
 const geometry=modes([{z:2}]);assert.equal(geometry.mode,'draw');
 for(const option of geometry.options.filter(o=>o.value!=='draw')) {
   assert.equal(option.disabled,true);assert.equal(option.title,`${option.label} needs image pixels. Use Draw.`);
 }
 const available=modes([{z:0},{z:2}]);assert.equal(available.mode,'click');
 assert.ok(available.options.every(o=>!o.disabled));
});
test('the real draw preparation never requests unavailable pixels and uses detached polygon geometry',async()=>{
 const start=source.indexOf('      if(app.remote',source.indexOf('  async function makeAddPreview'));
 const end=source.indexOf('      const geometry = await',start);
 const guard=ts.transpileModule(source.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
 let calls=0;const run=new Function('canvasPixels',`return (async()=>{const app={remote:{}},source={kind:'draw'},areaId='a',id='a',revision=1,addPreview={revision:1},addPixelsUnavailable=true;${guard}})();`);
 await run(async()=>{calls++;throw Error('full pixels absent');});assert.equal(calls,0);
 const grain=await detectGrainPreview(null,'a',{kind:'draw',points:[[0,0],[20,0],[20,20],[0,20]],free:false},null,50,false,{margin_um:0,smooth:false},3);
 assert.equal(grain.polygon_um.length,4);assert.equal(grain.area_um2,400);
});
test('entering Add grain with unavailable pixels selects the tool without a doomed image request',()=>{
 const fn=ast.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text==='activateTool').getText(ast);
 let calls=0;
 const run=new Function('canvasPixels',ts.transpileModule(`const app={tool:'select'},ro=false,areaId='a',addPixelsUnavailable=true;
 let spotAfterGrain,vertexDrag,cursorScreen,snapHint,lastHover,imageTool;
 const clearOutlineProblem=()=>{},cancelAddPreview=()=>{},hoverFrame={clear(){}},dragFrame={clear(){}};
 ${fn};activateTool('grain-add');return app.tool;`,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText);
 assert.equal(run(()=>{calls++;throw Error('no pixels');}),'grain-add');assert.equal(calls,0);
});
