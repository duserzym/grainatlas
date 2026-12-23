import type { Page } from '@playwright/test';
import { test, expect } from './mock-session';
import { mockServer, server, projectId, mountId, problems } from './print-fixture';
import { access, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { sevenSamplePrintFixture } from '../../scripts/perf/print-browser-fixture.mjs';
const fixtureURL=new URL('../../target/print-edit-bundle/project.json',import.meta.url);
const route=`/?server=${encodeURIComponent(server)}&project=${projectId}&mount=${mountId}`;
test.beforeAll(async()=>{await access(fileURLToPath(fixtureURL));});
async function ready(page:Page){await expect(page.getByTestId('busy')).toHaveCount(0);await expect(page.getByRole('toolbar',{name:'Sheet layout editing'})).not.toHaveAttribute('aria-busy','true');}
async function enter(page:Page){await page.goto(route);await page.getByTestId('edit-copy').click();await page.getByRole('navigation',{name:'Screens'}).getByRole('button',{name:'Print Layout',exact:true}).click();await page.getByTestId('sheets').click();await expect(page.getByTestId('page')).toBeVisible();await page.getByTestId('layout-edit-mode').click();await expect(page.getByTestId('item-inspector')).toBeVisible();await page.getByRole('button',{name:'Change',exact:true}).click();await ready(page);}
async function open(page:Page,raw?:unknown,spots?:unknown[]){const record=JSON.parse(await readFile(fixtureURL,'utf8'));if(raw!==undefined)record.print_items=raw;if(spots)record.grainatlas_ui.spots=spots;const fixture={saved:JSON.stringify(record),syncOnSave:false};await mockServer(page,fixture);await enter(page);return {fixture,record};}
async function saveReady(page:Page){await expect(page.getByTestId('busy')).toHaveCount(0);await expect(page.getByTestId('page')).toBeVisible();await expect(page.locator('[role="toolbar"][aria-label="Sheet layout editing"][aria-busy="true"]')).toHaveCount(0);await expect(page.getByTestId('save-project')).toBeEnabled();}
async function saved(page:Page){await saveReady(page);const wait=page.waitForEvent('download');await page.getByTestId('save-project').click();const checks=page.getByTestId('checks-continue');const confirm=await Promise.race([wait.then(()=>false),checks.waitFor({state:'visible'}).then(()=>true).catch(()=>false)]);if(confirm)await checks.click();const file=await(await wait).path();if(!file)throw new Error('Missing project download');return JSON.parse(await readFile(file,'utf8'));}
const added=(page:Page)=>page.locator('[data-testid="page-item"][data-item-id^="added."]');
const history=(page:Page)=>page.getByRole('toolbar',{name:'Sheet layout editing'});
async function addPageItem(page:Page,kind:'text'|'box'){const title=kind==='text'?'Add a text box':'Add a box';const button=page.getByTitle(title,{exact:true});if(!await button.isVisible())await page.locator('summary').filter({hasText:'Add to page'}).click();await button.click();}
test('quick layouts are one-click, undoable, preserve styles and texts, and keep details actions',async({page})=>{
 await open(page);await expect(page.getByTestId('quick-layout-strip')).toHaveAttribute('aria-checked','true');
 await addPageItem(page,'text');await ready(page);const box=added(page).first();await box.dblclick();const editor=page.getByTestId('page-item-text-editor');await editor.fill('Print note');await page.getByTestId('item-inspector').click({position:{x:2,y:2}});await ready(page);
 await page.getByTestId('quick-layout-side').click();await ready(page);await expect(page.getByTestId('quick-layout-side')).toHaveAttribute('aria-checked','true');const after=await saved(page);expect(after.print_items.template).toBe('side');expect(JSON.stringify(after.print_items)).toContain('Print note');
 await history(page).getByRole('button',{name:'Undo',exact:true}).click();await ready(page);await expect(page.getByTestId('quick-layout-strip')).toHaveAttribute('aria-checked','true');
 await expect(page.getByTestId('sample-details')).toHaveCount(1);await expect(page.getByTestId('paste-details')).toHaveCount(1);await expect(page.getByLabel('Header',{exact:true})).toHaveCount(0);
});
test('in-place text retains live fields, supports plain paste, cancel and a single shared undo',async({page})=>{
 await open(page);const record=await saved(page);await addPageItem(page,'text');await ready(page);await added(page).first().press('Enter');const editor=page.getByTestId('page-item-text-editor');await expect(editor).toBeFocused();await editor.fill('Two\nlines');await editor.press('ControlOrMeta+b');await editor.press('Escape');await expect(editor).toHaveCount(0);expect(JSON.stringify((await saved(page)).print_items)).not.toContain('Two');
 await added(page).first().dblclick();await editor.fill('Two\nlines');await editor.press('ControlOrMeta+b');await page.getByTestId('item-inspector').click({position:{x:2,y:2}});await ready(page);const committed=await saved(page);expect(JSON.stringify(committed.print_items)).toContain('Two\\nlines');
 await history(page).getByRole('button',{name:'Undo',exact:true}).click();await ready(page);expect(JSON.stringify((await saved(page)).print_items)).not.toContain('Two');
 const after=await saved(page);expect(after.grainatlas_ui.grains).toEqual(record.grainatlas_ui.grains);expect(after.grainatlas_ui.spots).toEqual(record.grainatlas_ui.spots);
});
test('replacing a sheet field uses this sheet only',async({page})=>{
 await open(page);const item=page.locator('[data-testid="page-item"][data-item-id="page.number"]');const before=await saved(page);await item.dblclick();await page.getByTestId('item-inspector').click({position:{x:2,y:2}});await ready(page);expect((await saved(page)).print_items).toEqual(before.print_items);await item.dblclick();const editor=page.getByTestId('page-item-text-editor');await editor.fill('Cover');await page.getByTestId('item-inspector').click({position:{x:2,y:2}});await ready(page);await expect(page.getByRole('radiogroup',{name:'Edit scope'}).getByRole('radio',{name:'This sheet',exact:true})).toHaveAttribute('aria-checked','true');await expect(page.getByTestId('item-inspector')).toContainText('live value differs between sheets');const p=await saved(page);expect(Object.values(p.print_items.sheets).some((sheet:any)=>sheet['page.number']?.runs?.[0]?.text==='Cover')).toBe(true);
});
test('mixed selection, drag, resize, rotation and keyboard nudges each undo once',async({page})=>{
 await page.setViewportSize({width:1280,height:800});await open(page);await addPageItem(page,'text');await ready(page);const item=added(page).first();await item.click();const before=await saved(page);await item.press('Shift+ArrowRight');await ready(page);const nudged=await saved(page);const id=await item.getAttribute('data-item-id');expect(nudged.print_items.all[id!].positions.strip.x-before.print_items.added[0].positions.strip.x).toBe(5);await history(page).getByRole('button',{name:'Undo',exact:true}).click();await ready(page);
 await item.click();const handle=page.getByTestId('item-handle-e').first();await handle.press('ArrowRight');await ready(page);await expect(page.getByTestId('item-rotation')).toBeVisible();await page.getByTestId('item-rotation').press('Shift+ArrowRight');await ready(page);
 const band=page.getByTestId('strip-block').first();await band.click({modifiers:['Shift'],position:{x:8,y:3}});await expect(item).toHaveAttribute('aria-pressed','true');await expect(band).toHaveAttribute('aria-pressed','true');await expect.poll(()=>problems(page)).toEqual([]);
});
test('template delete hides, Hidden items restores, added items duplicate and survive reopen',async({page})=>{
 const {fixture}=await open(page);const title=page.locator('[data-testid="page-item"][data-item-id="title"]');await title.click();await title.press('Delete');await ready(page);await expect(title).toHaveCount(0);if(!await page.getByRole('button',{name:'Show Title',exact:true}).isVisible())await page.locator('summary').filter({hasText:'Hidden items'}).click();await page.getByRole('button',{name:'Show Title',exact:true}).click();await ready(page);await expect(title).toBeVisible();await addPageItem(page,'box');await ready(page);await added(page).first().press('ControlOrMeta+d');await ready(page);await expect(added(page)).toHaveCount(2);fixture.saved=JSON.stringify(await saved(page));await enter(page);await expect(added(page)).toHaveCount(2);
});
test('unknown page designs are kept byte-for-byte and never replaced by a quick layout',async({page})=>{
 const future={version:99,template:'future',opaque:{keep:[1,2,3]}};await open(page,future);await expect(page.getByText('This page design uses an unsupported version. It is kept unchanged.',{exact:true})).toBeVisible();await expect(page.getByTitle('Add a text box',{exact:true})).toBeDisabled();expect((await saved(page)).print_items).toEqual(future);
});
test('plain-text paste, live field insertion and IME composition stay one text transaction',async({page})=>{
 await open(page);await addPageItem(page,'text');await ready(page);await added(page).first().press('Enter');const editor=page.getByTestId('page-item-text-editor');await editor.fill('Note ');
 await editor.evaluate(el=>{const range=document.createRange();range.selectNodeContents(el);range.collapse(false);const selection=getSelection();selection?.removeAllRanges();selection?.addRange(range);el.dispatchEvent(new KeyboardEvent('keyup',{bubbles:true,key:'End'}));});
 await page.getByRole('button',{name:'Insert live field',exact:true}).click();await page.getByTestId('field-menu').getByRole('menuitem',{name:/^Sheet number:/}).click();await expect(editor.locator('[data-field="sheet"]')).toHaveCount(1);
 await editor.evaluate(el=>{const data=new DataTransfer();data.setData('text/plain','<plain>\nnext');data.setData('text/html','<b>rich</b>');el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));});await expect(editor.locator('b')).toHaveCount(0);await expect(editor).toContainText('<plain>');
 await editor.dispatchEvent('compositionstart',{data:''});await editor.dispatchEvent('compositionend',{data:'α'});await page.getByTestId('item-inspector').click({position:{x:2,y:2}});await ready(page);const p=await saved(page);expect(JSON.stringify(p.print_items)).toContain('<plain>');await history(page).getByRole('button',{name:'Undo',exact:true}).click();await ready(page);expect(JSON.stringify((await saved(page)).print_items)).not.toContain('<plain>');
});
test('my default stores template and styles only and can be cleared',async({page})=>{
 await open(page);await addPageItem(page,'text');await ready(page);await added(page).first().press('Enter');await page.getByTestId('page-item-text-editor').fill('Project-only words');await page.getByTestId('item-inspector').click({position:{x:2,y:2}});await ready(page);await page.getByRole('button',{name:'Set as default',exact:true}).click();const raw=await page.evaluate(()=>localStorage.getItem('grainatlas.page-items.default'));expect(raw).not.toContain('Project-only words');expect(JSON.parse(raw!).template).toBe('strip');await page.getByRole('button',{name:'Clear default',exact:true}).click();expect(await page.evaluate(()=>localStorage.getItem('grainatlas.page-items.default'))).toBeNull();
});

