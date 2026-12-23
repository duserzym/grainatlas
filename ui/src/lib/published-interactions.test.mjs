import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

// Execute production handlers, with only their external dependencies substituted.
const canvas=readFileSync(new URL('../screens/Canvas.svelte',import.meta.url),'utf8');
const script=canvas.slice(canvas.indexOf('>')+1,canvas.indexOf('</script>'));
const ast=ts.createSourceFile('Canvas.ts',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
function fn(name){const node=ast.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text===name);assert.ok(node,name);return node.getText(ast);}
function compile(source,args=[]){return new Function(...args,ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.None}}).outputText);}
function model(requirePublishedAreas){
  const app={tool:'select',core:Promise.resolve({}),readOnly:false,project:{uuid:'invented',areas:[{id:'a'},{id:'b'}]},error:''},calls=[];
  const api=compile(`
    const current=()=>app,ro=false,addPixelsUnavailable=false,core={brushGrain:async(...args)=>{calls.push(args);return 'painted';}};
    let areaId='a',addMode='click',spotAfterGrain,vertexDrag,cursorScreen,snapHint,lastHover,imageTool;
    const clearOutlineProblem=()=>{},cancelAddPreview=()=>{},hoverFrame={clear(){}},dragFrame={clear(){}};
    const brushUm=17,$state={snapshot:structuredClone};
    const applyEdit=async(op,at,run)=>run({id:'original'},op);
    ${['canvasPixels','withCanvasPixels','activateTool','finishStroke','findGrains','findMissedGrains'].map(fn).join('\n')}
    const findGrainsInArea=async(...args)=>calls.push(args);
    return {activateTool,finishStroke,withCanvasPixels,findGrains,findMissedGrains,setArea:id=>areaId=id};
  `,['app','calls','requirePublishedAreas'])(app,calls,requirePublishedAreas);
  return {app,calls,...api};
}
for(const tool of ['grain-brush','grain-outline','grain-split'])test(`${tool} selects synchronously and demands the current area`,async()=>{
  let release;const demands=[],m=model((app,ids)=>{demands.push(ids);return new Promise(r=>release=r);});
  m.activateTool(tool);assert.equal(m.app.tool,tool);assert.deepEqual(demands,[['a']]);release();await Promise.resolve();
});
test('the first brush stroke waits for pixels and retains its exact path, size, target and operation',async()=>{
  let release;const m=model(()=>new Promise(r=>release=r));
  const stroke={pts:[[1,2],[3,4],[8,9]],op:'cut'},pending=m.finishStroke(stroke);
  assert.deepEqual(m.calls,[]);stroke.pts.push([30,40]);release();await pending;
  assert.deepEqual(m.calls,[['a',[[1,2],[3,4],[8,9]],17,{id:'original'},'cut']]);
});
test('a failed tool load is visible and choosing the same tool retries its own area',async()=>{
  let count=0;const m=model(async()=>{if(!count++)throw new Error('Invented offline area');});
  m.activateTool('grain-brush');await new Promise(r=>setImmediate(r));assert.match(m.app.error,/offline area/);
  m.activateTool('grain-brush');await new Promise(r=>setImmediate(r));assert.equal(count,2);assert.equal(m.app.tool,'grain-brush');
});
for(const action of ['save folder','save zip','publish'])test(`${action} waits for every area and refuses an area change before acting`,async()=>{
  let release;const demands=[],m=model((app,ids)=>{demands.push(ids);return new Promise(r=>release=r);});let ran=0;
  const pending=m.withCanvasPixels(()=>ran++,true);assert.equal(ran,0);assert.deepEqual(demands,[['a','b']]);
  m.setArea('b');release();await pending;assert.equal(ran,0);assert.match(m.app.error,/area changed/);
});
for(const action of ['findGrains','findMissedGrains'])test(`${action} waits only for the clicked area`,async()=>{
  let release;const demands=[],m=model((app,ids)=>{demands.push(ids);return new Promise(r=>release=r);});
  const pending=m[action]();assert.deepEqual(m.calls,[]);assert.deepEqual(demands,[['a']]);release();await pending;
  assert.equal(m.calls[0][1],'a');assert.equal(m.calls[0][2],action==='findMissedGrains'?true:undefined);
});

