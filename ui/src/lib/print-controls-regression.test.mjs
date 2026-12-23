import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compile} from 'svelte/compiler';
import {render} from 'svelte/server';
import ts from 'typescript';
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
