import { describe, expect, it } from 'vitest';
import { axisDelta, bounds, resize, resizeItem, resizeSelection, snap, arrange, handles, hitBox } from './page-items/geometry';
import { normalize, replaceRuns, effectiveScope, fieldValues, runsFromDOM, fieldNames, sheetFields, typedValue, typedSheetValue } from './page-items/runs';
import { emptyItems, patchItems, resolveItems, addItem, deleteItems, duplicateItems, resetItems, resetDesign, reorder, readItems, readDefault, designDefault, DEFAULT_KEY } from './page-items/model';
import { defaultStyle, measurePage, withItems, workerItems, nativeItems, separatePage } from './page-items/adapter';
import { fakePage } from './page-items/fake-page.test-support';
import type { PageItem, PrintItems, Run, TemplateId } from './page-items/types';
import type { SheetPlan } from './core/types';
const item=(patch:Partial<PageItem>={}):PageItem=>({id:'title',kind:'text',sheet:1,x:10,y:20,w:30,h:10,z:0,edited:false,sheet_dependent:false,true_scale:false,style:{...defaultStyle},runs:[{field:'title'}],...patch});
const plan=():SheetPlan=>({params:{margin_mm:8,title:'Mount',printed:'2026-01-01'},meta:{package:'Mount'},paper_mm:[210,297],um_per_mm:8,sheet_bodies:[{body_rect_mm:[8,40,202,280]}],strips:[{area:'area-uuid',sample:'Sample A',sheet:0,bands:[{grains:['g1','g2']}]}]} as unknown as SheetPlan);
describe('paper geometry',()=>{
 it('keeps proportional resizing finite for vertical/horizontal lines and empty groups',()=>{
  for(const [kind,w,h] of [['line',0,17],['line',30,0],['group',0,0]] as const){
   const zero=item({kind,w,h,style:undefined});
   for(const handle of handles){
    const box=resize(zero,handle,5,3,true);
    expect([box.x,box.y,box.w,box.h].every(Number.isFinite)).toBe(true);
    const selection=resizeSelection([zero,{...zero,id:'second',y:zero.y+20}],handle,5,3,true);
    for(const patch of Object.values(selection))expect([patch.x,patch.y,patch.w,patch.h].every(Number.isFinite)).toBe(true);
   }
  }
 });
 it('resizes all eight handles about their opposite anchors and never inverts',()=>{const b=item();for(const h of handles){const next=resize(b,h,5,3);expect(next.w).toBeGreaterThan(0);expect(next.h).toBeGreaterThan(0);if(h.includes('w'))expect(next.x+next.w).toBeCloseTo(b.x+b.w);if(h.includes('n'))expect(next.y+next.h).toBeCloseTo(b.y+b.h);}expect(resize(b,'nw',100,100)).toMatchObject({w:.5,h:.5});});
 it('uses local axes for a rotated resize',()=>{const b=item({rotation:90});const n=resize(b,'e',0,10);expect(n.w).toBeCloseTo(40);expect(n.h).toBe(10);expect(n.x).toBeCloseTo(b.x);expect(n.y).toBeCloseTo(b.y);});
 it('side handles reflow text, corners scale font and Shift preserves proportions',()=>{const b=item();expect(resizeItem(b,'e',15,0).style).toBeUndefined();expect(resizeItem(b,'se',30,10).style?.size_mm).toBe(6);const n=resize(b,'se',15,3,true);expect(n.w/n.h).toBeCloseTo(3);expect(axisDelta(3,7,true)).toEqual([0,7]);});
 it('never moves registration marks or stretches scientific symbols',()=>{expect(resizeItem(item({kind:'marks'}),'se',10,10)).toEqual({});const n=resizeItem(item({kind:'spotkey',true_scale:true}),'e',30,0);expect(n.w).toBeUndefined();expect(n.h).toBeUndefined();expect(n.style?.size_mm).toBe(6);});
 it('snaps edges and centres to items, margins and page centres; Alt is zero tolerance',()=>{const b={x:8.4,y:49,w:10,h:10};expect(snap(b,[],[100,100],8,1).delta[0]).toBeCloseTo(-.4);expect(snap(b,[],[100,100],8,0)).toEqual({delta:[0,0],guides:[]});expect(snap({x:20.4,y:20,w:5,h:5},[{x:20,y:50,w:15,h:10}],[100,100],8,1).guides).toContainEqual({axis:'x',at:20});});
 it('measures rotated bounds, box hits and all align/distribute operations',()=>{expect(bounds([item({rotation:90})])).toMatchObject({x:0,y:20,w:10,h:30});expect(hitBox(item({rotation:90}),{x:21,y:11,w:1,h:1})).toBe(false);expect(hitBox(item({rotation:90}),{x:1,y:21,w:1,h:1})).toBe(true);const rows=[item(),item({id:'b',x:70,y:50,w:10,h:20}),item({id:'c',x:35,y:40,w:20,h:30})];expect(arrange(rows,'align-left').b).toEqual({x:10});expect(arrange(rows,'align-right').title).toEqual({x:50});expect(arrange(rows,'align-center').b).toEqual({x:40});expect(arrange(rows,'align-top').b).toEqual({y:20});expect(arrange(rows,'align-middle').title).toEqual({y:40});expect(arrange(rows,'align-bottom').title).toEqual({y:60});expect(arrange(rows,'distribute-x').c).toEqual({x:45});expect(arrange(rows.slice(0,2),'distribute-y')).toEqual({});});
});
describe('atomic live-field editing',()=>{
 const runs:Run[]=[{text:'Sheet '},{field:'sheet'},{text:' / '},{field:'sheets'}];
 it('retains untouched fields, replaces only a selected token and supports plain paste/newlines',()=>{expect(replaceRuns(runs,6,7,[{text:'Cover\npage'}])).toEqual([{text:'Sheet Cover\npage / '},{field:'sheets'}]);expect(replaceRuns(runs,10,11,[{field:'sample'}]).at(-1)).toEqual({field:'sample'});expect(normalize([{text:'a'},{text:''},{text:'b'},{field:'sheet'},{text:'c'}])).toEqual([{text:'ab'},{field:'sheet'},{text:'c'}]);});
 it('resolves individual chips in a mixed title without jumping to field identifiers',()=>{expect(fieldValues(item({resolved:'Mount: Sheet 2 / 6',runs:[{field:'title'},{text:': Sheet '},{field:'sheet'},{text:' / '},{field:'sheets'}]}))).toEqual({title:'Mount',sheet:'2',sheets:'6'});});
 it('forces sheet scope when a dependent live value is removed, including duplicate fields',()=>{expect(effectiveScope(item({sheet_dependent:true}),runs,[{text:'Cover'}],'all').scope).toBe('sheet');expect(effectiveScope(item(),[{field:'title'}],[{text:'Cover'}],'all').scope).toBe('all');expect(effectiveScope(item(),[{field:'sheet'},{field:'sheet'}],[{field:'sheet'}],'all').scope).toBe('sheet');expect(effectiveScope(item(),runs,[{text:'Page '},...runs.slice(1)],'all').scope).toBe('all');});
});
describe('every live field retains its provenance', () => {
 const dependent = new Set(['sheet', 'sample', 'grains', 'area', 'scale', 'magnification', 'median', 'details']);
 for (const field of fieldNames) it(`detects typed ${field}, restores it and protects its scope`, () => {
  const base = item({runs:[{text:'Value: '},{field},{text:' / '},{field}],sheet_dependent:dependent.has(field)});
  const moved = {...base,x:55,edited:true,style:{...defaultStyle,bold:true}};
  expect(typedValue(moved,base)).toBe(false);
  expect(typedSheetValue(moved,base)).toBe(false);
  const after:Run[]=[{text:'Value: invented / '},{field}];
  const typed={...moved,runs:after};
  expect(typedValue(typed,base)).toBe(true);
  expect(typedSheetValue(typed,base)).toBe(dependent.has(field));
  expect(sheetFields.has(field)).toBe(dependent.has(field));
  const rule=effectiveScope(base,base.runs!,after,'all');
  expect(rule.scope).toBe(dependent.has(field)?'sheet':'all');
  expect(Boolean(rule.note)).toBe(dependent.has(field));
  const key='invented:1';
  const data=patchItems(emptyItems(),[base.id],{runs:after},key,rule.scope);
  expect(typedValue(resolveItems([base],data,key,1)[0],base)).toBe(true);
  const other=resolveItems([base],data,'invented:2',2)[0];
  expect(other.runs).toEqual(dependent.has(field)?base.runs:after);
  const restored=patchItems(data,[base.id],{runs:base.runs},key,rule.scope);
  expect(typedValue(resolveItems([base],restored,key,1)[0],base)).toBe(false);
 });
 it('does not label plain additions as typed or force sheet scope for a global field in a mixed item',()=>{
  expect(typedValue(item({runs:[{text:'Note'}],edited:true}),undefined)).toBe(false);
  const base=item({runs:[{field:'title'},{field:'sheet'}],sheet_dependent:true});
  const after:Run[]=[{text:'Cover'},{field:'sheet'}];
  expect(typedValue({...base,runs:after},base)).toBe(true);
  expect(typedSheetValue({...base,runs:after},base)).toBe(false);
  expect(effectiveScope(base,base.runs!,after,'all')).toEqual({scope:'all',note:''});
 });
});
describe('durable page designs',()=>{
 it('reopens duplicated vertical/horizontal lines and zero-size group containers',()=>{
  for(const [kind,w,h] of [['line',0,17],['line',30,0],['group',0,0]] as const){
   const source=item({id:'divider.1',kind,w,h,runs:undefined,style:undefined});
   const copy=duplicateItems(emptyItems(),[source],'invented:1','sheet',()=> 'added.copy');
   const restored=readItems(JSON.parse(JSON.stringify(copy.data)));
   expect(restored).not.toBeNull();
   expect(resolveItems([],restored!,'invented:1',1)[0]).toMatchObject({kind,w,h});
  }
  expect(readItems({...emptyItems(),all:{bad:{positions:{strip:{w:-1}}}}})).toBeNull();
 });
 it('keeps texts/styles across templates but restores separate geometry when switching back',()=>{let d=patchItems(emptyItems(),['title'],{x:22,runs:[{text:'Cover'}],style:{bold:true}},'area:0','all');d={...d,template:'side'};expect(resolveItems([item()],d,'area:0',1)[0]).toMatchObject({x:10,runs:[{text:'Cover'}],style:{bold:true}});d=patchItems(d,['title'],{x:41},'area:0','all');expect(resolveItems([item()],{...d,template:'strip'},'area:0',1)[0].x).toBe(22);expect(resolveItems([item()],d,'area:0',1)[0].x).toBe(41);});
 it('sheet-specific overrides win and do not leak to another stable page key',()=>{let d=patchItems(emptyItems(),['title'],{runs:[{text:'All'}]},'area:0','all');d=patchItems(d,['title'],{runs:[{text:'One'}]},'area:0','sheet');expect(resolveItems([item()],d,'area:0',1)[0].runs).toEqual([{text:'One'}]);expect(resolveItems([item()],d,'area:1',2)[0].runs).toEqual([{text:'All'}]);expect(resetItems(d,['title'],'area:0','sheet').sheets['area:0']).toEqual({});});
 it('duplicates only added shapes, regenerates group identity, hides and restores templates',()=>{let d=addItem(emptyItems(),'text','area:0','all','added.1');const added=resolveItems([],d,'area:0',1)[0];expect(added).toMatchObject({x:16,y:32,w:60,h:12,runs:[{text:'Text'}]});const copy=duplicateItems(d,[item({kind:'map'}),added],'area:0','sheet',()=> 'added.2');expect(copy.ids).toEqual(['added.2']);expect(copy.data.added).toHaveLength(2);expect(copy.data.added[1].scope).toBe('area:0');d=deleteItems(d,['title'],'area:0','all');expect(d.all.title.hidden).toBe(true);expect(patchItems(d,['title'],{hidden:false},'area:0','all').all.title.hidden).toBe(false);});
 it('defaults contain only template and item styles, never literal text or positions',()=>{const data=patchItems(emptyItems('corner'),['title'],{x:20,runs:[{text:'Project text'}],style:{bold:true}},'a:0','all');const saved=designDefault(data);expect(saved).toEqual({version:1,template:'corner',styles:{title:{bold:true}}});expect(readDefault({getItem:k=>k===DEFAULT_KEY?JSON.stringify(saved):null})?.all.title).toEqual({style:{bold:true}});});
 it('preserves unknown data by rejecting it without mutation',()=>{const v={version:99,template:'future',all:{unknown:[1,2]}};const bytes=JSON.stringify(v);expect(readItems(v)).toBeNull();expect(JSON.stringify(v)).toBe(bytes);expect(readItems({...emptyItems(),all:{title:{x:NaN}}})).toBeNull();});
 it('does not move corner marks or let free text replace generated real-size labels',()=>{const d=patchItems(emptyItems(),['marks','scale'],{x:70,w:90,runs:[{text:'misleading'}]},'area:0','all');const items=resolveItems([item({id:'marks',kind:'marks'}),item({id:'scale',true_scale:true,kind:'scalebar'})],d,'area:0',1);expect(items[0].x).toBe(10);expect(items[1].w).toBe(30);expect(items[1].runs).toEqual([{field:'title'}]);});
});
describe('core adapter and fake',()=>{
 it('supplies 1-based pages, stable keys and live fields for all five layouts',()=>{for(const template of ['strip','header','side','corner','bottom'] as TemplateId[]){const p=fakePage(plan(),emptyItems(template),1);expect(p.sheet).toBe(1);expect(p.key).toBe('area-uuid:1');expect(p.items.find(i=>i.id==='count.area-uuid')?.resolved).toBe(['strip','side'].includes(template)?'2 grains · area area-uuid':'area area-uuid · 2 grains');expect(p.items.find(i=>i.id==='spotkey')?.true_scale).toBe(true);}});
 it('uses the measured core page when available, keeps legacy plans unchanged and forwards opaque versions',async()=>{const p=plan(),future={version:99},measured={sheet:1,key:'stable',items:[],svg:'',warnings:[]};expect(withItems(p,undefined)).toBe(p);expect(withItems(p,future).params.print_items).toEqual(future);const calls:unknown[]=[];expect(await measurePage({printPageItems:async(...args)=>{calls.push(args);return measured;}},p,future,1)).toBe(measured);expect(calls).toHaveLength(1);expect(()=>workerItems({},p,{},1)).toThrow('does not support');await expect(measurePage({},p,{},1)).rejects.toThrow('does not support');await expect(nativeItems(async()=>{throw new Error('unknown command print_page_items');},p,{},1)).rejects.toThrow('unknown command');await expect(nativeItems(async()=>{throw new Error('bad geometry');},p,{},1)).rejects.toThrow('bad geometry');});
});