test('pixel idle work resumes after every input even with no grains or an already retained preview',async()=>{
  const component=readFileSync(new URL('../components/PrintAhead.svelte',import.meta.url),'utf8');
  const script=component.slice(component.indexOf('>')+1,component.indexOf('</script>'));
  const tree=ts.createSourceFile('PrintAhead.ts',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
  const effect=tree.statements.find(n=>ts.isExpressionStatement(n)&&n.expression.expression?.getText(tree)==='$effect'&&n.getText(tree).includes('loadRemainingPublished')).getText(tree);
  for(const grains of [{},{a:[{id:'invented'}]}]){
    const app={screen:'canvas',remote:{atlas:{}},readOnly:false,loadingProject:false,busy:false,grains,areaId:'a'},doc=new EventTarget(),win=new EventTarget(),timers=new Map(),signals=[];
    let seq=0,cleanup;
    compile(effect,['current','document','window','loadRemainingPublished','$effect','setTimeout','clearTimeout'])(()=>app,doc,win,async(_app,priority,signal)=>{assert.deepEqual(priority(),['a']);signals.push(signal);},fn=>cleanup=fn(),fn=>{timers.set(++seq,fn);return seq;},id=>timers.delete(id));
    const run=()=>{const [id,work]=timers.entries().next().value;timers.delete(id);work();};
    run();assert.equal(signals.length,1);
    for(const event of ['pointerdown','keydown','wheel']){doc.dispatchEvent(new Event(event));assert.equal(signals.at(-1).aborted,true);assert.equal(timers.size,1);run();assert.equal(signals.at(-1).aborted,false);}
    cleanup();assert.equal(signals.at(-1).aborted,true);assert.equal(timers.size,0);
  }
});

test('Refine captures selected grains before image loading and never refines a later selection',async()=>{
  let release;const refined=[],original=[{id:'one'},{id:'two'}],selected=new Set(['one']),installed=[];
  const refine=compile(`
    const core={refineGrain:async(id,g)=>{refined.push(g.id);return {polygon_um:[]};}},areaId='a',grains=original,selectedGrainIds=selected;
    const app={run:async(_label,work)=>work()},$state={snapshot:structuredClone},canvasPixels=()=>new Promise(r=>release(r)),setGrains=gs=>installed.push(gs);
    ${fn('refine')}return refine;
  `,['original','selected','refined','installed','release'])(original,selected,refined,installed,r=>release=r);
  const pending=refine();selected.clear();selected.add('two');assert.deepEqual(refined,[]);release();await pending;
  assert.deepEqual(refined,['one']);assert.deepEqual(installed[0].map(g=>g.id),['one','two']);
});

test('registration and export area demand includes every planned visible area, independent of idle readiness',()=>{
  const layout=readFileSync(new URL('../screens/Layout.svelte',import.meta.url),'utf8');
  const script=layout.slice(layout.indexOf('>')+1,layout.indexOf('</script>'));
  const tree=ts.createSourceFile('Layout.ts',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
  const source=tree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='outputAreaIds').getText(tree);
  const areas=compile(`${source}return outputAreaIds();`,['sheets','whole','wholeArea','params','app','stitchedIds']);
  const app={project:{areas:[{id:'a',mosaic:{}},{id:'b',mosaic:{}}]},stitched:{a:{}}};
  assert.deepEqual(areas({plan:{strips:[{area:'a'},{area:'b'},{area:'a'},{area:'hidden',hidden:true}]}},null,'a',{area_ids:[]},app,['a','b']),['a','b']);
  assert.deepEqual(areas(null,null,'a',{area_ids:[]},app,['a','b']),['a','b']);
  assert.deepEqual(areas(null,{},'b',{area_ids:[]},app,['a','b']),['b']);
});

test('a lasso captures its target, path and snap settings before awaiting the current area',async()=>{
  let release;const events=[];
  const run=compile(`
    const app={tool:'grain-outline',settings:{outline_margin_um:5,outline_smooth:true}},areaId='a',noPixels=false,k=2;
    let lasso={pts:[[1,2],[3,4],[5,6]],op:'add',free:false},lassoHover,snapEdges=true;
    const core={snapOutline:async(id,poly,tolerance)=>{events.push(['snap',id,poly,tolerance]);return poly;},outlineGrain:async(...args)=>events.push(['outline',...args])};
    const $state={snapshot:structuredClone},canvasPixels=()=>new Promise(r=>release(r)),outlineProblem=()=>assert.fail('valid outline');
    const applyEdit=async(op,at,work)=>{events.push(['target',at]);return work({id:'clicked'},op);};
    ${fn('finishLasso')}
    return {run:finishLasso,change:()=>{snapEdges=false;app.settings.outline_margin_um=99;}};
  `,['events','release'])(events,r=>release=r);
  const pending=run.run();assert.deepEqual(events,[['target',[1,2]]]);run.change();release();await pending;
  assert.deepEqual(events[1],['snap','a',[[1,2],[3,4],[5,6]],20]);
  assert.deepEqual(events[2],['outline','a',[[1,2],[3,4],[5,6]],{id:'clicked'},'add',{margin_um:5,smooth:true}]);
});

test('generic layout captures clicked options and area demand and refuses changed inputs after loading',async()=>{
  const layout=readFileSync(new URL('../screens/Layout.svelte',import.meta.url),'utf8'),source=layout.slice(layout.indexOf('  async function generate()'),layout.indexOf('  async function pdf()'));
  let release;const calls=[],demands=[],params={area_ids:['a'],title:'Clicked'};
  const app={busy:false,project:{uuid:'invented'},grains:{},spots:[],labels:[],core:Promise.resolve({loadProject:async()=>{},layout:async p=>{calls.push(p);return {pages:[]};}})};
  const run=compile(`
    const $state={snapshot:structuredClone},stitchedIds=['a','b'],destroyed=false,controls=()=>structuredClone(params),fingerprint=()=>JSON.stringify(params),printProjectJson=()=> '{}';
    let sheets,whole,result,pageIdx,madeWith,madeControls;
    const beginQuality=()=>{},replacePages=()=>{},publishedPrintTones=()=>({});
    app.run=async(_label,work)=>work();
    ${source.replace("import('../lib/actions')","Promise.resolve({liveIdle:async()=>{}})")}
    return generate;
  `,['params','app','requirePublishedAreas'])(params,app,async(_app,ids)=>{demands.push(ids);await new Promise(r=>release=r);});
  const pending=run();assert.deepEqual(demands,[['a']]);params.area_ids=['b'];params.title='Changed';release();await pending;
  assert.deepEqual(calls,[]);assert.match(app.error,/layout changed/);
});

for(const operation of ['merge','doSplit'])test(`${operation} waits for its own area and refuses a changed grain list`,async()=>{
  let release;const coreCalls=[],problems=[];
  const m=compile(`
    const app={run:async(_label,work)=>work()},areaId='a',selGrains=['one','two'],selectedGrainIds=new Set(selGrains);
    const grains=[{id:'one',polygon_um:[[0,0],[1,0],[0,1]]},{id:'two',polygon_um:[[1,0],[2,0],[1,1]]}],core={mergeGrains:async()=>coreCalls.push('merge'),splitGrain:async()=>coreCalls.push('split')},noPixels=false;
    let detections=grains;
    const $state={snapshot:structuredClone},canvasPixels=()=>new Promise(r=>release(r)),mergePolygons=()=>[[0,0],[2,0],[0,2]],grainForCut=()=>grains[0],outlineProblem=error=>problems.push(String(error));
    ${fn(operation)}
    return {run:${operation},change:()=>detections=[]};
  `,['release','coreCalls','problems'])(r=>release=r,coreCalls,problems);
  const pending=m.run([[0,0],[1,1],[2,2]]);assert.deepEqual(coreCalls,[]);m.change();release();await pending;
  assert.deepEqual(coreCalls,[]);assert.match(problems[0],/grains changed/);
});
for(const kind of ['click','box'])test(`Add grain ${kind} prepares just the current published area before detecting its captured input`,async()=>{
  let release;const calls=[],requests=[];
  const m=compile(`
    const app={remote:{},tool:'grain-add',project:{uuid:'invented'},settings:{outline_margin_um:5,outline_smooth:true}},areaId='a',ro=false,isViewer=false,state=app,current=()=>app,core={},segParams=null,addSensitivity=.5,k=1;
    let addPreview={revision:0},addNeedsPixels=true; const addPixelsUnavailable=false;
    const previewTransition=(old,event)=>({...old,...event,revision:event.type==='begin'?old.revision+1:old.revision}),clearOutlineProblem=()=>{},canvasPixels=ids=>{requests.push(ids);return new Promise(r=>release(r));},detectGrainPreview=async(...args)=>{calls.push(args);return null;};
    const $state={snapshot:structuredClone},outlineProblem=error=>{throw error;};
    ${fn('makeAddPreview')}
    return {run:makeAddPreview,ready:()=>addNeedsPixels=false};
  `,['release','calls','requests'])(r=>release=r,calls,requests);
  const input={kind,points:[[1,2],[3,4],[5,6]],point:[2,3]},pending=m.run(input);
  assert.deepEqual(requests,[['a']]);assert.deepEqual(calls,[]);m.ready();release();await pending;
  assert.equal(calls[0][1],'a');assert.equal(calls[0][2],input);assert.equal(calls[0][5],true);
});

for(const boundary of ['preparation','rendering'])test(`pick-list rows that change during ${boundary} cannot replace the previous preview`,async()=>{
  const layout=readFileSync(new URL('../screens/Layout.svelte',import.meta.url),'utf8');
  const source=layout.slice(layout.indexOf('  async function generatePickList()'),layout.indexOf('  let regenerateRequested'));
  let release,entered;const started=new Promise(r=>entered=r),held=new Promise(r=>release=r);
  const app={busy:false,project:{uuid:'invented',package:{name:'Mount'},areas:[{id:'a'}]},tims:{version:0},grains:{},spots:[],stitched:{},tone:{},readOnly:false,error:null};
  const api=compile(`
    const destroyed=false,pickStore={},pickPixelsReady=true,pick={title:'Clicked'},pickRows=[{grains:[{area:'a'}]}];
    const $state={snapshot:structuredClone},revision=JSON.stringify,controls=()=>structuredClone(pick),fingerprint=()=>JSON.stringify([app.tims.version,pick]);
    let sheets='previous',whole='previous',result='previous',pageIdx=0,madeWith,madeControls;
    const beginQuality=()=>{},replacePages=()=>{},requirePublishedAreas=async()=>{};
    const preparePickListSnapshot=async(version,read,prepare)=>{const value=read();await prepare(value);if(boundary==='preparation'){entered();await held;}return value;};
    const renderPickList=async()=>{if(boundary==='rendering'){entered();await held;}return {pages:['<svg/>']};};
    app.core=Promise.resolve({loadProject:async()=>{}});app.run=async(_label,work)=>work();
    ${source.replace("import('../lib/actions')","Promise.resolve({liveIdle:async()=>{}})")}
    return {run:generatePickList,result:()=>result};
  `,['app','boundary','entered','held'])(app,boundary,entered,held);
  const pending=api.run();await started;app.tims.version++;release();await pending;
  assert.equal(api.result(),'previous');assert.match(app.error,/pick list changed while/);
});

test('a local project without a mosaic retains the Draw fallback for Add grain',()=>{
  const source=canvas.slice(canvas.indexOf('  const addNeedsPixels ='),canvas.indexOf('  const addName ='));
  const actual=compile(`const $derived=value=>value,app={remote:null},noPixels=false,mosaic=null,umPerPx=NaN,areaId='a',ro=false,addMode='click';${source}return {mode:effectiveAddMode,options:addModeOptions};`)();
  assert.equal(actual.mode,'draw');assert.equal(actual.options.find(option=>option.value==='click').disabled,true);assert.equal(actual.options.find(option=>option.value==='box').disabled,true);
});
