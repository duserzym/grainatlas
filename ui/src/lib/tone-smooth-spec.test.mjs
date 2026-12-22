import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import ts from 'typescript';
const source=readFileSync(new URL('../../e2e/tone-smooth.spec.ts',import.meta.url),'utf8');
const ast=ts.createSourceFile('tone-smooth.spec.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const fn=ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='syntheticBundle');
const js=ts.transpileModule(source.slice(fn.getStart(ast),fn.end),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const fixture=new Function('default_params','projectId','Buffer','createHash',`${js};return syntheticBundle;`)(()=>JSON.stringify({tone:{}}),'synthetic',Buffer,createHash);
test('synthetic frame setup uses an inert document rather than starting workers it immediately aborts',async()=>{
  const visits=[];
  const result=await fixture({goto:async url=>visits.push(url),evaluate:async()=>({width:256,height:256,levels:[{z:0,w:256,h:256,cols:1,rows:1,scale:1}],files:[]})});
  assert.deepEqual(visits,['about:blank']);assert.equal(result.bundle.atlas.areas[0].w,256);
});
test('tone smooth spec rejects every page error, even an empty message, and records source metadata',async()=>{
  const after=ast.statements.find(node=>ts.isExpressionStatement(node)&&node.expression.expression?.getText(ast)==='test.afterEach');
  const callback=after.expression.arguments[0];
  const js=ts.transpileModule(`const handler=${callback.getText(ast)};`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  let assertion;
  const errors=new WeakMap(),page={evaluate:async()=>[{filename:'synthetic-worker.js',line:1,message:''}]};
  errors.set(page,[{name:'Error',message:'',stack:''}]);
  const expect=value=>({toEqual:expected=>{assertion=value;assert.deepEqual(value,expected);}});
  const handler=new Function('pageErrors','expect','Buffer',`${js};return handler;`)(errors,expect,Buffer);
  const attachments=[];
  await assert.rejects(handler({page},{attach:async(name,value)=>attachments.push({name,value})}),assert.AssertionError);
  assert.equal(assertion.length,1);assert.match(attachments[0].value.body.toString(),/synthetic-worker/);
});