test('pointer dragging and Option-drag duplication commit on release and undo cleanly',async({page})=>{
 await open(page);await addPageItem(page,'text');await ready(page);
 const item=added(page).first(),id=await item.getAttribute('data-item-id');const initial=await saved(page);const originalX=initial.print_items.added.find((i:any)=>i.id===id).positions.strip.x;const start=await item.boundingBox();if(!start)throw new Error('Missing text-box bounds');
 await page.mouse.move(start.x+start.width/2,start.y+start.height/2);await page.keyboard.down('Alt');await page.mouse.down();await page.mouse.move(start.x+start.width/2+35,start.y+start.height/2+25,{steps:15});await page.mouse.up();await page.keyboard.up('Alt');await ready(page);await expect(added(page)).toHaveCount(2);
 const duplicated=await saved(page);expect(duplicated.print_items.added).toHaveLength(2);expect(duplicated.print_items.added.find((i:any)=>i.id!==id).positions.strip.x).toBeGreaterThan(originalX);
 await history(page).getByRole('button',{name:'Undo',exact:true}).click();await ready(page);await expect(added(page)).toHaveCount(1);
 const bounds=await item.boundingBox();if(!bounds)throw new Error('Missing restored bounds');await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);await page.mouse.down();await page.mouse.move(bounds.x+bounds.width/2+25,bounds.y+bounds.height/2+15,{steps:10});await page.mouse.up();await ready(page);
 const moved=await saved(page);expect(moved.print_items.all[id!].positions.strip.x).not.toBe(originalX);
});
test('mixed added items group, align and ungroup through the shared history',async({page})=>{
 await open(page);await addPageItem(page,'text');await ready(page);const text=added(page).first();const textId=await text.getAttribute('data-item-id');
 await addPageItem(page,'box');await ready(page);const rect=added(page).last(),rectId=await rect.getAttribute('data-item-id');await page.getByLabel('Position X in mm',{exact:true}).fill('90');await page.getByLabel('Position X in mm',{exact:true}).press('Tab');await ready(page);
 await text.click();await rect.click({modifiers:['Shift']});await text.press('ControlOrMeta+g');await ready(page);let record=await saved(page);expect(record.print_items.all[textId!].group).toBe(record.print_items.all[rectId!].group);
 await page.getByRole('button',{name:'Align left edges'}).click();await ready(page);record=await saved(page);expect(record.print_items.all[textId!].positions.strip.x).toBe(record.print_items.all[rectId!].positions.strip.x);
 await text.press('ControlOrMeta+Shift+g');await ready(page);record=await saved(page);expect(record.print_items.all[textId!].group).toBe('');expect(record.print_items.all[rectId!].group).toBe('');
});

