import assert from 'node:assert/strict';
import test from 'node:test';
import { compileModule } from 'svelte/compiler';
import ts from 'typescript';
import { registerHooks } from 'node:module';
import { publishedAssemblyHost } from './published-assembly-host.ts';

// Exercise the actual rune-backed store and sync class without a worker or DOM.
// Relative extension resolution mirrors Vite; only the pixel core is replaced.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context); }
    catch (error) {
      if (specifier.startsWith('.') && (!/\.[a-z]+$/.test(specifier) || specifier.endsWith('.svelte'))) return next(specifier + '.ts', context);
      throw error;
    }
  },
  load(url, context, next) {
    if (url.endsWith('/core/core.ts')) return { format: 'module', shortCircuit: true, source: 'export const newCore = () => Promise.resolve({}); export const isDesktop = () => false; export const isHosted = () => false;' };
    const result = next(url, context);
    if (url.endsWith('.svelte.ts') || url.endsWith('/remote.ts')) {
      const source = ts.transpileModule(String(result.source), { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).outputText;
      return { format: 'module', shortCircuit: true, source: url.endsWith('.svelte.ts') ? compileModule(source, { filename: new URL(url).pathname, generate: 'client' }).js.code : source };
    }
    return result;
  },
});
const { current, tabs } = await import('./store.svelte.ts');
const { storeImageEdits, emptyImageEdits } = await import('./image-edits.ts');
const { keepPrintEdits } = await import('./strip-edit.ts');
const { persistProject, newerStoredCopy, answerStoredCopy } = await import('./stored-copy.ts');
const { neutralTone, curveTone } = await import('./bundle-tone.ts');
const { loadPublishedPixels } = await import('./published-pixels.ts');
const { appStorage } = await import('./app-storage.ts');
const { flushWrites } = await import('./deferred-writes.ts');
const { ensureDraft, writeDraft, listDrafts, storedDraftProject } = await import('./drafts.ts');
const { readImageEdits } = await import('./image-edits.ts');
test.after(() => hooks.deregister());
const source={schema_version:1,uuid:'synthetic',name:'Synthetic',package:{name:'Synthetic',path:''},upbdb:{mount_id:null},settings:{},areas:[{id:'a',name:'A',sample:'A',params:{tone:neutralTone(),segment:{},stitch:{},photometric:{},blend:{}}}],grainatlas_ui:{grains:{a:[{id:'g1',number:1,centroid_um:[17.123456789,42],polygon_um:[[1,1],[2,1],[2,2]],bbox_um:[1,1,2,2],area_um2:1}]},spots:[{id:'s1',grain_id:'g1',name:'A_1',area_id:'a',x_um:17.123456789,y_um:42,diameter_um:15}],labels:[],tone:{}}};
test('real project history and saved-copy recovery preserve geometry through image edit, undo, redo and reset',()=>{
  const app=current();app.loadingProject=true;app.project=structuredClone(source);app.adopt(structuredClone(source));app.viewMode=false;app.clearHistory();
  const before=JSON.stringify({grains:app.grains,spots:app.spots,labels:app.labels});
  const e={...emptyImageEdits(),rotate_deg:90,crop:{kind:'rect',points_um:[[0,0],[10,10]]},levels:{black:18,white:236},masks:[{points_um:[[2,2],[4,4]],radius_um:1}]};
  storeImageEdits(app,'a',e);assert.deepEqual(app.project.image_edits.areas.a,e);
  app.undo();assert.equal(app.project.image_edits,undefined);app.redo();assert.deepEqual(app.project.image_edits.areas.a,e);
  storeImageEdits(app,'a',emptyImageEdits());assert.equal(app.project.image_edits,undefined);app.undo();assert.deepEqual(app.project.image_edits.areas.a,e);
  assert.equal(JSON.stringify({grains:app.grains,spots:app.spots,labels:app.labels}),before);
  const saved=app.fullProject();assert.deepEqual(keepPrintEdits({...source},saved).image_edits,saved.image_edits);
  const writes=new Map(),storage={getItem:k=>writes.get(k)??null,setItem:(k,v)=>writes.set(k,v)};
  assert.equal(persistProject(saved,'Synthetic.gaproj','2026-01-02T00:00:00Z',storage),true);
  const copy=newerStoredCopy(source,'Synthetic.gaproj',Date.parse('2026-01-01T00:00:00Z'),storage);assert.ok(copy);copy.ready=true;
  app.project=structuredClone(source);app.storedCopy=copy;answerStoredCopy(app,true,storage);
  assert.deepEqual(app.project.image_edits,saved.image_edits);assert.equal(JSON.stringify({grains:app.grains,spots:app.spots,labels:app.labels}),before);
  app.loadingProject=false;
});

