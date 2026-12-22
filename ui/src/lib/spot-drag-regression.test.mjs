import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from '../../node_modules/typescript/lib/typescript.js';
import { latestFrame, SnapIndex, BoundsGrid } from './canvas-pointer.ts';
import { SelectionMove } from './selection-move.ts';
import { toMosaic, toScreen } from './canvas/view.ts';
import { imageTransform } from './image-edits.ts';
import { grainAt, snap, snapTargets } from './spots.ts';
import { denseSpots } from '../../e2e/support/dense-spots.ts';

// Execute the actual Canvas drag/release/cancel functions, with a deterministic
// scheduler and store. Browser tests separately exercise their DOM/input wiring.
const source = readFileSync(new URL('../screens/Canvas.svelte', import.meta.url), 'utf8');
function bind(env, start, end, name) {
  const body = source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
  return new Function('env', `with(env){${ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText};return ${name};}`)(env);
}
function harness({ ids, last = false } = {}) {
  const fixture = denseSpots({}, [0,0,4000,3000]);
  const spots = fixture.spots, labels = [{ id:'label',area_id:'a',x_um:700,y_um:800,text:'Keep' }];
  const s = spots[last ? spots.length-1 : 0];
  const history = [], redo = [], writes = [];
  const app = { spots, labels, grains:{a:fixture.grains}, tool:'select', busy:false, settings:{snap:true}, historyRevision:0,
    checkpoint() { history.push({ spots:this.spots,labels:this.labels }); this.historyRevision++; },
    persist() { writes.push(this.spots); },
    undo() { const old=history.pop(); if(old) { redo.push({spots:this.spots,labels:this.labels}); Object.assign(this,old); this.historyRevision++; } },
    redo() { const next=redo.pop(); if(next) { history.push({spots:this.spots,labels:this.labels}); Object.assign(this,next);this.historyRevision++; } },
  };
  const pending = new Map(); let frameId=0;
  const grid = new BoundsGrid(fixture.grains,g=>g.bbox_um);
  const env = { app, areaId:'a', umPerPx:2.5,k:1, ro:false,isViewer:false,
    gesture:new SelectionMove(ids??[s.id],s.x_um,s.y_um,spots,labels,0),moveOffset:[0,0],pressScreen:[100,100],
    previousSpot:spots.at(-1),snapIndex:new SnapIndex(fixture.grains,20),snapHint:null,
    pendingMoveSnap:null,livePrevious:null,dragCrossedSlop:false,vertexDrag:null,imageDrag:null,imageDraft:null,
    rectangle:null,addBox:null,splitStroke:null,lasso:null,stroke:null,drawing:null,collapseSpot:null,
    grainAt,indexedGrainAt:(x,y)=>grainAt(grid.query([x,y,x,y]),x,y),
    timed:(_name,run)=>run(),hoverFrame:{clear(){}},pickSpot:()=>{env.picked++;},picked:0,CLICK_SLOP:4,
  };
  env.snapped=(x,y,ev)=>{
    env.snapHint=app.settings.snap&&!ev.altKey?env.snapIndex.nearest(x,y,12*env.k,env.previousSpot):null;
    return env.snapHint?[env.snapHint.x,env.snapHint.y]:[x,y];
  };
  env.drag=bind(env,'  function drag(p: CanvasPoint)', '  function dragNow(', 'drag');
  env.dragNow=bind(env,'  function dragNow(p: CanvasPoint)', '  async function release(', 'dragNow');
  env.release=bind(env,'  async function release(p: CanvasPoint)', '  function cancelGesture(', 'release');
  env.cancelGesture=bind(env,'  function cancelGesture()', '  async function doSplit(', 'cancelGesture');
  env.dragFrame=latestFrame(env.dragNow,fn=>{pending.set(++frameId,fn);return frameId;},id=>pending.delete(id));
  const p=(dx,dy,altKey=true)=>({x:(s.x_um+dx)/2.5,y:(s.y_um+dy)/2.5,sx:100+dx,sy:100+dy,ev:{altKey}});
  return {env,app,s,p,history,writes,spots,labels,pending};
}

test('120 raw moves only schedule one preview; release uses its own final coordinates and one undo step',async()=>{
  const h=harness(),{env,app,s,p}=h;
  for(let i=1;i<=120;i++)env.drag(p(i/2,i/4));
  assert.equal(h.pending.size,1);assert.equal(app.spots,h.spots);assert.equal(app.labels,h.labels);
  assert.equal(h.history.length,0);assert.equal(h.writes.length,0);
  await env.release(p(91.25,43.75));
  assert.equal(h.pending.size,0);assert.equal(app.spots[0].x_um,s.x_um+91.25);assert.equal(app.spots[0].y_um,s.y_um+43.75);
  assert.equal(app.spots[0].acquisition_id,s.acquisition_id);assert.equal(h.history.length,1);assert.equal(h.writes.length,1);
  const after=app.spots;app.undo();assert.equal(app.spots,h.spots);app.redo();assert.equal(app.spots,after);
});

