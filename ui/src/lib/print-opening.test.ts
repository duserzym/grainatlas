import {it,expect} from 'vitest';
import {PrintOpening} from './print-opening';
it('coalesces clicks, reports every thrown stage, and retries only on request', async()=>{
  for(const stage of ['idle','load','snapshot','fingerprint','plan','labels','pages']) {
    const opening=new PrintOpening();let calls=0;
    const run=()=>opening.run('input',async job=>{calls++;job.stage(stage);await job.wait(Promise.reject(Error(stage)));});
    await Promise.all([run(),run()]);expect(calls).toBe(1);expect(opening.error).toBe(stage);expect(opening.busy).toBe(false);expect(opening.attempted).toBe('input');
    await run();expect(calls).toBe(2);
  }
});
it('leaving cancels a never-resolving wait and ignores its late result',async()=>{
  const opening=new PrintOpening();let installed=false;
  const run=opening.run('input',async job=>{await job.wait(new Promise(()=>{}));installed=true;});
  expect(opening.busy).toBe(true);await Promise.resolve();opening.cancel();await run;
  expect(opening.stopped).toBe(true);expect(opening.error).toBe('');expect(installed).toBe(false);
  await opening.run('new',async()=>{});expect(opening.stopped).toBe(false);
});