test('loading a stored local draft restores the complete image recipe and original geometry',()=>{
  const saved=structuredClone(source);
  saved.image_edits={version:1,areas:{a:{
    ...emptyImageEdits(),rotate_deg:121.123456789,flip_h:true,flip_v:true,
    crop:{kind:'polygon',points_um:[[0,0],[100.123456789,0],[100,100],[0,100]]},
    levels:{black:18,white:236},masks:[{points_um:[[2,2],[4,4]],radius_um:1.123456789}],
  }}};
  // Only serialized storage survives a new document. Use the same draft lookup as Edit.
  let writes=new Map();
  const storage={get length(){return writes.size;},key:i=>[...writes.keys()][i]??null,
    getItem:k=>writes.get(k)??null,setItem:(k,v)=>writes.set(k,v),removeItem:k=>writes.delete(k)};
  assert.equal(persistProject(saved,null,'2026-01-02T00:00:00Z',storage),true);
  assert.equal(writeDraft(ensureDraft(saved,'https://example.invalid',storage),storage),true);
  writes=new Map(JSON.parse(JSON.stringify([...writes])));
  const drafts=listDrafts('https://example.invalid',storage);assert.equal(drafts.length,1);
  const restored=storedDraftProject(drafts[0],storage);assert.ok(restored);
  assert.deepEqual(readImageEdits(restored.image_edits),saved.image_edits);
  const app=current();app.loadingProject=true;
  try {
    app.project=restored;app.adopt(restored);
    const reopened=app.fullProject();
    assert.deepEqual(reopened.image_edits,saved.image_edits);
    assert.equal(JSON.stringify(reopened.grainatlas_ui.grains),JSON.stringify(saved.grainatlas_ui.grains));
    assert.equal(JSON.stringify(reopened.grainatlas_ui.spots),JSON.stringify(saved.grainatlas_ui.spots));
  } finally {app.loadingProject=false;}
});

test('Canvas tone transactions survive undo, redo, project save and recovery without geometry edits',()=>{
  const app=current();app.loadingProject=true;app.project=structuredClone(source);app.adopt(structuredClone(source));app.viewMode=false;app.tone={a:neutralTone()};app.clearHistory();
  const geometry=JSON.stringify({spots:app.spots,grains:app.grains});
  app.checkpoint();for(let i=0;i<100;i++)app.tone.a.exposure=i/100;
  app.tone.a.invert=true;
  const saved=app.fullProject();assert.equal(saved.areas[0].params.tone.exposure,.99);assert.equal(saved.grainatlas_ui.tone.a.invert,true);
  app.undo();assert.equal(app.tone.a.exposure,0);assert.equal(app.canUndo,false);app.redo();assert.equal(app.tone.a.exposure,.99);
  app.adopt(JSON.parse(JSON.stringify(saved)));assert.equal(app.tone.a.exposure,.99);assert.equal(app.tone.a.invert,true);
  assert.equal(JSON.stringify({spots:app.spots,grains:app.grains}),geometry);
  const writes=new Map(),storage={getItem:k=>writes.get(k)??null,setItem:(k,v)=>writes.set(k,v)};
  assert.equal(persistProject(saved,null,'2026-01-02T00:00:00Z',storage),true);assert.ok([...writes.values()].some(value=>value.includes('"exposure":0.99')));
});

test('a newer file copy with only tone edits is offered and restores every display field', () => {
  const app = current();
  app.loadingProject = true; app.project = structuredClone(source); app.adopt(app.project);
  const tone = { ...neutralTone(), black: .12, white: .89, gamma: 1.4,
    exposure: .8, contrast: 23, highlights: -34, shadows: 45, whites: -16, blacks: 27, invert: true };
  app.tone = { a: tone };
  const saved = app.fullProject();
  const writes = new Map(), storage = { getItem: k => writes.get(k) ?? null, setItem: (k, v) => writes.set(k, v) };
  assert.equal(persistProject(saved, 'Synthetic.gaproj', '2026-01-02T00:00:00Z', storage), true);
  app.project = structuredClone(source); app.adopt(app.project);
  const copy = newerStoredCopy(source, 'Synthetic.gaproj', Date.parse('2026-01-01T00:00:00Z'), storage);
  assert.ok(copy, 'tone-only edits must not be silently excluded from recovery');
  copy.ready = true; app.storedCopy = copy;
  answerStoredCopy(app, true, storage);
  assert.deepEqual(app.tone.a, tone);
  assert.deepEqual(app.fullProject().areas[0].params.tone, tone);
  assert.deepEqual(app.spots, source.grainatlas_ui.spots);
  assert.deepEqual(app.grains, source.grainatlas_ui.grains);
  app.loadingProject = false;
});

test('legacy tone defaults alone do not offer a saved-copy recovery', () => {
  const old = structuredClone(source), saved = structuredClone(source);
  saved.grainatlas_ui.tone.a = neutralTone();
  for (const field of ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'invert']) delete old.areas[0].params.tone[field];
  const writes = new Map(), storage = { getItem: k => writes.get(k) ?? null, setItem: (k, v) => writes.set(k, v) };
  persistProject(saved, 'Synthetic.gaproj', '2026-01-02T00:00:00Z', storage);
  assert.equal(newerStoredCopy(old, 'Synthetic.gaproj', Date.parse('2026-01-01T00:00:00Z'), storage), null);
});