test('frame ingestion only changes preview; outside drop retains final coordinates and clears link',async()=>{
  const h=harness(),{env,app,p}=h;
  env.drag(p(100,50));env.dragFrame.flush();assert.deepEqual(env.moveOffset,[100,50]);
  assert.equal(app.spots,h.spots);assert.equal(h.history.length,0);
  await env.release(p(-10000,10000));assert.equal(app.spots[0].grain_id,null);
  assert.equal(app.spots[0].x_um,h.s.x_um-10000);assert.equal(app.spots[0].y_um,h.s.y_um+10000);
});

for(const painted of [false,true]) test(`cancel ${painted?'after':'before'} frame has no writes or history; click below slop stays a click`,async()=>{
  const h=harness(),{env,app,p}=h;
  env.drag(p(100,30));if(painted)env.dragFrame.flush();env.cancelGesture();
  await env.release(p(120,50));assert.equal(app.spots,h.spots);assert.equal(h.history.length,0);assert.equal(h.writes.length,0);
  const click=harness();click.env.collapseSpot=click.s.id;await click.env.release(click.p(1,1));
  assert.equal(click.env.picked,1);assert.equal(click.history.length,0);assert.equal(click.app.spots,click.spots);
});

test('ordered previous-spot self snapping and Alt across coalesced frames preserve the original target path',async()=>{
  const h=harness({last:true}),{env,app,s,p}=h;
  let previous=s,expected;
  for(let i=1;i<=121;i++){
    const dx=i*.7,dy=Math.sin(i)*5,alt=i%11===0;
    const target=!alt?snap(s.x_um+dx,s.y_um+dy,snapTargets(app.grains.a,previous,20),12):null;
    expected=[s.x_um+((target?.x??s.x_um+dx)-s.x_um),s.y_um+((target?.y??s.y_um+dy)-s.y_um)];
    previous={...previous,x_um:expected[0],y_um:expected[1]};
    if(i===121)await env.release(p(dx,dy,alt));else {env.drag(p(dx,dy,alt));if(i%4===0)env.dragFrame.flush();}
  }
  assert.deepEqual([app.spots.at(-1).x_um,app.spots.at(-1).y_um],expected);
});

test('multi-selection bypasses snapping, label moves retain spot identity, source changes invalidate drop',async()=>{
  const h=harness(),ids=h.spots.slice(0,3).map(s=>s.id);
  h.env.gesture=new SelectionMove(ids,h.s.x_um,h.s.y_um,h.spots,h.labels,0);
  await h.env.release(h.p(10.125,20.25,false));
  for(let i=0;i<3;i++){assert.equal(h.app.spots[i].x_um,h.spots[i].x_um+10.125);assert.equal(h.app.spots[i].y_um,h.spots[i].y_um+20.25);}
  const l=harness();l.env.gesture=new SelectionMove(['label'],l.s.x_um,l.s.y_um,l.spots,l.labels,0);
  await l.env.release(l.p(11,22));assert.equal(l.app.spots,l.spots);assert.equal(l.app.labels[0].x_um,l.labels[0].x_um+11);
  for(const change of ['spots','history','permission','busy']){
    const x=harness();x.env.drag(x.p(50,30));
    if(change==='spots')x.app.spots=[...x.spots];else if(change==='history')x.app.historyRevision++;
    else if(change==='permission')x.env.ro=true;else x.app.busy=true;
    await x.env.release(x.p(80,30));assert.equal(x.history.length,0);assert.equal(x.writes.length,0);assert.equal(x.app.spots[0],x.spots[0]);
  }
});

