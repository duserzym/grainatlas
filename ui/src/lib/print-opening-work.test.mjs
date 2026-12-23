import test from 'node:test';
import assert from 'node:assert/strict';
import {openingPages} from './print-opening-pages.ts';
import {ImmutableGrainJson} from './core/transport.ts';
import {printSpeedMount,PRINT_SPEED_SHAPE} from './print-speed-mount.ts';
import {neutralTone} from './bundle-tone.ts';

test('opening and page navigation materialise at most three handles even for thousands of pages',()=>{
  for(const count of [1,33,10000])for(const current of [0,Math.floor(count/2),count-1]) {
    const visited=openingPages(count,current);
    assert.equal(visited[0],current);assert.ok(visited.length<=3);
    assert.ok(visited.every(i=>i>=0 && i<count && Math.abs(i-current)<=1));
    assert.equal(new Set(visited).size,visited.length);
  }
});
test('invented print speed mount has the supplied counts, dimensions, scales and detail range',()=>{
  const project=printSpeedMount({tone:neutralTone()}),ui=project.grainatlas_ui;
  const grains=Object.values(ui.grains).flat();
  assert.equal(grains.length,2183);assert.equal(grains.filter(g=>g.artifact).length,357);
  assert.equal(ui.spots.length,341);assert.equal(new Set(ui.spots.map(s=>s.grain_id)).size,266);
  assert.ok(ui.spots.every(s=>s.name.length>=9 && s.name.length<=11));
  assert.deepEqual(project.areas.map(a=>ui.grains[a.id].length),PRINT_SPEED_SHAPE.counts);
  assert.deepEqual(project.areas.map(a=>[a.mosaic.w,a.mosaic.h]),PRINT_SPEED_SHAPE.sizes);
  assert.equal(Math.max(...grains.map(g=>g.polygon_um.length)),531);
  assert.equal(Math.min(...grains.map(g=>g.polygon_um.length)),4);
  assert.ok(grains.every(g=>g.polygon_um.length>=4 && g.polygon_um.every(p=>p.every(Number.isFinite))));
});
test('immutable desktop grain JSON visits no unchanged area and keeps exact extension and map order bytes',()=>{
  const json=new ImmutableGrainJson(),rows={b:[{polygon_um:[[.123456789123,2]],extension:{text:'é𐐀',nan:NaN,absent:undefined}}],a:[],missing:undefined,nil:null};
  assert.equal(json.map(rows),JSON.stringify(rows));assert.equal(json.work.areas,2);
  const repeated={...rows};assert.equal(json.map(repeated),JSON.stringify(rows));assert.equal(json.work.areas,2);
  const edited={...rows,b:[{...rows.b[0],number:99}]};assert.equal(json.map(edited),JSON.stringify(edited));assert.equal(json.work.areas,3);
  assert.equal(json.map({a:rows.a,b:rows.b}),JSON.stringify({a:rows.a,b:rows.b}));assert.equal(json.work.areas,3);
});
