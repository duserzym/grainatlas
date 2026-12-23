import { expect, it } from 'vitest';
import { AppStorage, JOURNAL_PREFIX } from './app-storage';
import { FileStorage, type FileCommands } from './file-storage';
import { screenPerformanceMount } from './screen-performance-fixture';
import { savedProjectJSON, savedDraftJSON } from './saved-json';
import { persistProject } from './stored-copy';
import { writeDraft, DRAFT_PREFIX, type Draft } from './drafts';
import type { Project } from './core/types';
import { DeferredWrites } from './deferred-writes';

function legacyStore(values: Map<string,string>, step=()=>{}) {
  return { get length(){return values.size;}, key:(i:number)=>[...values.keys()][i]??null,
    getItem:(key:string)=>values.get(key)??null,
    setItem:(key:string,value:string)=>{values.set(key,value);step();},
    removeItem:(key:string)=>{values.delete(key);step();}, clear:()=>values.clear() };
}
interface Crash { disk: Map<string,string>; legacy: Map<string,string>; step: string }
function fileCommands(disk:Map<string,string>,step=(_step:string)=>{}):FileCommands {
  return {list:async()=>({path:'invented',keys:[...disk.keys()]}),read:async key=>disk.get(key)??null,
    remove:async key=>{disk.delete(key);step('remove');},
    write:async(key,value)=>{step('before atomic write');disk.set(key,value);step('after atomic write and sync');} };
}
async function writes(serialized:boolean) {
  const {areas,grains,elements}=screenPerformanceMount();
  const project={uuid:'invented',areas,grainatlas_ui:{grains,spots:elements.spots,labels:[]}};
  const draft={uuid:'invented',base:elements,base_seen:elements,pending:{...elements,spots:elements.spots.map((s,i)=>i?s:{...s,name:'edit'})},updated_at:'invented'};
  const keys=['grainatlas.project.invented','grainatlas.draft.invented','grainatlas.recent'];
  const prepared = serialized ? [savedProjectJSON(project), savedDraftJSON(draft)] : [];
  const values=[prepared[0]?.text ?? JSON.stringify(project),prepared[1]?.text ?? JSON.stringify(draft),'["invented"]'];
  const disk=new Map(keys.map(key=>[key,JSON.stringify({version:1,value:'old',committed:true})]));
  const legacy=new Map<string,string>(),crashes:Crash[]=[];
  const record=(step:string)=>crashes.push({disk:new Map(disk),legacy:new Map(legacy),step});
  const storage=new AppStorage({indexedDB:()=>undefined,localStorage:()=>legacyStore(legacy,()=>record('journal written/cleared')),fileCommands:async()=>fileCommands(disk,record)});
  await storage.ready();record('before edits');
  keys.forEach((key,i)=>storage.setItem(key,values[i],prepared[i]?.quoted));
  await storage.flushed();
  expect([...legacy.keys()].filter(k=>k.startsWith(JOURNAL_PREFIX))).toEqual([]);
  const recovered=[];
  for(const crash of crashes){
    const copies=new Map(crash.disk),journal=new Map(crash.legacy);
    const reopened=new AppStorage({indexedDB:()=>undefined,localStorage:()=>legacyStore(journal),fileCommands:async()=>fileCommands(copies)});
    await reopened.ready();
    recovered.push({step:crash.step,values:keys.map(key=>reopened.getItem(key))});
    await reopened.flushed();
    // Every synchronous journal at the crash point must survive a reopen,
    // including an older disk file and a file committed before its journal clears.
    keys.forEach((key,i)=>{
      const entry=crash.legacy.get(JOURNAL_PREFIX+key);
      if(entry)expect(reopened.getItem(key)).toBe(values[i]);
    });
  }
  return {recovered,disk:[...disk],steps:crashes.length};
}

it('stopping after every journal/write/clear step recovers identical project, draft and index bytes',async()=>{
  const baseline=await writes(false),incremental=await writes(true);
  expect(incremental).toEqual(baseline);expect(baseline.steps).toBe(13);
  console.log(JSON.stringify({crashPoints:baseline.steps}));
},30000);

it('reuses journal escaping in file envelopes, retaining the original property order and migration metadata',async()=>{
  const key='grainatlas.project.invented',value=' \n"\\é𐐀\u0000';
  const disk=new Map<string,string>(),commands=fileCommands(disk),files=new FileStorage(commands);
  await files.write(key,value,JSON.stringify(value));
  expect(disk.get(key)).toBe(JSON.stringify({version:1,value,committed:true}));
  // Carry-over retains its audit and the same envelope bytes across updates.
  const loaded=new FileStorage(commands);await loaded.load(new Map(),()=>true);
  await loaded.write(key,'new',JSON.stringify('new'));
  expect(disk.get(key)).toBe(JSON.stringify({version:1,value:'new',committed:true}));
  const carried = { carry_over: { key, sha256: 'invented', length: 12, migrated_at: 'invented' },
    value: 'old', version: 1, committed: true, extension: { keep: 'é' } };
  disk.set(key, JSON.stringify(carried));
  const migrated = new FileStorage(commands); await migrated.load(new Map(), () => true);
  await migrated.write(key, value, JSON.stringify(value));
  expect(disk.get(key)).toBe(JSON.stringify({ ...carried, value }));
  await migrated.write(key, null, 'null');
  expect(disk.get(key)).toBe(JSON.stringify({ ...carried, value: null }));
});