for (const square of [false,true]) for (const flip of [false,true]) test(`calibrated ${square?'square':'wide'} viewport, rotated and flip=${flip} keeps off-centre grab offset`,async()=>{
  const h=harness(),{env,app,s}=h, calibration=2.5;
  const view={cx:800,cy:600,w:800,h:square?800:600,zoom:.7,rot:Math.PI/3,
    image:imageTransform({rotate_deg:90,flip_h:flip,flip_v:!flip,masks:[]},[1600,1200],calibration)};
  const start=[s.x_um+3,s.y_um-2],screen=toScreen(view,start[0]/calibration,start[1]/calibration);
  env.gesture=new SelectionMove([s.id],...start,h.spots,h.labels,0);env.pressScreen=screen;
  const p=(dx,dy)=>{const sx=screen[0]+dx,sy=screen[1]+dy,[x,y]=toMosaic(view,sx,sy);return {x,y,sx,sy,ev:{altKey:true}};};
  env.drag(p(11,7));env.dragFrame.flush();assert.equal(app.spots,h.spots);
  const final=p(57,-31);await env.release(final);
  assert.ok(Math.abs(app.spots[0].x_um-(s.x_um+final.x*calibration-start[0]))<1e-9);
  assert.ok(Math.abs(app.spots[0].y_um-(s.y_um+final.y*calibration-start[1]))<1e-9);
});

test('single spot snaps to grain targets, Alt bypasses and release modifier is authoritative',async()=>{
  const h=harness(),{env,app,s,p}=h;
  // Neighbour centre is 100 µm away; releasing near it uses the indexed snap.
  await env.release(p(102,1,false));assert.equal(app.spots[0].x_um,s.x_um+100);assert.equal(app.spots[0].y_um,s.y_um);
  const free=harness();free.env.drag(free.p(102,1,false));free.env.dragFrame.flush();
  await free.env.release(free.p(102,1,true));assert.equal(free.app.spots[0].x_um,free.s.x_um+102);assert.equal(free.app.spots[0].y_um,free.s.y_um+1);
});

// Same 1050 outlined grains and 350 registered spots as viewer-performance:279.
// Time the actual placement functions; browser DOM flush/paint is deliberately
// measured only by the unchanged browser performance assertions.
test('large browser fixture: actual placement handlers retain geometry and registered records',async t=>{
  const {printBrowserFixture}=await import('../../../scripts/perf/print-browser-fixture.mjs');
  const {spotSample}=await import('./grain-owners.ts'),{formatName,newId}=await import('./spots.ts');
  const fixture=readFileSync(new URL('../../e2e/support/viewer-perf.ts',import.meta.url),'utf8');
  const body=fixture.slice(fixture.indexOf('  const width ='),fixture.indexOf('  const files ='));
  const makeFixture=new Function('project',ts.transpileModule(body+'\nreturn {grains,spots};',{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText);
  const {grains,spots}=makeFixture(printBrowserFixture().project),original=structuredClone({grains,spots});
  const app={spots,grains:{a:grains},tool:'spot',busy:false,diameter:80,selection:[],settings:{snap:true,user:''},nextN:351,checkpoint(){}};
  const index=new SnapIndex(grains,80),times=[];
  const env={app,current:()=>app,grains,owners:new Map(),sample:'synthetic',areaId:'a',ro:false,isViewer:false,editImage:false,imageTool:null,
    spotAfterGrain:null,umPerPx:1,k:10,snapHint:null,spotSample,formatName,newId,now:()=>'',patternFor:()=>'{sample}_{n}',
    grainAt,areaLabel:()=> 'A1',get nextRun(){return app.nextN;},get previousSpot(){return app.spots.at(-1);},snapIndex:index,
    timed:(_name,run)=>{const start=performance.now();try{return run();}finally{times.push(performance.now()-start);}},
    setSpotSelection(sel){app.selection=sel.ids;},};
  env.snapped=bind(env,'  function snapped(', '  // ---- pointer', 'snapped');
  env.makeSpot=bind(env,'  function makeSpot(', '  function addSpot(', 'makeSpot');
  env.addSpot=bind(env,'  function addSpot(', '  function updateSpot(', 'addSpot');
  // The following function also contains unrelated tool branches; it runs the
  // genuine spot branch, not a replica of its placement calculations.
  env.click=bind(env,'  async function click(', '  async function finishLasso(', 'click');
  for(const grain of grains.filter((_,i)=>i%3!==0).slice(0,12)) {
    await env.click({x:grain.centroid_um[0],y:grain.centroid_um[1],ev:{altKey:false}});
    const placed=app.spots.at(-1);
    assert.equal(placed.grain_id,grain.id);assert.equal(placed.grain_number,grain.number);
    assert.deepEqual([placed.x_um,placed.y_um],grain.centroid_um);assert.equal(placed.diameter_um,80);
  }
  assert.equal(app.spots.length,362);assert.deepEqual(grains,original.grains);assert.deepEqual(app.spots.slice(0,350),original.spots);
  times.sort((a,b)=>a-b);t.diagnostic(`12 placement CPU calls: p95 ${times.at(-1).toFixed(3)} ms; no DOM timing inferred`);
});