it('moves the opposite resize anchor consistently for rotated boxes and all corner angles',()=>{
 const rotatedPoint=(b:{x:number;y:number;w:number;h:number;rotation?:number},u:number,v:number)=>{const a=(b.rotation??0)*Math.PI/180;return [b.x+(u+1)*b.w/2*Math.cos(a)-(v+1)*b.h/2*Math.sin(a),b.y+(u+1)*b.w/2*Math.sin(a)+(v+1)*b.h/2*Math.cos(a)];};
 for(const angle of [0,15,90,180,270])for(const h of handles){const b=item({rotation:angle}),n=resize(b,h,2,3);const u=h.includes('e')?-1:h.includes('w')?1:0,v=h.includes('s')?-1:h.includes('n')?1:0;const before=rotatedPoint(b,u,v),after=rotatedPoint(n,u,v);expect(after[0]).toBeCloseTo(before[0]);expect(after[1]).toBeCloseTo(before[1]);}
});

it('separates only the measured overlay and preserves embedded band pixels byte for byte',()=>{
 const inner='<g data-page-items="1"><g data-page-item="title"><text>Mount</text></g></g>';
 const image='<image href="data:image/png;base64,AA=="/>';
 const svg=`<svg viewBox="0 0 210 297">${image}${inner}</svg>`;
 const page={sheet:1,key:'a:1',items:[item()],svg:`<svg>${inner}</svg>`,warnings:[]};
 const separated=separatePage(svg,page);
 expect(separated).toEqual({background:`<svg viewBox="0 0 210 297">${image}</svg>`,overlay:page.svg,separated:true});
 expect(separatePage(svg,{...page,svg:'<svg><g>unrecognised</g></svg>'})).toEqual({background:svg,overlay:'',separated:false});
});
it('refuses malformed geometry and styles without altering the saved value',()=>{
 for(const override of [{positions:{strip:{w:-1}}},{positions:{strip:{x:Infinity}}},{style:{size_mm:0}},{style:'bad'},{runs:[null]}]){
  const data={...emptyItems(),all:{title:override}};
  expect(readItems(data)).toBeNull();
 }
});