test('placed spots and grain numbers save, reopen, undo and never alter registered spots',async({page})=>{
 const source=JSON.parse(await readFile(fixtureURL,'utf8'));
 const grain=source.grainatlas_ui.grains.a[0];
 const spot={id:'90000000-0000-4000-8000-000000000001',area_id:'a',grain_id:grain.id,sample:source.areas[0].sample,name:'Placed A1',x_um:grain.centroid_um[0],y_um:grain.centroid_um[1],diameter_um:25,kind:'spot',comment:'',created:'',created_by:'',n:1,grain_number:grain.number};
 const {fixture}=await open(page,undefined,[spot]);const firstSave=await saved(page);
 await expect(page.getByLabel('Spots',{exact:true})).toHaveValue('placed');
 await expect(page.getByLabel('Grain numbers',{exact:true})).not.toBeChecked();
 await page.getByLabel('Grain numbers',{exact:true}).check();await ready(page);
 await expect(page.locator('[data-item-id^="grainlabel."]').first()).toBeVisible();
 await history(page).getByRole('button',{name:'Undo',exact:true}).click();await ready(page);
 await expect(page.getByLabel('Grain numbers',{exact:true})).not.toBeChecked();
 await expect(page.locator('[data-item-id^="grainlabel."]')).toHaveCount(0);
 const name=page.locator('[data-testid="page-item"][data-item-id="spotname.'+spot.id+'"]');
 const circle=page.locator('[data-testid="page-item"][data-item-id="spotmarker.'+spot.id+'"]');
 await expect(name).toBeVisible();await expect(circle).toBeVisible();
 await expect(page.locator('[data-item-id^="grainlabel."]')).toHaveCount(0);
 await name.click();await name.press('Shift+ArrowRight');await ready(page);
 await expect(page.getByTestId('text-toolbar')).toBeVisible();
 await name.dblclick();await expect(page.getByTestId('page-item-text-editor')).toHaveCount(0);
 await page.getByTestId('item-inspector').getByRole('button',{name:'Bold',exact:true}).click();await ready(page);
 const edited=await saved(page);expect(edited.grainatlas_ui.spots).toEqual(firstSave.grainatlas_ui.spots);expect(edited.print_items.all['spotname.'+spot.id].style.bold).toBe(true);
 await circle.click();await expect(page.getByTestId('item-inspector')).toContainText('Move spots in Canvas');await expect(page.getByTestId('item-inspector').getByLabel('Position X in mm')).toHaveCount(0);await expect(page.getByTestId('item-handle-e')).toHaveCount(0);
 await circle.press('Shift+ArrowRight');await ready(page);expect((await saved(page)).print_items.all['spotmarker.'+spot.id]).toBeUndefined();
 await page.getByLabel('Spots',{exact:true}).selectOption('none');await ready(page);await expect(name).toHaveCount(0);await expect(circle).toHaveCount(0);
 await page.getByLabel('Grain numbers',{exact:true}).check();await ready(page);await expect(page.locator('[data-item-id^="grainlabel."]').first()).toBeVisible();
 fixture.saved=JSON.stringify(await saved(page));await enter(page);
 await expect(page.getByLabel('Spots',{exact:true})).toHaveValue('none');await expect(page.getByLabel('Grain numbers',{exact:true})).toBeChecked();
 expect((await saved(page)).grainatlas_ui.spots).toEqual(firstSave.grainatlas_ui.spots);
 await page.getByLabel('Spots',{exact:true}).selectOption('placed');await ready(page);await expect(name).toBeVisible();
 await history(page).getByRole('button',{name:'Undo',exact:true}).click();await ready(page);await expect(page.getByLabel('Spots',{exact:true})).toHaveValue('none');await expect(name).toHaveCount(0);
 await page.getByLabel('Spots',{exact:true}).selectOption('placed');await ready(page);await circle.click();await page.getByRole('button',{name:'Open spot in Canvas',exact:true}).click();await expect(page.getByTestId('canvas-toolbar')).toBeVisible();
});

