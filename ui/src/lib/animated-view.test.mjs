import assert from 'node:assert/strict';
import test from 'node:test';
import { animatedView, ZOOM_DURATION_MS } from './canvas/animated-view.ts';
import { panBy, toMosaic, toScreen, zoomAt } from './canvas/view.ts';
import { overlayCamera } from './canvas/overlay-camera.ts';

const initial = { cx: 10000, cy: 9000, w: 1440, h: 900, zoom: .08, rot: .7, image: [-1,.2,.1,1,300,-20] };
function harness(start = initial) {
  let current = start, time = 0, id = 0, reduced = false;
  const jobs = new Map(), published = [], activity = [];
  const navigation = animatedView(() => current, next => { current = next; published.push(next); }, {
    request: cb => { jobs.set(++id, cb); return id; }, cancel: key => jobs.delete(key), now: () => time,
    reducedMotion: () => reduced, onanimating: active => activity.push(active),
  });
  return { navigation, jobs, published, activity, get current() { return current; },
    replace: next => { current = next; }, reduce: value => { reduced = value; },
    tick(nextTime) { time = nextTime; const callbacks = [...jobs.values()]; jobs.clear(); callbacks.forEach(cb => cb(time)); },
    finish() { for (let i=0; i<9; i++) this.tick(time + 1000/60); },
  };
}

test('eight eased rAF factors multiply to the exact destination and preserve an off-centre focal point', () => {
  const h = harness(), focal = [470,310], point = toMosaic(initial, ...focal);
  h.navigation.zoomBy(1.5, ...focal);
  const factors = []; let previous = initial.zoom;
  for (let i=1; i<=8; i++) {
    h.tick(i*1000/60);
    factors.push(h.current.zoom/previous); previous=h.current.zoom;
    const screen = toScreen(h.current, ...point);
    assert.ok(Math.hypot(screen[0]-focal[0], screen[1]-focal[1]) < 1e-9);
  }
  assert.deepEqual(h.current, zoomAt(initial, ...focal, 1.5));
  assert.ok(Math.abs(factors.reduce((a,b)=>a*b,1)-1.5) < 1e-14);
  assert.equal(h.published.length, 8);
  assert.ok(factors.every(f => f>1 && f<1.12));
  assert.equal(h.navigation.animating, false); assert.equal(h.jobs.size, 0);
  assert.deepEqual(h.activity, [true,false]);
});

test('rapid repeat accumulates the target and retargets one running animation from the current camera', () => {
  const h = harness();
  h.navigation.zoomBy(1.5,720,450); h.tick(1000/60);
  const intermediate = h.current;
  assert.ok(intermediate.zoom>initial.zoom && intermediate.zoom<initial.zoom*1.5);
  for (let i=0; i<3; i++) h.navigation.zoomBy(1.5,720,450);
  assert.equal(h.jobs.size,1); assert.equal(h.current, intermediate);
  h.finish();
  assert.equal(h.current.zoom, initial.zoom*1.5**4);
  assert.deepEqual(h.activity,[true,false]);
});

test('mixed +/- repeat accumulates from the target and returns to the original centre and scale', () => {
  const h = harness();
  h.navigation.zoomBy(1.5,720,450); h.tick(33);
  h.navigation.zoomBy(1/1.5,720,450); h.finish();
  assert.deepEqual(h.current, zoomAt(zoomAt(initial,720,450,1.5),720,450,1/1.5));
  const empty = harness({...initial,zoom:.125}); empty.navigation.zoomBy(1.5,720,450); empty.navigation.zoomBy(1/1.5,720,450);
  assert.equal(empty.navigation.animating,false); assert.equal(empty.jobs.size,0); assert.equal(empty.published.length,0);
});