it('group resizing scales relative positions and protects scientific dimensions',()=>{
 const items=[item(),item({id:'b',x:50}),item({id:'scale',kind:'spotkey',true_scale:true,x:80})];
 const resized=resizeSelection(items,'se',100,10,true);
 expect(resized.title.w).toBeCloseTo(60);expect(resized.b.x).toBeCloseTo(90);expect(resized.scale.w).toBeUndefined();expect(resized.scale.x).toBeCloseTo(150);
 const aligned=arrange([item({rotation:90}),item({id:'b',x:60})],'align-left');
 const box=bounds([{...item({id:'b',x:60}),...aligned.b}]);expect(box.x).toBeCloseTo(0);
});

it('layer steps work with tied z values and retain selected group order',()=>{
 const layers=[item({id:'a',z:1}),item({id:'b',z:1}),item({id:'c',z:1}),item({id:'d',z:2})];
 const forward=reorder(layers,['a','b'],true);expect(Object.entries(forward).sort((a,b)=>a[1]-b[1]).map(([id])=>id)).toEqual(['c','a','b','d']);
 const backward=reorder(layers,['c','d'],false);expect(Object.entries(backward).sort((a,b)=>a[1]-b[1]).map(([id])=>id)).toEqual(['a','c','d','b']);
});

