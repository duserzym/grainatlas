import { expect, it } from 'vitest';
import { TaskSlices } from './task-slices';
import { TextWidths } from './text-widths';
it('starts a thousand cache/network jobs in bounded tasks, preserves order and results, cancels before admission', async () => {
  const tasks: (() => void)[] = [], calls: number[] = [];
  let clock = 0;
  const queue = new TaskSlices(run => tasks.push(run), () => clock);
  const jobs = Array.from({ length: 1000 }, (_, i) => queue.run(() => { calls.push(i); clock += 1.5; return i; }));
  expect(calls).toEqual([]);
  let slices = 0;
  while (tasks.length) {
    const before = calls.length; tasks.shift()!(); slices++;
    expect(calls.length - before).toBeLessThanOrEqual(3);
  }
  expect(await Promise.all(jobs)).toEqual(Array.from({ length: 1000 }, (_, i) => i));
  expect(calls).toEqual(Array.from({ length: 1000 }, (_, i) => i));
  expect(slices).toBe(334);
  const controller = new AbortController(); let started = false;
  const stopped = queue.run(() => { started = true; }, controller.signal);
  const rejection = expect(stopped).rejects.toThrow(); controller.abort(); tasks.shift()!(); await rejection;
  expect(started).toBe(false);
});
it('exact text metrics are reused, bounded and invalidated on font changes', () => {
  let calls = 0;
  const widths = new TextWidths(text => { calls++; return text.length + 0.123; }, 2);
  widths.setFont('12px serif');
  expect(widths.width('é')).toBe(1.123); expect(widths.width('é')).toBe(1.123); expect(calls).toBe(1);
  widths.width('a'); widths.width('b'); widths.width('é'); expect(calls).toBe(4);
  widths.setFont('14px serif'); widths.width('é'); expect(calls).toBe(5);
  widths.clear(); widths.width('é'); expect(calls).toBe(6);
});