test('zoom limits clamp the accumulated target without queuing extra steps', () => {
  for (const [zoom, factor, expected] of [[63,1.5,64],[1/63,1/1.5,1/64]]) {
    const h = harness({...initial,zoom});
    for(let i=0;i<20;i++) h.navigation.zoomBy(factor,720,450);
    h.finish(); assert.equal(h.current.zoom,expected); assert.equal(h.jobs.size,0);
    h.navigation.zoomBy(factor,720,450);
    assert.equal(h.navigation.animating,false); assert.equal(h.jobs.size,0);
  }
});

test('cancellation retains the current camera and native frame input takes over without stale steps', () => {
  const h = harness();
  h.navigation.zoomBy(1.5,720,450); h.tick(33);
  const current=h.current;
  h.navigation.cancelZoom(); h.finish(); assert.equal(h.current,current);
  const pan=panBy(current,40,-20); h.navigation.frame.set(pan); h.tick(200);
  assert.equal(h.current,pan); assert.equal(h.published.length,2);
  h.navigation.zoomBy(1.5,720,450); h.finish();
  assert.deepEqual(h.current,zoomAt(pan,720,450,1.5));
});

test('Fit, resize, focus replacement and dispose invalidate pending animation and native frames', () => {
  for (const clear of [true,false]) {
    const h=harness(); h.navigation.zoomBy(1.5,720,450); h.tick(20);
    const replacement={...initial,w:1280,h:800,zoom:.2};
    if(clear) h.navigation.clear();
    h.replace(replacement); h.finish(); assert.equal(h.current,replacement);
    assert.equal(h.navigation.animating,false); assert.equal(h.jobs.size,0);
  }
  const h=harness(); h.navigation.zoomBy(1.5,720,450); h.navigation.dispose();
  h.navigation.zoomBy(1.5,720,450); h.finish(); assert.equal(h.current,initial); assert.equal(h.jobs.size,0);
  const pending=harness(); pending.navigation.frame.set(panBy(initial,10,20));
  pending.navigation.clear(); pending.finish(); assert.equal(pending.current,initial); assert.equal(pending.published.length,0);
});

test('reduced motion publishes instantly with no animation, including a preference change mid-flight', () => {
  const h=harness(); h.reduce(true); h.navigation.zoomBy(1.5,470,310);
  assert.deepEqual(h.current,zoomAt(initial,470,310,1.5));
  assert.equal(h.published.length,1); assert.equal(h.jobs.size,0); assert.deepEqual(h.activity,[]);
  h.reduce(false); h.navigation.zoomBy(1.5,470,310); h.tick(20);
  h.reduce(true); h.tick(40);
  assert.equal(h.current.zoom, initial.zoom*1.5*1.5); assert.equal(h.jobs.size,0);
  assert.deepEqual(h.activity,[true,false]);
});

test('animation keeps the native overlay frozen and refreshes exactly once after release/idle', () => {
  let current=initial, rendered=[], timer;
  const jobs=new Map(); let id=0;
  const camera=overlayCamera({read:()=>current,publish:next=>{current=next;},
    render:(view,moving)=>rendered.push({view,moving}), delay:callback=>{timer=callback;return 1;},cancel:()=>{timer=undefined;}});
  const navigation=animatedView(()=>current,next=>camera.move(next),{
    request:cb=>{jobs.set(++id,cb);return id;},cancel:key=>jobs.delete(key),now:()=>0,reducedMotion:()=>false,
    onanimating:active=>camera.hold(active),
  });
  navigation.zoomBy(1.5,720,450);
  for(let i=1;i<=8;i++) {
    const callbacks=[...jobs.values()];jobs.clear();callbacks.forEach(cb=>cb(i*1000/60));
    assert.equal(rendered.length,1);
  }
  assert.equal(rendered[0].view,initial); assert.equal(rendered[0].moving,true);
  assert.equal(typeof timer,'function'); timer();
  assert.equal(rendered.length,2); assert.equal(rendered[1].view,current); assert.equal(rendered[1].moving,false);
  assert.equal(current.zoom, initial.zoom*1.5); assert.equal(ZOOM_DURATION_MS,120);
});