test('published tone save, Edit adoption and pixel loading restore every display field by source hash', async t => {
  const { editCopy } = await import('./remote.ts');
  const app = tabs.add();
  const writes = new Map();
  t.mock.method(appStorage, 'getItem', k => writes.get(k) ?? null);
  t.mock.method(appStorage, 'setItem', (k, v) => writes.set(k, v));
  t.mock.method(appStorage, 'keys', () => [...writes.keys()]);
  t.mock.method(appStorage, 'track', (_owner, _kind, write) => write());
  for (const method of ['opened', 'editBase', 'check', 'imagesEdited', 'track']) t.mock.method(app.sync, method, async () => {});
  t.mock.method(app, 'run', async (_label, work) => work());
  const oldCanvas = globalThis.OffscreenCanvas, oldBitmap = globalThis.createImageBitmap, oldWorker = globalThis.Worker;
  // Keep the real assembly protocol while the pixel core and codec remain the
  // existing synthetic fixtures. No browser worker exists in this Node test.
  globalThis.Worker = class {
    constructor() { this.handle = publishedAssemblyHost(data => this.onmessage?.({ data })); }
    postMessage(data) { this.handle(data); }
    terminate() {}
  };
  globalThis.OffscreenCanvas = class {
    getContext() { return { clearRect() {}, drawImage() {}, getImageData: () => ({ data: new Uint8Array([42, 42, 42, 255]) }) }; }
  };
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array([42])));
  t.after(() => { flushWrites(); tabs.remove(app.id); globalThis.OffscreenCanvas = oldCanvas; globalThis.createImageBitmap = oldBitmap; globalThis.Worker = oldWorker; });
  const mosaic = { w: 1, h: 1, sha256: 'published', um_per_px: 1 };
  const retone = [];
  app.core = Promise.resolve({ blank: async () => {}, loadProject: async () => {}, setGrains: async () => {},
    loadBundleArea: async () => mosaic, setPackageDigest: async () => {},
    retone: async (_id, tone) => { retone.push(structuredClone(tone)); return { ...mosaic, sha256: 'adjusted' }; } });
  app.project = structuredClone(source); app.project.areas[0].mosaic = mosaic; app.adopt(app.project);
  const raw = { ...neutralTone(), gamma: 1.7 };
  const display = { ...neutralTone(), low_pct: 12, black: .12, white: .89, gamma: 1.4,
    exposure: .8, contrast: 23, highlights: -34, shadows: 45, whites: -16, blacks: 27, invert: true };
  app.bundle = { a: { rawCurve: raw, rawDisplay: raw, sha256: 'published' } };
  app.params.a.tone = curveTone(display); app.tone = { a: display }; app.rememberTone('a');
  const saved = JSON.parse(JSON.stringify(app.fullProject()));
  assert.deepEqual(saved.grainatlas_ui.bundle_tone.a.display, display);
  assert.deepEqual(saved.areas[0].params.tone, raw, 'raw tone already baked into server tiles stays intact');
  for (const mode of ['saved project', 'local recovery', 'different source', 'old project']) {
    writes.clear(); retone.length = 0;
    const reopened = structuredClone(saved);
    if (mode === 'different source') reopened.grainatlas_ui.bundle_tone.a.on_sha256 = 'other';
    if (mode === 'old project') {
      delete reopened.grainatlas_ui.bundle_tone;
      for (const field of ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'invert']) {
        delete reopened.areas[0].params.tone[field]; delete reopened.grainatlas_ui.tone.a[field];
      }
    }
    let published = reopened;
    if (mode === 'local recovery') {
      published = structuredClone(reopened); delete published.grainatlas_ui.bundle_tone;
      persistProject(reopened, null, '2026-01-02T00:00:00Z');
      const draft = ensureDraft(reopened, 'https://example.invalid');
      writeDraft({ ...draft, pending: null, pixels_changed: true });
    }
    app.bundle = null; app.project = published; app.adopt(published); app.tone = {};
    app.remote = { server: 'https://example.invalid', projectId: saved.uuid, readOnly: true, atlas: {
      name: 'Synthetic', tile_size: 1, areas: [{ id: 'a', path: 'a', w: 1, h: 1 }], files: [],
      package: { content_sha256: 'synthetic', content_files: 1 } } };
    await editCopy(app);
    assert.deepEqual(app.tone, {}, 'server tile display is neutral until its decoded hash is checked');
    assert.equal(await loadPublishedPixels(app), true);
    const expected = mode === 'different source' || mode === 'old project' ? neutralTone() : display;
    assert.deepEqual(app.tone.a, expected, mode);
    assert.deepEqual(app.params.a.tone, curveTone(expected), mode);
    assert.equal(retone.length, expected === display ? 1 : 0, mode);
    const again = app.fullProject();
    assert.deepEqual(again.grainatlas_ui.bundle_tone?.a?.display ?? neutralTone(), expected, mode);
    flushWrites();
  }
});
