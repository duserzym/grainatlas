import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { compile } from 'svelte/compiler';
import ts from 'typescript';
import { render } from 'svelte/server';
import '../../../scripts/perf/store-loader.mjs';
const hooks=registerHooks({
  resolve(specifier,context,next) {
    if(specifier.endsWith('.svelte'))return {url:new URL(specifier,context.parentURL).href,shortCircuit:true};
    return next(specifier,context);
  },
  load(url,context,next) {
    if(url.endsWith('.css'))return {format:'module',shortCircuit:true,source:''};
    if(url.endsWith('.svelte'))return {format:'module',shortCircuit:true,source:compile(readFileSync(new URL(url),'utf8'),{filename:new URL(url).pathname,generate:'server'}).js.code};
    return next(url,context);
  },
});
const {default:Inspector}=await import('../components/page-items/ItemInspector.svelte');
const {default:QuickLayouts}=await import('../components/page-items/QuickLayouts.svelte');
hooks.deregister();
const {fieldNames,typedValue,typedSheetValue,sheetScopeNote}=await import('./page-items/runs.ts');
const {defaultStyle}=await import('./page-items/adapter.ts');
const {patchItems,resetItems,emptyItems}=await import('./page-items/model.ts');
const {arrange}=await import('./page-items/geometry.ts');
const editor=readFileSync(new URL('../components/page-items/PageItemsEditor.svelte',import.meta.url),'utf8');
const start=editor.indexOf('  function action('),end=editor.indexOf('  type Drag =',start);
const actionSource=ts.transpileModule(editor.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
const createActions=new Function('patchItems','resetItems','arrange','initial','chosen','basePage',`
 let data=initial,key='invented:1',scope='sheet',selectedBands=[],editing={id:'pending'},fieldsOpen=true,note='Old scope note';
 const movable=i=>i.kind!=='marks'&&!i.id.startsWith('spotmarker.'),commits=[];
 const save=next=>{commits.push(next);data=next;};
 ${actionSource}
 return {action,commits,get data(){return data;},get editing(){return editing;},get fieldsOpen(){return fieldsOpen;},get note(){return note;}};
`);
test('UI field catalogue covers every core FieldName exactly once',()=>{
 const core=readFileSync(new URL('../../../crates/grainatlas-core/src/layout/sheets/items.rs',import.meta.url),'utf8');
 const fields=core.match(/pub enum FieldName \{([\s\S]*?)\}/)[1].split(',').map(f=>f.trim().toLowerCase()).filter(Boolean);
 assert.deepEqual(fieldNames,fields);
});
const item=(patch={})=>({id:'invented',kind:'text',x:10,y:20,w:40,h:10,z:1,sheet:1,edited:true,style:defaultStyle,runs:[{field:'title'}],...patch});
const inspector=selection=>render(Inspector,{props:{selection,scope:'sheet',hiddenItems:[],note:selection.some(i=>i.typedSheet)?sheetScopeNote:'',onscope(){},onchange(){},onaction(){},onrestore(){},onadd(){}}}).body;
for(const field of fieldNames)test(`inspector marks typed ${field} and locks only sheet-dependent replacements`,()=>{
 const base=item({runs:[{field}]}),typed=item({runs:[{text:'Invented'}]});
 const selection={...typed,typed:typedValue(typed,base),typedSheet:typedSheetValue(typed,base)};
 const html=inspector([selection]);
 assert.match(html,/Typed, no longer updates/);assert.match(html,/Use live value/);
 const all=html.match(/<button[^>]+title="Apply edits to every sheet that shares this item"[^>]*>/)?.[0];assert.ok(all);
 assert.equal(/disabled/.test(all),selection.typedSheet);
 assert.equal(html.includes(sheetScopeNote),selection.typedSheet);
 const initial=patchItems(emptyItems(),[base.id],{runs:typed.runs,x:55,style:{bold:true}},'invented:1','sheet');
 const action=createActions(patchItems,resetItems,arrange,initial,[typed],{items:[base]});
 action.action('use-live');
 assert.deepEqual(action.data.sheets['invented:1'][base.id].runs,base.runs);
 assert.equal(action.data.sheets['invented:1'][base.id].positions.strip.x,55);
 assert.equal(action.data.sheets['invented:1'][base.id].style.bold,true);
 assert.equal(action.editing,null);assert.equal(action.fieldsOpen,false);assert.equal(action.note,'');
});
test('moving/restyling live text and plain new text never offer Use live value',()=>{
 const base=item();for(const selection of [{...base,x:80,style:{...defaultStyle,bold:true},typed:typedValue(base,base)},item({added:true,typed:false,runs:[{text:'Note'}]})]) {
  const html=inspector([selection]);assert.ok(!html.includes('Use live value'));assert.ok(!html.includes('Typed, no longer updates'));
 }
});
test('distribute buttons disable a mixed selection containing a registered spot circle',()=>{
 const text=[item(),item({id:'second'}),item({id:'third'})];
 for(const marker of [false,true]){
  const html=inspector(marker?[...text,item({id:'spotmarker.invented',kind:'spotdot',true_scale:true})]:text);
  const buttons=[...html.matchAll(/<button\b([^>]*)>\s*Distribute (across|down)\s*<\/button>/g)];assert.equal(buttons.length,2);
  for(const [,attrs] of buttons)assert.equal(/disabled/.test(attrs),marker);
  if(marker)for(const operation of ['distribute-x','distribute-y','align-left']){
   const action=createActions(patchItems,resetItems,arrange,emptyItems(),[...text,item({id:'spotmarker.invented'})],{items:[]});
   action.action(operation);assert.equal(action.commits.length,0);
  }
 }
});
test('saved default is on the thumbnail and does not lengthen the card name',()=>{
 const html=render(QuickLayouts,{props:{value:'bottom',hasDefault:true,defaultTemplate:'bottom',onchange(){},ondefault(){},oncleardefault(){}}}).body;
 assert.ok(!html.includes('Default saved'));assert.match(html,/pi-ql-default-badge[^>]*>Default/);
 const names=[...html.matchAll(/<span class="pi-ql-name[^"]*">([^<]*)<\/span>/g)].map(m=>m[1]);
 assert.deepEqual(names,['Slim strip','Tightened header','Side panel','Corner block','Details at the bottom']);
});

test('transient transforms of zero-span lines and groups stay finite',()=>{
 const source=readFileSync(new URL('../components/page-items/MeasuredLayer.svelte',import.meta.url),'utf8');
 const expression=source.match(/node.setAttribute\('transform', (`[^;]+`)\);/)[1];
 const transform=new Function('item','base','transform',`return ${expression}`);
 for(const [w,h] of [[0,17],[30,0],[0,0]]) {
  const base=item({w,h}),moved={...base,x:15,y:25};
  assert.ok(!/NaN|Infinity/.test(transform(moved,base,'')));
 }
});
