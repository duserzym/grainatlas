import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compile} from 'svelte/compiler';
import {render} from 'svelte/server';
import ts from 'typescript';
import '../../../scripts/perf/store-loader.mjs';
import {savedArrangeMode} from './strip-edit.ts';
const source=readFileSync(new URL('../screens/Layout.svelte',import.meta.url),'utf8');
test('the real fixed controls retain one Make print sheets action before, during and after automatic opening',async()=>{
  const start=source.indexOf('    <div class="side-mode">'),end=source.indexOf('    <div class="side-content"',start);
  const markup=source.slice(start,end);
  const prelude=`<script>let {sheets,openingState}=$props();const app={layout:{printCollapsed:false},saveLayout(){},readOnly:false,busy:null},style='sheets',sheetMode='grains',geometryReady=true,wholeArea='a',hasGrains=true,isSheetsStyle=()=>true,generateSheets=()=>{};let editMode=true,editor={arrange:false},compactEditing=true,moveLabels=false,stripEditor;</script>`;
  const code=compile(prelude+markup,{filename:'Layout-controls.svelte',generate:'server'}).js.code.replaceAll("'svelte/internal/server'",JSON.stringify(import.meta.resolve('svelte/internal/server')));
  const {default:Controls}=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  let prefix;
  for(const props of [{sheets:null,openingState:{busy:false}},{sheets:null,openingState:{busy:true}},{sheets:{plan:{strips:[]}},openingState:{busy:false}}]) {
    const html=render(Controls,{props}).body;
    assert.equal((html.match(/data-testid="sheets"/g)??[]).length,1,'the action remains in the fixed controls');
    const before=html.slice(0,html.indexOf('data-testid="sheets"'));
    if(prefix===undefined)prefix=before;else assert.equal(before,prefix,'nothing appearing above the action can move it');
  }
});
test('a click joins the actual running opening; only changed inputs queue a new layout',()=>{
  const start=source.indexOf('  async function generateSheets()'),end=source.indexOf('    regenerateRequested = false;',start);
  const prefix=ts.transpileModule(source.slice(start,end)+'\nreturn;}',{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
  const run=new Function('key',`const opening={busy:true,attempted:'same'},app={busy:null},fingerprint=()=>key;let regenerateRequested=false;${prefix};return generateSheets().then(()=>regenerateRequested);`);
  return Promise.all([run('same').then(value=>assert.equal(value,false)),run('changed').then(value=>assert.equal(value,true))]);
});
test('automatic preparation keeps saved-layout settings visible; only an explicit Make restores the editor',async()=>{
  const ast=ts.createSourceFile('Layout.ts',source.slice(source.indexOf('>')+1,source.indexOf('</script>')),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
  const names=['editMode','modeTouched','savedEditMode','savedArrange','compactEditing','editor','makeSheets'];
  const code=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)||ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>names.includes(d.name.getText(ast)))).map(n=>n.getText(ast)).join('\n');
  const execute=new Function('savedPrint','savedArrangeMode',ts.transpileModule(`const $state=v=>v;let sheetMode='grains',calls=0;const generateSheets=()=>{calls++;};${code};return {get mode(){return [editMode,compactEditing,editor.arrange]},make:makeSheets,get calls(){return calls},choose(){modeTouched=true;editMode=false;compactEditing=false;editor.arrange=false;}};`,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText);
  for(const version of [2,3]) {
    const model=execute({version,edits:[{op:'arrange'}]},savedArrangeMode);
    assert.deepEqual(model.mode,[false,false,false]);await Promise.resolve();assert.deepEqual(model.mode,[false,false,false]);
    model.make();assert.deepEqual(model.mode,[true,true,true]);assert.equal(model.calls,1);
    model.choose();model.make();assert.deepEqual(model.mode,[false,false,false],'explicit user mode wins over a saved recipe');
  }
});
test('pager count remains exactly main text while preparation status has its own stable element',async()=>{
  const start=source.indexOf('      <div class="pager glass"'),end=source.indexOf('      </div>',start)+12;
  const markup=source.slice(start,end);
  const code=compile(`<script>let {pageReady}=$props();let pageIdx=1;const result={pages:Array(7)},openingState={busy:false};let panzoom;</script>${markup}`,{filename:'Pager.svelte',generate:'server'}).js.code.replaceAll("'svelte/internal/server'",JSON.stringify(import.meta.resolve('svelte/internal/server')));
  const {default:Pager}=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  for(const pageReady of [false,true]) {
    const html=render(Pager,{props:{pageReady}}).body;
    assert.equal(html.match(/<span class="num">([^<]+)<\/span>/)?.[1],'2 / 7');
    assert.match(html,/<span class="page-preparing faint small"[^>]*>Preparing<\/span>/);
    assert.equal((html.match(/<button/g)??[]).length,5,'status adds no moving control');
  }
});