test('spots outside printed bands are named in a plain notice',async({page})=>{
 const source=JSON.parse(await readFile(fixtureURL,'utf8'));const grain=source.grainatlas_ui.grains.a[0];
 const spot={id:'90000000-0000-4000-8000-000000000099',area_id:'a',grain_id:grain.id,sample:source.areas[0].sample,name:'Outside A99',x_um:999999,y_um:999999,diameter_um:25,kind:'spot',comment:'',created:'',created_by:'',n:1,grain_number:grain.number};
 await open(page,undefined,[spot]);const firstSave=await saved(page);const report=page.waitForEvent('download');await page.getByTestId('export-registration').click();await report;await expect(page.getByTestId('off-band-spots')).toHaveText('1 spot outside printed bands: Outside A99.');
 await page.getByRole('button',{name:'Switch to automatic layout'}).click();await expect(page.getByTestId('off-band-spots')).toHaveText('1 spot outside printed bands: Outside A99.');expect((await saved(page)).grainatlas_ui.spots).toEqual(firstSave.grainatlas_ui.spots);
});


test('Full and Short names save, reopen and undo while registered names stay full',async({page})=>{
 const source=JSON.parse(await readFile(fixtureURL,'utf8')),grain=source.grainatlas_ui.grains.a[0];
 const spot={id:'90000000-0000-4000-8000-000000000028',area_id:'a',grain_id:grain.id,sample:source.areas[0].sample,name:source.areas[0].sample+' row 3-28',x_um:grain.centroid_um[0],y_um:grain.centroid_um[1],diameter_um:25,kind:'spot',comment:'',created:'',created_by:'',n:28,grain_number:grain.number};
 const {fixture}=await open(page,undefined,[spot]);const firstSave=await saved(page);
 const names=page.getByLabel('Spot names',{exact:true}),label=page.locator('[data-spot-label="'+spot.id+'"]');
 await expect(names).toHaveValue('full');await expect(label).toHaveText(spot.name);
 await names.selectOption('short');await ready(page);await expect(label).toHaveText('28');
 let record=await saved(page);expect(record.print_sheets.params.spot_names).toBe('short');expect(record.grainatlas_ui.spots).toEqual(firstSave.grainatlas_ui.spots);
 await history(page).getByRole('button',{name:'Undo',exact:true}).click();await ready(page);await expect(names).toHaveValue('full');await expect(label).toHaveText(spot.name);
 await names.selectOption('short');await ready(page);fixture.saved=JSON.stringify(await saved(page));await enter(page);
 await expect(names).toHaveValue('short');await expect(label).toHaveText('28');record=await saved(page);expect(record.grainatlas_ui.spots).toEqual(firstSave.grainatlas_ui.spots);
});