it('extracts native editable DOM with plain newlines and atomic live chips',()=>{
 const text=(value:string)=>({nodeType:3,textContent:value});
 const element=(tagName:string,childNodes:unknown[]=[],dataset:Record<string,string>={})=>({nodeType:1,tagName,childNodes,dataset});
 const root=element('DIV',[text('Note '),element('SPAN',[text('2')],{field:'sheet'}),element('BR'),element('DIV',[text('<plain>')])]);
 expect(runsFromDOM(root as unknown as Node)).toEqual([{text:'Note '},{field:'sheet'},{text:'\n<plain>'}]);
 const lines=element('DIV',[element('DIV',[text('a')]),element('DIV',[element('BR')]),element('DIV',[text('b')])]);
 expect(runsFromDOM(lines as unknown as Node)).toEqual([{text:'a\n\nb'}]);
 expect(runsFromDOM(element('DIV',[element('BR')]) as unknown as Node)).toEqual([]);
});

it('machine defaults also retain shape paints without positions or project text',()=>{
 const data=patchItems(emptyItems(),['divider.1'],{stroke:'#987654',fill:'#ffffff',x:55},'a:1','all');
 const preference=designDefault(data);expect(preference.shapes).toEqual({'divider.1':{stroke:'#987654',fill:'#ffffff'}});
 expect(readDefault({getItem:()=>JSON.stringify(preference)})?.all['divider.1']).toEqual({stroke:'#987654',fill:'#ffffff'});
});

