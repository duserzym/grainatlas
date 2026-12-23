import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const source=readFileSync(new URL('../components/StripEditor.svelte',import.meta.url),'utf8').split('</script>')[0].replace('<script lang="ts">','');
const ast=ts.createSourceFile('editor.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const effects=ast.statements.filter(s=>ts.isExpressionStatement(s)&&ts.isCallExpression(s.expression)&&s.expression.expression.getText(ast)==='$effect').map(s=>s.getText(ast)).join('\n');
test('opening saved Arrange with dropped transforms runs no edit, checkpoint or persistence effect',()=>{
  for(const enabled of [true,false])for(const version of [2,3]) {
    let edits=0;
    const run=new Function('enabled','edit','version',ts.transpileModule(`
      let editorState={arrange:true,splitting:false},selected=null,page=0,result={pages:['frame'],plan:{strips:[]}},history={edits:[],version},app={historyRevision:0},historySeen=0;
      const view=null,enqueue=()=>{throw Error('opening queued an edit');},restore=()=>{},untrack=fn=>fn(),ready=value=>{if(!value)throw Error('disabled editor waited for a hidden view');};
      const $effect=fn=>fn();${effects}`,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText);
    run(enabled,()=>{edits++;},version);assert.equal(edits,0,`saved v${version} opening`);
  }
});
test('an editor replay that finishes after leaving releases its job',async()=>{
 const helper=source.slice(source.indexOf('  function renderJob('),source.indexOf('  let lastGroup'));
 const compiled=ts.transpileModule(helper,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
 const cancelled=[],core={printTask:async(id,action)=>cancelled.push([id,action])};
 const run=new Function('core',`let disposed=false;${compiled}return {render:task=>renderJob(core,task),leave:()=>disposed=true};`)(core);
 let finish;const task=run.render(new Promise(resolve=>finish=resolve));run.leave();finish({job_id:42});await task;await Promise.resolve();
 assert.deepEqual(cancelled,[[42,'cancel']]);
});