it('failed file commit retains the journal and the last safe edit is recovered',async()=>{
  const key='grainatlas.project.invented',legacy=new Map<string,string>(),disk=new Map<string,string>();
  const commands={...fileCommands(disk),write:async()=>{throw new Error('invented disk failure');}};
  const storage=new AppStorage({indexedDB:()=>undefined,localStorage:()=>legacyStore(legacy),fileCommands:async()=>commands});
  await storage.ready();storage.setItem(key,'new');await storage.flushed();
  expect(legacy.get(JOURNAL_PREFIX+key)).toBe(JSON.stringify({value:'new'}));
  const reopened=new AppStorage({indexedDB:()=>undefined,localStorage:()=>legacyStore(legacy),fileCommands:async()=>fileCommands(disk)});
  await reopened.ready();await reopened.flushed();expect(reopened.getItem(key)).toBe('new');
});

it('every project/diff/draft task boundary recovers the completed journals, and a lifecycle flush drains all three', async () => {
  for (const boundary of [0, 1, 2, 3]) for (const flush of [false, true]) {
    const keys = ['grainatlas.project.invented', 'grainatlas.draft.invented'];
    const disk = new Map(keys.map(key => [key, JSON.stringify({ version: 1, value: 'old', committed: true })]));
    const legacy = new Map<string, string>(), tasks: (() => void)[] = [], order: string[] = [];
    const storage = new AppStorage({ indexedDB: () => undefined, localStorage: () => legacyStore(legacy), fileCommands: async () => fileCommands(disk) });
    await storage.ready();
    const queue = new DeferredWrites(run => { tasks.push(run); return () => { const at = tasks.indexOf(run); if (at >= 0) tasks.splice(at, 1); }; });
    const project = savedProjectJSON({ grainatlas_ui: { grains: {}, spots: [{ id: 's', name: 'final' }], labels: [] } });
    const draft = savedDraftJSON({ pending: { grains: [], spots: [{ id: 's', name: 'final' }], labels: [] } });
    queue.enqueue({}, () => {
      order.push('project'); storage.setItem(keys[0], project.text, project.quoted);
      queue.enqueue({}, () => { order.push('diff'); queue.enqueue({}, () => { order.push('draft'); storage.setItem(keys[1], draft.text, draft.quoted); }); });
    });
    for (let i = 0; i < boundary; i++) tasks.shift()!();
    if (flush) queue.flush();
    expect(order).toEqual(['project', 'diff', 'draft'].slice(0, flush ? 3 : boundary));
    // Crash before the next task or asynchronous file commit can run.
    const savedDisk = new Map(disk), savedJournal = new Map(legacy);
    const reopened = new AppStorage({ indexedDB: () => undefined, localStorage: () => legacyStore(savedJournal), fileCommands: async () => fileCommands(savedDisk) });
    await reopened.ready();
    expect(keys.map(key => reopened.getItem(key))).toEqual([
      flush || boundary >= 1 ? project.text : 'old', flush || boundary >= 3 ? draft.text : 'old',
    ]);
    await Promise.all([storage.flushed(), reopened.flushed()]);
  }
});

it('generic persistence callers retain mutable JSON semantics; only immutable owners opt into caching', () => {
  const { areas, grains, elements } = screenPerformanceMount(), values = new Map<string, string>();
  const storage = legacyStore(values);
  const project = { uuid: 'invented', package: { name: 'invented', path: '' }, areas,
    grainatlas_ui: { grains, spots: elements.spots, labels: [] } } as unknown as Project;
  const draft = { uuid: 'invented', name: 'invented', server: null, mount: null, base_revision: null,
    base: elements, pending: elements, updated_at: 'invented', changes: null } satisfies Draft;
  for (let i = 0; i < 2; i++) {
    grains['area-0'][0].number += 1;
    elements.spots[0].name += ' edit';
    expect(persistProject(project, null, 'invented', storage)).toBe(true);
    expect(values.get('grainatlas.project.invented')).toBe(JSON.stringify(project));
    expect(writeDraft(draft, storage)).toBe(true);
    expect(values.get(DRAFT_PREFIX + draft.uuid)).toBe(JSON.stringify(draft));
  }
  let reads = 0;
  for (const g of [...Object.values(grains).flat(), ...elements.grains]) {
    const p = g.polygon_um; Object.defineProperty(g, 'polygon_um', { enumerable: true, get() { reads++; return p; } });
  }
  expect(persistProject(project, null, 'invented', storage, true)).toBe(true);
  expect(writeDraft(draft, storage, true)).toBe(true);
  reads = 0;
  expect(persistProject(project, null, 'invented', storage, true)).toBe(true);
  expect(writeDraft(draft, storage, true)).toBe(true);
  expect(reads).toBe(0);
});
