import { expect, it, vi } from 'vitest';
import { savedProjectJSON, savedDraftJSON, savedCopyJSON } from './saved-json';
import { immutableElements } from './immutable-elements';
import { immutableLineage } from './sync-grains';
import { withKnownLineage, withStoredLineage, emptyElements } from './sync';
import { screenPerformanceMount } from './screen-performance-fixture';

it('freezes cached source and projected rows recursively, while replacements and mutable metadata remain editable', () => {
  const grain = { id: 'g', area_id: 'a', number: 1, polygon_um: [[1, 2], [3, 4], [5, 6]], nested: { value: 1 } };
  const spot = { id: 's', name: 'é\n"\\𐐀', area_id: 'a', x_um: 1, y_um: 2, grain_link_review: { action: 'review', reason: 'invented' } };
  const label = { id: 'l', area_id: 'a', text: 'Label', x_um: 3, y_um: 4 };
  const project = { grainatlas_ui: { grains: { a: [grain] }, spots: [spot], labels: [label], tone: { a: { gamma: 1 } } } };
  const saved = savedProjectJSON(project);
  expect(saved.text).toBe(JSON.stringify(project)); expect(saved.quoted).toBe(JSON.stringify(saved.text));
  expect(() => { grain.number = 2; }).toThrow(TypeError);
  expect(() => { grain.polygon_um[0][0] = 7; }).toThrow(TypeError);
  expect(() => { grain.nested.value = 2; }).toThrow(TypeError);
  expect(() => { spot.name = 'stale'; }).toThrow(TypeError);
  expect(() => { label.text = 'stale'; }).toThrow(TypeError);
  project.grainatlas_ui.tone.a.gamma = 1.4;
  const next = { ...project, grainatlas_ui: { ...project.grainatlas_ui, grains: { a: [{ ...grain, number: 2 }] } } };
  expect(savedProjectJSON(next).text).toBe(JSON.stringify(next));
  const input = structuredClone(label), cached = immutableElements()('labels', [input]);
  expect(() => { input.text = 'stale'; }).toThrow(TypeError);
  expect(() => { cached[0].text = 'stale'; }).toThrow(TypeError);
});

it('warm project, recovery and draft journal fragments never escape a whole geometry string again', () => {
  const { areas, grains, elements } = screenPerformanceMount();
  const project = { areas, grainatlas_ui: { grains, spots: elements.spots, labels: [] }, optional: undefined, name: 'é\n"\\𐐀\u0000\ud800' };
  const draft = { base: elements, base_seen: elements, pending: elements, extra: [undefined, NaN] };
  savedProjectJSON(project); savedDraftJSON(draft);
  const stringify = JSON.stringify;
  let largeEscapes = 0;
  const spy = vi.spyOn(JSON, 'stringify').mockImplementation((...args: Parameters<typeof JSON.stringify>) => {
    if (typeof args[0] === 'string' && args[0].length > 100_000) largeEscapes++;
    return stringify(...args);
  });
  const saved = savedProjectJSON(project), savedDraft = savedDraftJSON(draft), copy = savedCopyJSON(saved, 'invented', 'a/"\\é');
  spy.mockRestore();
  expect(largeEscapes).toBe(0);
  for (const value of [saved, savedDraft, copy]) expect(value.quoted).toBe(JSON.stringify(value.text));
  expect(saved.text).toBe(JSON.stringify(project)); expect(savedDraft.text).toBe(JSON.stringify(draft));
  expect(copy.text).toBe(JSON.stringify({ saved_at: 'invented', path: 'a/"\\é', project }));
});

it('lineage projection caches retain exact semantics for known parents, merges, changes and undo', () => {
  const { elements } = screenPerformanceMount();
  const rows = elements.grains.map((g, i) => ({ ...g, split_from: i % 2 ? 'known' : 'local', merged_from: ['known', 'local'] }));
  const stored = rows.map(g => ({ ...g, merged_from: ['server'], split_from: 'server-parent' }));
  const cache = immutableLineage(), key = 'known';
  const expected = () => withStoredLineage(withKnownLineage({ ...emptyElements(), grains: rows }, new Set(key.split('|'))), { ...emptyElements(), grains: stored }).grains;
  const first = cache(rows, key, stored);
  expect(first).toEqual(expected());
  expect(cache(rows, key, stored).every((g, i) => g === first[i])).toBe(true);
  const edited = rows.map((g, i) => i ? g : { ...g, number: 999 });
  const after = cache(edited, key, stored);
  expect(after.slice(1).every((g, i) => g === first[i + 1])).toBe(true);
  expect(cache(rows, key, stored)).toEqual(expected());
  expect(cache(rows, key + '|local', stored)).toEqual(withStoredLineage(withKnownLineage({ ...emptyElements(), grains: rows }, new Set(['known', 'local'])), { ...emptyElements(), grains: stored }).grains);
});