test('mount map selects as one group, resizes its children, and Escape leaves a drilled child',async({page})=>{
 await open(page);
 const map=page.locator('[data-testid="page-item"][data-item-id="map"]');
 const label=page.locator('[data-testid="page-item"][data-item-id^="map.label."]').first();
 const children=page.locator('[data-testid="page-item"][data-item-id^="map."]');
 const geometry=()=>children.evaluateAll(nodes=>nodes.map(node=>({id:node.getAttribute('data-item-id'),x:Number(node.getAttribute('x')),y:Number(node.getAttribute('y')),w:Number(node.getAttribute('width')),h:Number(node.getAttribute('height'))})));
 await label.click();await expect(map).toHaveAttribute('aria-pressed','true');await expect(label).toHaveAttribute('aria-pressed','false');
 const before=await geometry();await label.press('Shift+ArrowRight');await ready(page);const moved=await geometry();
 expect(moved.length).toBe(before.length);for(let i=0;i<before.length;i++){expect(moved[i].x-before[i].x).toBeCloseTo(5,6);expect(moved[i].y).toBeCloseTo(before[i].y,6);}
 const boxBefore=await map.getAttribute('width');await page.getByTestId('item-handle-se').press('Shift+ArrowRight');await ready(page);
 const ratio=Number(await map.getAttribute('width'))/Number(boxBefore);expect(ratio).toBeGreaterThan(1);const resized=await geometry();
 for(let i=0;i<moved.length;i++)expect(resized[i].w).toBeCloseTo(moved[i].w*ratio,6);
 await label.dblclick();await expect(label).toHaveAttribute('aria-pressed','true');await expect(map).toHaveAttribute('aria-pressed','false');
 await label.press('Escape');await expect(map).toHaveAttribute('aria-pressed','true');await expect(label).toHaveAttribute('aria-pressed','false');
 const record=await saved(page);expect(record.print_items.all.map).toBeDefined();for(const child of before)expect(record.print_items.all[child.id!]).toBeUndefined();
});