it('resetting this sheet returns to the shared design without clearing other sheets',()=>{
 let data=patchItems(emptyItems(),['title'],{runs:[{text:'Shared'}]},'a:1','all');data=patchItems(data,['title'],{runs:[{text:'Local'}]},'a:1','sheet');data=patchItems(data,['title'],{x:44},'b:1','sheet');data=addItem(data,'text','a:1','sheet','added.local');data=addItem(data,'rect','a:1','all','added.shared');
 const reset=resetDesign(data,'a:1','sheet');expect(reset.all.title.runs).toEqual([{text:'Shared'}]);expect(reset.sheets['a:1']).toBeUndefined();expect(reset.sheets['b:1']).toEqual(data.sheets['b:1']);expect(reset.added.map(item=>item.id)).toEqual(['added.shared']);expect(resetDesign(data,'a:1','all')).toEqual(emptyItems());
});

it('a partial multi-selection style patch retains each item’s independent font, size and paint',()=>{
 const a=item({id:'title',style:{...defaultStyle,size_mm:4,color:'#123456'}}),b=item({id:'sample.a',style:{...defaultStyle,font:'plex-serif',size_mm:7,italic:true,color:'#654321'}});
 const data=patchItems(emptyItems(),[a.id,b.id],{style:{bold:true}},'a:1','all');
 const result=resolveItems([a,b],data,'a:1',1);
 expect(result[0].style).toEqual({...a.style,bold:true});expect(result[1].style).toEqual({...b.style,bold:true});
 expect(data.all.title.style).toEqual({bold:true});
});
it('native page-item IPC decodes binary Tauri responses and sends Rust’s camel-case argument names',async()=>{
 const page={sheet:1,key:'a:1',items:[],svg:'<svg/>',warnings:[]};const calls:unknown[]=[];
 const response=new TextEncoder().encode(JSON.stringify(page));
 const measured=await nativeItems(async(op,args)=>{calls.push({op,args});return response.buffer;},plan(),emptyItems(),1);
 expect(measured).toEqual(page);expect(calls).toEqual([{op:'print_page_items',args:{plan:JSON.stringify(plan()),printItems:JSON.stringify(emptyItems()),sheet:1}}]);
});
it('placed spot circles cannot move through resize, alignment or a mixed resize',()=>{
 const marker=item({id:'spotmarker.synthetic',kind:'spotdot',true_scale:true});
 expect(resizeItem(marker,'se',20,20)).toEqual({});
 expect(arrange([marker,item({id:'name'})],'align-left')).not.toHaveProperty(marker.id);
 expect(resizeSelection([marker,item({id:'name'})],'se',20,20)).not.toHaveProperty(marker.id);
});
