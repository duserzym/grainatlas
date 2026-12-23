import test from 'node:test';
import assert from 'node:assert/strict';
import '../../../scripts/perf/store-loader.mjs';
import { screenPerformanceMount } from './screen-performance-fixture.ts';
const { current } = await import('./store.svelte.ts');
const settle = async () => { for (let i=0;i<8;i++) await Promise.resolve(); };

test('ownership sends the exact immutable mount without a redundant geometry snapshot', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const app=current(),{grains}=screenPerformanceMount();app.loadingProject=true;app.grains=grains;
  let visits=0,received;
  for(const g of Object.values(grains).flat()){const p=g.polygon_um;Object.defineProperty(g,'polygon_um',{enumerable:true,get(){visits++;return p;}});}
  app.core=Promise.resolve({ownership:async input=>{received=input;return {grains:[],groups:[]};}});
  const start=performance.now();app.refreshOwnership();t.mock.timers.tick(400);await settle();const elapsed=performance.now()-start;
  const snapshotVisits=visits;
  console.log(JSON.stringify({ownershipSnapshotMs:elapsed,ownershipPolygonVisits:snapshotVisits}));
  assert.equal(JSON.stringify(received),JSON.stringify(grains));
  assert.equal(snapshotVisits,0);assert.equal(received,grains);
  assert.ok(elapsed<250*(process.env.CI?4:1));app.sync.dispose();
});