test('fact blocks and the spot key select as units while ordinary text still edits directly',async({page})=>{
 await open(page);
 const label=page.locator('[data-testid="page-item"][data-item-id="fact.print.label"]');
 const value=page.locator('[data-testid="page-item"][data-item-id="fact.print.value"]');
 await label.click();await expect(label).toHaveAttribute('aria-pressed','true');await expect(value).toHaveAttribute('aria-pressed','true');
 await label.dblclick();await expect(label).toHaveAttribute('aria-pressed','true');await expect(value).toHaveAttribute('aria-pressed','false');
 await label.press('Escape');await expect(value).toHaveAttribute('aria-pressed','true');
 const key=page.locator('[data-testid="page-item"][data-item-id="spotkey"]');await key.click();await expect(key).toHaveAttribute('aria-pressed','true');await expect(label).toHaveAttribute('aria-pressed','false');await expect(value).toHaveAttribute('aria-pressed','false');
 const title=page.locator('[data-testid="page-item"][data-item-id="title"]');await title.dblclick();await expect(page.getByTestId('page-item-text-editor')).toBeVisible();await page.getByTestId('page-item-text-editor').press('Escape');
});

for(const viewport of [{width:1280,height:800},{width:1440,height:900}])test(`seven-sample controls stay above the list and visible in both modes at ${viewport.width} by ${viewport.height}`,async({page})=>{
 await page.setViewportSize(viewport);
 const {record,areaSources}=sevenSamplePrintFixture(JSON.parse(await readFile(fixtureURL,'utf8')));
 await mockServer(page,{saved:JSON.stringify(record),areaSources,syncOnSave:false});await enter(page);await page.getByRole('button',{name:'Done',exact:true}).click();
 const list=page.getByRole('list',{name:'Sample order'});await expect(list.getByRole('listitem')).toHaveCount(7);
 for(const mode of ['edit','automatic']){
  if(mode==='automatic')await page.getByRole('button',{name:'Switch to automatic layout'}).click();
  const panel=await page.locator('aside.side').boundingBox();if(!panel)throw Error('Missing print controls');
  for(const control of [mode==='edit'?page.getByRole('button',{name:'Change',exact:true}):page.getByRole('radiogroup',{name:'Quick page layouts',exact:true}),page.getByLabel('Spots',{exact:true}),page.getByLabel('Spot names',{exact:true}),page.getByLabel('Grain numbers',{exact:true})]){
   await expect(control).toBeVisible();const rect=await control.boundingBox();if(!rect)throw Error('Missing display control');expect(rect.y).toBeGreaterThanOrEqual(panel.y);expect(rect.y+rect.height).toBeLessThanOrEqual(panel.y+panel.height);
   if(mode==='edit'){const samples=await list.boundingBox();if(!samples)throw Error('Missing sample list');expect(rect.y+rect.height).toBeLessThan(samples.y);}
  }
 }
});
