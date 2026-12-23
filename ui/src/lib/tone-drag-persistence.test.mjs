import assert from 'node:assert/strict';
import test from 'node:test';
import '../../../scripts/perf/store-loader.mjs';
import { toneWork } from './tone-work.ts';
import { flushWrites } from './deferred-writes.ts';
import { appStorage } from './app-storage.ts';
import { neutralTone } from './bundle-tone.ts';
const {current,tabs}=await import('./store.svelte.ts');
const app=current();
const plain=value=>JSON.parse(JSON.stringify(value));
function setup(t) {
  toneWork.end();flushWrites();
  app.viewMode=true;
  const p={uuid:'synthetic-drag',name:'Synthetic drag',package:{name:'Synthetic'},settings:{},upbdb:{mount_id:null},
    areas:['a','b'].map(id=>({id,params:{tone:neutralTone(),segment:{},stitch:{},photometric:{},blend:{}},mosaic:{sha256:id,w:16,h:16,um_per_px:1}})),
    grainatlas_ui:{grains:{a:[],b:[]},spots:[],labels:[],tone:{a:neutralTone(),b:neutralTone()}}};
  app.project=structuredClone(p);app.adopt(structuredClone(p));app.areaId='a';app.screen='canvas';app.clearHistory();
  app.viewMode=false;
  const saved=[];
  const edited=t.mock.method(app.sync,'imagesEdited',()=>{}), tracked=t.mock.method(app.sync,'track',()=>{});
  t.mock.method(appStorage,'track',()=>{saved.push(plain(app.fullProject(false)));return Promise.resolve(true);});
  t.after(()=>{toneWork.end();flushWrites();app.viewMode=true;});
  return {saved,edited,tracked};
}
function drag() {
  toneWork.begin(()=>app.rememberTone('a'));
  app.checkpoint();
  for(let i=1;i<=60;i++){app.tone.a.exposure=i/100;app.persist();app.watchTone('a');}
}
for(const boundary of ['pointer up','change','area switch','screen switch','save','window close','tab switch'])test(`real store retains the last tone and commits once at ${boundary}`,t=>{
  const {saved,edited,tracked}=setup(t);
  drag();assert.equal(edited.mock.callCount(),0);assert.equal(saved.length,0);
  if(boundary==='area switch')app.areaId='b';
  else if(boundary==='screen switch')app.screen='area';
  else if(boundary==='save')app.fullProject();
  else if(boundary==='tab switch')tabs.select(app.id);
  else {toneWork.end();flushWrites();}
  assert.equal(edited.mock.callCount(),1,'one image-sync notification for the whole drag');
  assert.equal(tracked.mock.callCount(),1);assert.equal(saved.length,1);
  assert.equal(saved[0].grainatlas_ui.tone.a.exposure,.6);
  assert.equal(saved[0].grainatlas_ui.tone_defaults.default.exposure,.6,'interrupted drags also retain carry-over intent');
  toneWork.end();flushWrites();assert.equal(saved.length,1,'an extra end cannot duplicate a write');
  app.undo();assert.equal(app.tone.a.exposure,0);assert.equal(app.canUndo,false,'one undo step per drag');
  app.redo();assert.equal(app.tone.a.exposure,.6);
});
test('an older automatic writer cannot end or serialize a new active drag',t=>{
  const {saved,edited}=setup(t);
  app.persist(); // This callback was queued before the new gesture started.
  edited.mock.resetCalls();drag();
  flushWrites(); // Simulate its after-paint execution, not a user save.
  assert.equal(toneWork.held,true);assert.equal(saved.length,0);assert.equal(edited.mock.callCount(),0);
  toneWork.end();flushWrites();
  assert.equal(saved.length,1);assert.equal(edited.mock.callCount(),1);
  assert.equal(saved[0].grainatlas_ui.tone.a.exposure,.6);
});
test('pointer release returns before the real store writes, and close still retains the final tone immediately', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { saved, edited, tracked } = setup(t);
  drag(); toneWork.release();
  assert.equal(toneWork.held, false);
  assert.equal(saved.length, 0); assert.equal(edited.mock.callCount(), 0); assert.equal(tracked.mock.callCount(), 0);
  app.flushPersistence(); // The same synchronous boundary used before close/save.
  assert.equal(saved.length, 1); assert.equal(edited.mock.callCount(), 1); assert.equal(tracked.mock.callCount(), 1);
  assert.equal(saved[0].grainatlas_ui.tone.a.exposure, .6);
  t.mock.timers.tick(1000); flushWrites();
  assert.equal(saved.length, 1, 'the cancelled background callback cannot duplicate the close write');
});
test('observer and persistence still converge to the final value after keyboard/idle edits',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {saved,edited}=setup(t);
  app.watchTone('a');toneWork.touch();app.checkpoint();
  for(let i=1;i<=60;i++){app.tone.a.contrast=i;app.watchTone('a');}
  t.mock.timers.tick(119);assert.equal(edited.mock.callCount(),0);
  t.mock.timers.tick(1);flushWrites();assert.equal(edited.mock.callCount(),1);
  assert.equal(saved.at(-1).grainatlas_ui.tone.a.contrast,60);
});
