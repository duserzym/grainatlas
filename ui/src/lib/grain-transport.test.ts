import { expect, it } from 'vitest';
import { GrainTransport, WorkerGrains, transportSnapshot } from './core/transport';
import { screenPerformanceMount } from './screen-performance-fixture';

it('reconstructs identical ordered engine input and sends only changed immutable areas per operation', () => {
  const sender = new GrainTransport(), receiver = new WorkerGrains(), { grains } = screenPerformanceMount();
  let visits = 0;
  for (const row of Object.values(grains).flat()) {
    const polygon = row.polygon_um;
    Object.defineProperty(row, 'polygon_um', { enumerable: true, get() { visits++; return polygon; } });
  }
  const send = (op: string, input: object) => {
    const message = sender.prepare(op, input);
    const wire = structuredClone({ args: message.args, outlines: message.grainOutlines }, { transfer: message.transfers });
    const args = receiver.receive(op, wire.args, message.grainKeys, wire.outlines);
    message.commit();
    return { message, args };
  };
  const expected = JSON.stringify({ grains, flags: { a: true } });
  send('ownership', { grains, flags: { a: true } });
  visits = 0;
  const unchanged = send('ownership', { grains: { ...grains }, flags: { a: true } });
  expect(visits).toBe(0);
  expect(Object.keys((unchanged.message.args as { grains: object }).grains)).toEqual([]);
  expect(JSON.stringify(unchanged.args)).toBe(expected);
  const ids = Object.keys(grains);
  const edited = { ...grains, [ids[2]]: grains[ids[2]].map((g, i) => i ? g : { ...g, number: 9000 }) };
  visits = 0;
  const changed = send('ownership', { grains: edited });
  expect(Object.keys((changed.message.args as { grains: object }).grains)).toEqual([ids[2]]);
  expect(visits).toBe(edited[ids[2]].length - 1); // replaced row is now a plain value
  expect(JSON.stringify(changed.args)).toBe(JSON.stringify({ grains: edited }));
  // Reordering, deletion, empty areas, undo and operation independence retain bytes.
  for (const map of [{ [ids[5]]: [], [ids[0]]: grains[ids[0]] }, grains]) {
    expect(JSON.stringify(send('ownership', { grains: map }).args)).toBe(JSON.stringify({ grains: map }));
  }
  expect(Object.keys((send('layout', { grains }).message.args as { grains: object }).grains)).toEqual(ids);
  sender.clear();
  expect(Object.keys((send('ownership', { grains }).message.args as { grains: object }).grains)).toEqual(ids);
});

it('a failed send does not advance references; proxies and JSON extension values retain exact bytes', () => {
  const sender = new GrainTransport(), receiver = new WorkerGrains();
  const grains = { a: [{ polygon_um: [[0.123456789123, 0], [1, 2]], absent: undefined }] };
  sender.prepare('ownership', { grains }); // failed before commit
  const retry = sender.prepare('ownership', { grains });
  expect(Object.keys((retry.args as { grains: object }).grains)).toEqual(['a']);
  expect(receiver.receive('ownership', retry.args, retry.grainKeys, retry.grainOutlines)).toEqual({ grains });
  const project = new Proxy({ extension: { absent: undefined, nan: NaN, infinity: Infinity, array: [undefined, -0, 'é\n"\\𐐀'] } }, {});
  // beginGrainExport's worker JSON.stringify has the same bytes as its old JSON roundtrip.
  expect(JSON.stringify(transportSnapshot(project))).toBe(JSON.stringify(JSON.parse(JSON.stringify(project))));
});

it('areas with no detections yet preserve undefined/null fields and key order on the first send and repeats', () => {
  const sender = new GrainTransport(), receiver = new WorkerGrains();
  for (const grains of [{ missing: undefined, empty: [], nullable: null }, { empty: [], missing: undefined }, {}]) {
    for (let repeat = 0; repeat < 2; repeat++) {
      const message = sender.prepare('layout', { grains });
      const wire = structuredClone({ args: message.args, outlines: message.grainOutlines }, { transfer: message.transfers });
      const received = receiver.receive('layout', wire.args, message.grainKeys, wire.outlines) as { grains: object };
      message.commit();
      expect(Object.keys(received.grains)).toEqual(Object.keys(grains));
      expect(JSON.stringify(received)).toBe(JSON.stringify({ grains }));
    }
  }
});

it('reuses compact outlines across operations without detached buffers or repeated vertex walks',()=>{
  const sender=new GrainTransport(),receiver=new WorkerGrains(),{grains}=screenPerformanceMount();
  let visits=0;
  for(const g of Object.values(grains).flat()) {const polygon=g.polygon_um;Object.defineProperty(g,'polygon_um',{enumerable:true,get(){visits++;return polygon;}});}
  // Functions are not cloneable: clone only the protocol, as the real adapter does.
  for(const op of ['ownership','printSheets','printPlanRender']) {
    const message=sender.prepare(op,{grains});
    const wire=structuredClone({args:message.args,outlines:message.grainOutlines},{transfer:message.transfers});
    const result=receiver.receive(op,wire.args,message.grainKeys,wire.outlines);message.commit();
    expect(JSON.stringify(result)).toBe(JSON.stringify({grains}));
    if(op==='ownership')visits=0;
    else { // JSON above deliberately reads original polygons; exclude that reference encoding.
      expect(visits).toBe(2200);visits=0;
    }
  }
});
