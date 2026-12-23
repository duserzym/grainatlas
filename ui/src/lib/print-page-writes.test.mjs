import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {compileModule} from 'svelte/compiler';
import {effect_root} from 'svelte/internal/client';
import '../../../scripts/perf/store-loader.mjs';
import {screenPageMarkup} from './print-screen-markup.ts';
const {flushSync,untrack}=await import(new URL('index-client.js',import.meta.resolve('svelte')).href);
const text=readFileSync(new URL('../components/page-items/MeasuredLayer.svelte',import.meta.url),'utf8');
const ast=ts.createSourceFile('MeasuredLayer.ts',text.slice(text.indexOf('>')+1,text.indexOf('</script>')),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const body=ast.statements.filter(n=>!ts.isImportDeclaration(n) && !n.getText(ast).includes('$props()') && !/^let host:/.test(n.getText(ast))).map(n=>n.getText(ast)).join('\n');
const module=compileModule(ts.transpileModule(`
 const {untrack,screenPageMarkup}=globalThis.__measuredWrites;
 export function model(initial,host){let page=$state.raw(initial),draft=$state.raw({}),editing=$state(null);
 ${body}
 return {page(value){page=value;},draft(value){draft=value;},edit(value){editing=value;}};}
`,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText,{filename:'measured-writes.svelte.ts',generate:'client'}).js.code;
globalThis.__measuredWrites={untrack,screenPageMarkup};
const {model}=await import(`data:text/javascript;base64,${Buffer.from(module.replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')))).toString('base64')}`);
delete globalThis.__measuredWrites;
test('display normalization changes only decorative mini-map ellipses and empty renderer containers',()=>{
 const original='<svg><ellipse cx="12.34567" cy="3.45678" rx="1.23456" ry="2.34567"/><g data-page-item="map.area.invented" aria-label=""><rect x="12.34567"/><ellipse cx="12.34567" cy="3.45678" rx="1.23456" ry="2.34567" fill="#eeeeee"/></g><g data-page-item="spotnames" aria-label=""></g><g data-page-item="spotnames" aria-label=""><text>Invented name</text></g></svg>';
 const before=original,shown=screenPageMarkup(original);
 assert.ok(shown.startsWith('<svg><ellipse cx="12.34567" cy="3.45678" rx="1.23456" ry="2.34567"/>'));
 assert.ok(shown.includes('<rect x="12.34567"/><ellipse cx="12.346" cy="3.457" rx="1.235" ry="2.346"'));
 assert.ok(shown.includes('<g data-page-item="spotnames" aria-label=""><text>Invented name</text></g>'));
 assert.ok(!shown.includes('<g data-page-item="spotnames" aria-label=""></g>'));
 assert.equal(screenPageMarkup(shown),shown);assert.equal(original,before);
});
test('real measured-layer effects log each write and keep equivalent late measurements and selection out of the page',t=>{
 let operation='opening',writes=[],nodes=[];
 const log=(kind,value)=>writes.push({operation,kind,value,stack:new Error().stack.replace(/data:text\/javascript;base64,[A-Za-z0-9+/=]+/g,'MeasuredLayer.svelte.ts').split('\n').slice(1,4).join('\n')});
 const host={set innerHTML(value){log('innerHTML',value);const attrs=new Map([['data-page-item','item'],['transform','translate(1 2)']]);nodes=[{style:new Proxy({visibility:''},{set:(target,key,value)=>{log(`style.${key}`,value);target[key]=value;return true;}}),getAttribute:key=>attrs.get(key)??null,setAttribute:(key,value)=>{log(key,value);attrs.set(key,value);}}];},querySelectorAll:()=>nodes};
 const page={sheet:1,key:'invented',svg:'<svg><g data-page-item="item" transform="translate(1 2)">Invented</g></svg>',items:[{id:'item',kind:'group',x:1,y:2,w:50,h:20,rotation:0}]};
 let app;const stop=effect_root(()=>app=model(page,host));
 try {
  flushSync();assert.equal(writes.length,1);
  for(const name of ['corner resize','Position x','Position y','Height','Piece rotation','Auto-arrange','Arrange drag','item resize','Re-pack the others','label size','scale']) {
   operation=name;app.draft({item:{x:3,y:4,w:60,h:25}});flushSync();
   const value={...structuredClone(page),svg:page.svg.replace('Invented',name)};
   app.page(value);app.draft({});flushSync();const complete=writes.length;
   app.page(structuredClone(value));flushSync();app.page(structuredClone(value));flushSync();
   assert.equal(writes.length,complete,`${name}: no write after the first completed frame`);
   t.diagnostic(JSON.stringify({operation:name,completed_writes:writes.filter(w=>w.operation===name),late_page_writes:writes.length-complete}));
  }
  operation='grain select';const before=writes.length;app.draft({});flushSync();assert.equal(writes.length,before);
  t.diagnostic(JSON.stringify({operation,late_page_writes:writes.length-before}));
 }finally{stop();}
});
test('33-page real wasm operation replies: trace measured-page writes through completed frames and repeated late measurements',async t=>{
 const {printSpeedMount}=await import('./print-speed-mount.ts'),wasm=await import('./core/pkg/grainatlas.js');
 const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
 const {makePrintEdits}=await import('./strip-edit.ts'),{placement,groupScale}=await import('./arrange.ts');
 const {patchItems}=await import('./page-items/model.ts');
 wasm.initSync({module:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});
 const project=printSpeedMount(JSON.parse(wasm.default_params())),ui=project.grainatlas_ui,session=new wasm.Session('Invented write tracing');
 session.load_project(JSON.stringify(project));
 const params=printFileParams(defaultPrintSheet(project),'Invented'),grains=JSON.stringify(ui.grains),tones=JSON.stringify(ui.tone);
 let current=JSON.parse(session.print_sheets_lazy(JSON.stringify(params),grains,tones,'',0)),edits=[],operation='opening',writes=[],nodes=[],app;
 assert.equal(current.pages.length,33);const base=current.plan;
 const log=(kind)=>writes.push({operation,kind,stack:new Error().stack.replace(/data:text\/javascript;base64,[A-Za-z0-9+/=]+/g,'MeasuredLayer.svelte.ts').split('\n').slice(1,4).join('\n')});
 const host={set innerHTML(value){log('innerHTML');nodes=[...value.matchAll(/<[^>]*\bdata-page-item="([^"]+)"[^>]*>/g)].map(m=>{
  const attrs=new Map([['data-page-item',m[1]],['transform',m[0].match(/\btransform="([^"]*)"/)?.[1] ?? '']]);
  return {style:new Proxy({visibility:''},{set:(target,key,value)=>{log(`style.${key}`);target[key]=value;return true;}}),getAttribute:key=>attrs.get(key)??null,setAttribute:(key,value)=>{log(key);attrs.set(key,value);}};
 });},querySelectorAll:()=>nodes};
 const screen=()=>JSON.parse(new TextDecoder().decode(session.print_task(current.job_id,'screen',0)));
 session.print_task(current.job_id,'accept',0);
 const stop=effect_root(()=>app=model(screen().items,host));flushSync();
 const trace=()=>{
  const reply=screen(),value=reply.items;app.page(value);flushSync();const complete=writes.length;
  // This is the late measurement reply that previously replaced equal SVGs.
  const plan=reply.spot_page && current.plan.item_context ? {...current.plan,item_context:{...current.plan.item_context,spot_pages:[...(current.plan.item_context.spot_pages??[]).filter(p=>p.sheet!==reply.spot_page.sheet),reply.spot_page]}} : current.plan;
  const late=JSON.parse(session.print_page_items(JSON.stringify(plan),JSON.stringify(plan.params.print_items),1));
  const a=screenPageMarkup(late.svg),b=screenPageMarkup(value.svg);if(a!==b){let at=0;while(a[at]===b[at])at++;assert.fail(JSON.stringify({operation,at,late:a.slice(at-100,at+200),shown:b.slice(at-100,at+200)}));}
  app.page(late);flushSync();app.page(structuredClone(late));flushSync();
  assert.equal(writes.length,complete,`${operation}: equivalent late replies cannot write the measured page`);
  t.diagnostic(JSON.stringify({mount:'6 areas, 2183 grains, 33 pages',operation,completed_writes:writes.filter(w=>w.operation===operation),late_page_writes:writes.length-complete}));
 };
 try {
  const actions=[['Arrange opening',()=>({op:'arrange'})],
   ['corner resize',s=>({op:'transform',pieces:groupScale([s],.95)})],
   ['Position x',s=>({op:'transform',pieces:[{...placement(s),origin_mm:[20,s.origin_mm[1]]}]})],
   ['Position y',s=>({op:'transform',pieces:[{...placement(s),origin_mm:[s.origin_mm[0],25]}]})],
   ['Height',s=>({op:'transform',pieces:groupScale([s],.98)})],
   ['Piece rotation',s=>({op:'transform',pieces:[{...placement(s),rotation_deg:5}]})],
   ['Auto-arrange',s=>({op:'auto_arrange',strips:[s.key]})],
   ['Arrange drag',s=>({op:'transform',pieces:[{...placement(s),origin_mm:[s.origin_mm[0]+1,s.origin_mm[1]+1]}]})],
   ['Re-pack the others',()=>({op:'repack'})],
   ['scale',s=>({op:'scale_section',strips:[s.key],um_per_mm:current.plan.um_per_mm*1.02})],
   ['Add empty page',()=>({op:'add_sheet',at:current.pages.length})],
   ['Remove empty page',()=>({op:'remove_sheet',sheet:current.pages.length-1})]];
  for(const [name,action] of actions) {
   operation=name;const candidate=[...edits,action(current.plan.strips.find(s=>s.sheet===0))],start=performance.now();
   const next=JSON.parse(session.print_plan_lazy(JSON.stringify(base),JSON.stringify(makePrintEdits(base,candidate,current.plan,[],true)),grains,tones,0));
   if(next.dropped?.length){session.print_task(next.job_id,'cancel',0);t.diagnostic(JSON.stringify({operation,refused:next.dropped.map(d=>d.reason),engine_ms:performance.now()-start}));}
   else {edits=candidate;current=next;session.print_task(current.job_id,'accept',0);t.diagnostic(JSON.stringify({operation,engine_ms:performance.now()-start}));}
   trace();
  }
  operation='item resize';const before=screen().items,item=before.items.find(i=>i.kind==='text' && !i.true_scale);
  assert.ok(item);const design=patchItems(current.plan.params.print_items,[item.id],{x:item.x+1,w:item.w*.95,h:item.h*1.05},before.key,'sheet');
  session.print_page_items('',JSON.stringify(design),1);current={...current,plan:{...current.plan,params:{...current.plan.params,print_items:design}}};trace();
  operation='label size';const labels={size_mm:3.2,pins:{}};
  const labelled={...base,print_spots:ui.spots,print_labels:labels,params:{...base.params,spots:'placed',spot_names:'full'}};
  current=JSON.parse(session.print_plan_lazy(JSON.stringify(labelled),JSON.stringify(makePrintEdits(labelled,edits,current.plan,[],true)),grains,tones,0));
  assert.equal(current.dropped?.length??0,0);session.print_task(current.job_id,'accept',0);trace();
 }finally{stop();session.free();}
});
