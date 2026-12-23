import { afterEach, expect, it, vi } from 'vitest';
import { watchImageBackground } from './canvas/image-background';

afterEach(() => vi.unstubAllGlobals());
it('samples the inherited background once, watches app and shell theme changes and disconnects', () => {
  const html = {}, root = {}, targets: unknown[] = [], disconnect = vi.fn();
  let callback = () => {}, colour = ' #eee ';
  const read = vi.fn(() => ({ getPropertyValue: () => colour }));
  vi.stubGlobal('document', { documentElement: html });
  vi.stubGlobal('getComputedStyle', read);
  vi.stubGlobal('MutationObserver', class {
    constructor(run: () => void) { callback = run; }
    observe(target: unknown) { targets.push(target); }
    disconnect = disconnect;
  });
  const published: string[] = [];
  const stop = watchImageBackground({ closest: () => root } as unknown as HTMLElement, value => published.push(value));
  expect(targets).toEqual([html, root]); expect(read).toHaveBeenCalledTimes(1);
  expect(published).toEqual(['#eee']);
  colour = ' #111 '; callback();
  expect(published).toEqual(['#eee', '#111']); expect(read).toHaveBeenCalledTimes(2);
  stop(); expect(disconnect).toHaveBeenCalledOnce();
});
