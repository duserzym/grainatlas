import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const source=readFileSync(new URL('./grain-finding.ts',import.meta.url),'utf8');
const ast=ts.createSourceFile('finding.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const functions=ast.statements.filter(ts.isFunctionDeclaration).map(s=>s.getText(ast).replace('export ','' )).join('\n');
const compile=new Function('requirePublishedAreas',ts.transpileModule(functions,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.None}}).outputText+';return {findGrainsInArea,findGrainsInAreas};');
for(const action of ['findGrainsInArea','findGrainsInAreas'])test(`${action} awaits exactly its areas, reports failures and rejects a replaced project`,async()=>{
  for(const outcome of ['loaded','failed','changed']) {
    let release;const demands=[],runs=[];
    const app={core:Promise.resolve({}),project:{uuid:'invented',areas:[{id:'a'},{id:'b'}]},params:{a:{segment:{}}},grains:{a:[]},
      run:async(...args)=>{runs.push(args[0]);}};
    const api=compile(async(_app,ids)=>{demands.push(ids);await new Promise(r=>release=r);if(outcome==='failed')throw Error('Invented offline failure');});
    const pending=api[action](app,'a');
    assert.deepEqual(demands,[action==='findGrainsInArea'?['a']:['a','b']]);assert.equal(runs.length,0);
    if(outcome==='changed')app.project={...app.project,uuid:'replaced'};
    release();await pending;
    assert.equal(runs.length,outcome==='loaded'?1:0);
    if(outcome==='failed')assert.match(app.error,/offline failure/);
  }
});
