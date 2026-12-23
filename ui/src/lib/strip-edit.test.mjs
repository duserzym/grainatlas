import assert from 'node:assert/strict';
import test from 'node:test';
import { LABEL_MM, bandImageKey, bandRect, bodyOrigin, cropRect, firstFreePlace, grainChanges, keepPrintEdits, keyId, nudgeOrigin, readPrintEdits, snapGap, snapOrigin, splitPairs, storePrintEdits, stripBlock, StripHistory, targetGrains } from './strip-edit.ts';
import { answerStoredCopy, newerStoredCopy, persistProject } from './stored-copy.ts';
import { proxy } from 'svelte/internal/client';

const key = (id, split = 0) => ({ area: 'a1', grains_hash: id, split });
const band = (id = 'b1') => ({ key: key(id), offset_mm: 3, grains: ['g1'], mosaic_rect_um: [0, 0, 100, 80] });
const strip = (id = 's1', more = {}) => ({ key: key(id), area: 'a1', sheet: 0, origin_mm: [10, 50], size_mm: [30, 25], labelled: true, bands: [band()], ...more });
const plan = (strips = [strip()]) => ({ strips, sheet_bodies: [{ body_rect_mm: [8, 40, 200, 250] }], targets: { a1: ['g1', 'g2'] } });
const grain = (id, bbox_um) => ({ id, bbox_um });

test('block and band geometry match paper mapping and the unlabelled divider', () => {
  const s = strip();
  assert.deepEqual(stripBlock(s), [10, 50, 40, 75]);
  assert.deepEqual(stripBlock({ ...s, labelled: false, shares_gap_with: key('s2') }), [7.5, 50, 40, 75]);
  assert.deepEqual(stripBlock(s, [20, 60]), [20, 60, 50, 85]);
  assert.deepEqual(bandRect(s, s.bands[0], 10), [13, 54.6, 23, 62.6]);
});

test('snapping uses body edges and a 2.5 mm gap on the same sheet', () => {
  const s = strip(), p = plan([s, strip('s2', { origin_mm: [60, 100] }), strip('s3', { origin_mm: [150, 50], sheet: 1 })]);
  assert.deepEqual(snapOrigin(p, s, 0, [9, 41]), [8, 40]);
  assert.deepEqual(snapOrigin(p, s, 0, [29, 50]), [27.5, 50]);
  assert.deepEqual(snapOrigin(p, s, 0, [93, 50]), [92.5, 50]);
  assert.deepEqual(snapOrigin(p, s, 0, [123, 50]), [123, 50]);
  assert.deepEqual(snapOrigin(p, s, 0, [9, 41], 0), [9, 41]);
  assert.deepEqual(snapOrigin(plan([strip('s1', { labelled: false })]), strip('s1', { labelled: false }), 0, [11, 50]), [10.5, 50]);
});

test('first free place fills from the top left and permits exact body fits', () => {
  assert.deepEqual(firstFreePlace([0, 0, 100, 100], [100, 100], []), [0, 0]);
  assert.deepEqual(firstFreePlace([0, 0, 100, 100], [30, 30], [[0, 0, 40, 40]]), [42.5, 0]);
  assert.deepEqual(firstFreePlace([0, 0, 100, 100], [80, 30], [[0, 0, 40, 40]]), [0, 42.5]);
  assert.equal(firstFreePlace([0, 0, 100, 100], [101, 30], []), null);
  assert.equal(firstFreePlace([0, 0, 100, 100], [20, 20], [[0, 0, 100, 100]]), null);
});

test('crop edges choose whole-grain gaps, including overlapping boxes and image limits', () => {
  const gs = [grain('g1', [20, 10, 40, 30]), grain('g2', [35, 10, 55, 30]), grain('g3', [70, 120, 90, 140])];
  assert.equal(snapGap(38, 0, [0, 80], gs, 0, 100), 55);
  assert.equal(snapGap(25, 0, [0, 80], gs, 0, 100), 20);
  assert.equal(snapGap(80, 0, [0, 80], gs, 0, 100), 80);
  assert.deepEqual(cropRect([0, 0, 100, 80], 0, 38, [0, 0, 200, 200], gs), [55, 0, 100, 80]);
  assert.deepEqual(cropRect([0, 0, 100, 80], 3, 20, [0, 0, 200, 200], gs), [0, 0, 100, 10]);
  assert.deepEqual(cropRect([0, 0, 100, 80], 2, 300, [0, 0, 200, 200], gs), [0, 0, 200, 80]);
  assert.equal(snapGap(20, 0, [0, 80], [grain('g1', [-1, 0, 101, 80])], 0, 100), null);
});

test('only plan targets snap crops; leaving and entering include context targets', () => {
  const grains = { a1: [grain('g1', [0, 0, 20, 20]), grain('g2', [50, 0, 70, 20]), grain('g3', [25, 0, 45, 20])] };
  const targets = targetGrains(plan(), 'a1', grains);
  assert.deepEqual(targets.map(g => g.id), ['g1', 'g2']);
  const changes = grainChanges([0, 0, 40, 40], [30, 0, 80, 40], targets);
  assert.deepEqual(changes.leaving.map(g => g.id), ['g1']);
  assert.deepEqual(changes.entering.map(g => g.id), ['g2']);
});

test('history branches, confirmation count, automatic and undo share one edit list', () => {
  const h = new StripHistory(), move = { op: 'move', strip: key('s1'), sheet: 0, origin_mm: [20, 60] };
  h.push(move); h.push({ op: 'hide', strip: key('s1') });
  h.load(structuredClone(h.edits)); assert.equal(h.past.length, 2);
  assert.equal(h.count, 2);
  h.undo(); assert.equal(h.count, 1);
  h.redo(); assert.equal(h.count, 2);
  h.automatic(); assert.equal(h.count, 0);
  h.undo(); assert.equal(h.count, 2);
  h.undo(); h.push({ op: 'repack' }); h.redo();
  assert.deepEqual(h.edits, [move, { op: 'repack' }]);
  h.rebase([0]); assert.deepEqual(h.edits, [{ op: 'repack' }]);
  assert.equal(h.past.length, 0);
});

test('a refused thumbnail move is absent from the count, saves, undo and redo', () => {
  const h = new StripHistory();
  const label = { op: 'label', strip: key('s1'), text: 'zr-1' };
  const refused = { op: 'move', strip: key('s1'), sheet: 1, origin_mm: null };
  const p = { ...plan(), params: { packing: 'packed' }, um_per_mm: 4 };
  const app = { project: { uuid: 'p1' }, readOnly: false, dirty: false };
  h.push(label); h.push(refused);
  h.reject(h.edits, [1]);
  assert.equal(h.count, 1);
  assert.deepEqual(h.edits, [label]);
  assert.deepEqual(h.past, [[]]);
  storePrintEdits(app, p, h.edits);
  assert.deepEqual(app.project.print_sheets.edits, [label]);
  h.undo(); assert.deepEqual(h.edits, []);
  h.redo(); assert.deepEqual(h.edits, [label]);
  h.redo(); assert.deepEqual(h.edits, [label]);

  h.automatic(); h.push(refused); h.reject(h.edits, [0]);
  assert.equal(h.count, 0);
  storePrintEdits(app, p, h.edits);
  assert.equal(Object.hasOwn(app.project, 'print_sheets'), false);
  h.undo(); assert.deepEqual(h.edits, [label]);
  h.redo(); assert.deepEqual(h.edits, []);
});

test('coalesced refusals remove only the reported edits and keep useful history steps', () => {
  const h = new StripHistory();
  const split = { op: 'split', band: key('b1'), axis: 'x', at_um: 40 };
  const refusedSplit = { ...split }; // Equal values do not identify the refused operation.
  const refusedMove = { op: 'move', strip: key('s1'), sheet: 1, origin_mm: null };
  // An applied edit with validation problems still belongs in history.
  const overlappingMove = { op: 'move', strip: key('s1'), sheet: 0, origin_mm: [0, 0] };
  for (const edit of [split, refusedSplit, refusedMove, overlappingMove]) h.push(edit);
  h.reject(h.edits, [2, 1]);
  assert.deepEqual(h.edits, [split, overlappingMove]);
  assert.deepEqual(splitPairs(plan(), h.edits), [[key('b1', 1), key('b1', 2)]]);
  assert.deepEqual(h.past, [[], [split]]);
  h.undo(); assert.deepEqual(h.edits, [split]);
  h.undo(); assert.deepEqual(h.edits, []);
  h.redo(); h.redo(); assert.deepEqual(h.edits, [split, overlappingMove]);
});

test('stale render refusals follow edit identity through newer input and undo/redo', () => {
  const label = { op: 'label', strip: key('s1'), text: 'zr-1' };
  const refused = { op: 'move', strip: key('s1'), sheet: 1, origin_mm: null };
  const hide = { op: 'hide', strip: key('s1') };
  for (const undoWhileRendering of [false, true]) {
    const h = new StripHistory();
    h.push(label); h.push(refused);
    const rendered = h.edits;
    if (undoWhileRendering) h.undo(); else h.push(hide);
    h.reject(rendered, [1]);
    assert.deepEqual(h.edits, undoWhileRendering ? [label] : [label, hide]);
    assert.deepEqual(h.future, []);
    h.undo();
    assert.deepEqual(h.edits, undoWhileRendering ? [] : [label]);
    h.redo();
    assert.deepEqual(h.edits, undoWhileRendering ? [label] : [label, hide]);
    assert.equal(rendered[1], refused, 'the submitted snapshot stays intact');
  }
});

test('join pairs follow split counters and ignore refused edits', () => {
  const base = plan([strip('s1', { bands: [band('b1')] })]);
  const edits = [{ op: 'split', band: key('b1'), axis: 'x', at_um: 40 }, { op: 'split', band: key('b1', 1), axis: 'y', at_um: 30 }];
  assert.deepEqual(splitPairs(base, edits), [[key('b1', 1), key('b1', 2)], [key('b1', 3), key('b1', 4)]]);
  assert.deepEqual(splitPairs(base, edits, [1]), [[key('b1', 1), key('b1', 2)]]);
  assert.deepEqual(splitPairs(base, [...edits, { op: 'join', band_a: key('b1', 3), band_b: key('b1', 4) }]), [[key('b1', 1), key('b1', 2)]]);
  assert.notEqual(keyId(key('a/b')), keyId({ area: 'a1/a', grains_hash: 'b', split: 0 }));
});


test('pointer drops cannot enter the header; nudges keep exact paper units', () => {
  const s = strip(), p = plan();
  assert.deepEqual(bodyOrigin(p, s, [0, 0]), [8, 40]);
  assert.deepEqual(bodyOrigin(p, s, [300, 300]), [170, 225]);
  assert.deepEqual(bodyOrigin(p, { ...s, labelled: false }, [0, 0]), [10.5, 40]);
  assert.deepEqual(nudgeOrigin([10, 50], [1, 0]), [10.5, 50]);
  assert.deepEqual(nudgeOrigin([10, 50], [0, -1], true), [10, 45]);
});


test('band preview cache keys include the source rectangle and the stable band key', () => {
  const b = band();
  assert.equal(bandImageKey(b), bandImageKey({ ...b }));
  assert.notEqual(bandImageKey(b), bandImageKey({ ...b, mosaic_rect_um: [0, 0, 90, 80] }));
  assert.notEqual(bandImageKey(b), bandImageKey({ ...b, key: key('b1', 1) }));
});

test('strip edits dirty the project, snapshot the generating parameters and follow undo, redo and automatic', () => {
  const p = { ...plan(), params: { packing: 'packed', um_per_mm: 'auto' }, um_per_mm: 8 };
  const project = { uuid: 'p1', grainatlas_ui: { grains: { a1: [grain('g1', [0, 0, 20, 20])] }, spots: [{ id: 's1' }], labels: [{ id: 'l1' }] }, upbdb: { mount_id: 'm1' }, extra_key: [42] };
  const app = { project: structuredClone(project), readOnly: false, dirty: false };
  const h = new StripHistory(), move = { op: 'move', strip: key('s1'), sheet: 1, origin_mm: [20, 60] };
  h.push(move); storePrintEdits(app, p, h.edits);
  assert.equal(app.dirty, true);
  assert.deepEqual(app.project.print_sheets, { params: p.params, um_per_mm: 8, edits: [move], anchors: [{ key: key('s1'), grains: ['g1'] }, { key: key('b1'), grains: ['g1'] }] });
  p.params.packing = 'lines'; move.origin_mm[0] = 99;
  assert.equal(app.project.print_sheets.params.packing, 'packed');
  assert.equal(app.project.print_sheets.edits[0].origin_mm[0], 20);
  h.undo(); storePrintEdits(app, p, h.edits); assert.equal(Object.hasOwn(app.project, 'print_sheets'), false);
  h.redo(); storePrintEdits(app, p, h.edits); assert.equal(app.project.print_sheets.edits.length, 1);
  h.automatic(); storePrintEdits(app, p, h.edits); assert.deepEqual(app.project, project);
});

test('read-only projects never change and replay leaves stored edits intact until the next edit', () => {
  const p = { ...plan(), params: { packing: 'packed', um_per_mm: 4 }, um_per_mm: 4 };
  const stored = { params: p.params, um_per_mm: 4, edits: [{ op: 'hide', strip: key('missing') }, { op: 'label', strip: key('s1'), text: 'zr-1' }] };
  const app = { project: { uuid: 'p1', print_sheets: structuredClone(stored) }, dirty: false, readOnly: true };
  storePrintEdits(app, p, []); assert.equal(app.dirty, false); assert.deepEqual(app.project.print_sheets, stored);
  storePrintEdits(app, p, [{ op: 'repack' }]); assert.deepEqual(app.project.print_sheets, stored);
  const h = new StripHistory(); h.load(stored.edits); h.rebase([0]);
  assert.deepEqual(app.project.print_sheets, stored); assert.equal(app.dirty, false);
  app.readOnly = false; h.push({ op: 'repack' }); storePrintEdits(app, p, h.edits);
  assert.equal(app.dirty, true); assert.deepEqual(app.project.print_sheets.edits, [stored.edits[1], { op: 'repack' }]);
  assert.deepEqual(h.past, [[stored.edits[1]]]);
});

test('core refreshes keep UI-held strip edits, including a cleared list, only for the same project', () => {
  const current = { uuid: 'p1', print_sheets: { params: { packing: 'packed' }, um_per_mm: 8, edits: [{ op: 'repack' }] } };
  assert.deepEqual(keepPrintEdits({ uuid: 'p1', name: 'mount A' }, current), { ...current, name: 'mount A' });
  assert.deepEqual(keepPrintEdits(current, { uuid: 'p1' }), { uuid: 'p1' });
  assert.deepEqual(keepPrintEdits({ uuid: 'p2' }, current), { uuid: 'p2' });
});

test('project recovery restores strip-only edits and keeps grains, spots and labels intact', () => {
  const project = { uuid: 'p1', package: { name: 'mount A' }, areas: [], print_sheets: { params: { packing: 'packed' }, um_per_mm: 8, edits: [{ op: 'repack' }] }, grainatlas_ui: { grains: { a1: [grain('g1', [0, 0, 20, 20])] }, spots: [{ id: 's1' }], labels: [{ id: 'l1', text: 'zr-1' }] } };
  const before = structuredClone(project);
  for (const path of [null, 'mount A.gaproj']) {
    const writes = new Map(), storage = { getItem: k => writes.get(k) ?? null, setItem: (k, v) => writes.set(k, v) };
    assert.equal(persistProject(project, path, '2026-01-01T00:00:00Z', storage), true);
    const copy = JSON.parse([...writes.values()][0]);
    assert.deepEqual(path ? copy.project : copy, project);
    assert.deepEqual(project, before);
    const file = structuredClone(project); delete file.print_sheets;
    const pending = newerStoredCopy(file, path ?? 'mount A.gaproj', Date.parse('2025-12-31T00:00:00Z'), storage);
    assert.ok(pending, 'an edit-only change is offered for recovery'); pending.ready = true;
    let checkpoint = 0, persisted = 0;
    const app = { project: file, storedCopy: pending, checkpoint() { checkpoint++; }, persist() { persisted++; } };
    answerStoredCopy(app, true, storage);
    assert.equal(checkpoint, 1); assert.equal(persisted, 1); assert.equal(app.storedCopy, null);
    assert.deepEqual(app.project.print_sheets, project.print_sheets);
    const history = new StripHistory(); history.load(readPrintEdits(app.project.print_sheets).edits);
    assert.deepEqual(history.edits, project.print_sheets.edits, 'recovered edits are ready for replay');
    assert.deepEqual(app.spots, project.grainatlas_ui.spots);
    assert.deepEqual(app.grains, project.grainatlas_ui.grains);
    assert.deepEqual(app.labels, project.grainatlas_ui.labels);
    assert.deepEqual(project, before);
  }
});

test('recovery restores clearing strip edits and preserves unreadable raw edits', () => {
  for (const raw of [undefined, null, false, { params: {}, edits: [{ op: 'future_edit', value: ['zr-1', 42] }] }]) {
    const file = { uuid: 'p1', package: { name: 'mount A' }, areas: [], print_sheets: { params: {}, edits: [{ op: 'repack' }] } };
    const recovery = { ...file, print_sheets: raw };
    const writes = new Map(), storage = { getItem: k => writes.get(k) ?? null, setItem: (k, v) => writes.set(k, v) };
    persistProject(recovery, 'mount A.gaproj', '2026-01-01T00:00:00Z', storage);
    const pending = newerStoredCopy(file, 'mount A.gaproj', 0, storage); assert.ok(pending); pending.ready = true;
    const app = { project: file, storedCopy: pending, checkpoint() {}, persist() {} };
    answerStoredCopy(app, true, storage);
    assert.deepEqual(app.project.print_sheets, raw);
    assert.deepEqual(keepPrintEdits({ uuid: 'p1' }, app.project).print_sheets, raw);
  }
});

test('unreadable strip edits stay untouched until a new edit replaces them', () => {
  const valid = { params: { packing: 'packed' }, um_per_mm: 8, edits: [{ op: 'label', strip: key('s1'), text: 'zr-1' }] };
  assert.deepEqual(readPrintEdits(valid), valid);
  assert.deepEqual(readPrintEdits({ params: {}, edits: [{ op: 'repack' }] }), { params: {}, um_per_mm: 0, edits: [{ op: 'repack' }] });
  const bad = [null, false, 'zr-1', [], {}, { ...valid, edits: [{ op: 'future_edit', value: 42 }] }, { ...valid, edits: [{ op: 'move' }] }, { ...valid, edits: {} }, { ...valid, params: { packing: 'future' } }, { ...valid, params: { enhance: null } }, { ...valid, params: { spot_sizes_um: 'bad' } }, { ...valid, params: { um_per_mm: '0x10' } }];
  for (const raw of bad) {
    const before = structuredClone(raw), app = { project: { uuid: 'p1', print_sheets: raw }, readOnly: false, dirty: false };
    assert.equal(readPrintEdits(raw), null);
    assert.deepEqual(keepPrintEdits({ uuid: 'p1' }, app.project).print_sheets, before);
    assert.deepEqual(JSON.parse(JSON.stringify(app.project)).print_sheets, before); assert.equal(app.dirty, false);
    const p = { ...plan(), params: { packing: 'packed' }, um_per_mm: 8 };
    storePrintEdits(app, p, [{ op: 'repack' }]);
    assert.deepEqual(readPrintEdits(app.project.print_sheets).edits, [{ op: 'repack' }]); assert.equal(app.dirty, true);
  }
});

// Version 3 uses the existing operation list, with UUID anchors rather than a replacement schema.
const editablePlan = () => ({
  ...plan([
    strip('s1', { sample: 'A', row: 0, origin_mm: [10, 50], bands: [{ ...band('s1'), grains: ['g1', 'g2'] }] }),
    strip('s2', { sample: 'A', row: 0, origin_mm: [50, 50], bands: [{ ...band('s2'), grains: ['g3'] }] }),
    strip('s3', { sample: 'B', row: 7, origin_mm: [10, 90], bands: [{ ...band('s3'), grains: ['g4'] }] }),
    strip('s4', { sample: 'A', row: 0, sheet: 1, bands: [{ ...band('s4'), grains: ['g5'] }] }),
  ]),
  params: { packing: 'lines' }, um_per_mm: 8,
  sheet_bodies: [{ body_rect_mm: [8, 40, 200, 250] }, { body_rect_mm: [8, 40, 200, 250] }],
});
const v3Edits = () => [
  { op: 'move_grains', area: 'a1', grains: ['g1'], to: { strip: key('s2') } },
  { op: 'move_grains', area: 'a1', grains: ['g2'], to: { sheet: 1, origin_mm: [20, 60] } },
  { op: 'place', strip: key('s1'), sheet: 1, row: 1, index: 0 },
  { op: 'order_samples', samples: ['B', 'A'] },
  { op: 'scale_sample', sample: 'A', um_per_mm: 12 },
  { op: 'scale_sample', sample: 'A', um_per_mm: null },
  { op: 'lock', target: { strips: [key('s1'), key('s2')] }, locked: true },
  { op: 'lock', target: { sheet: 1 }, locked: false },
  { op: 'rerun' },
];

import { bandSlot, collectAnchors, editRefusal, makePrintEdits, proposeLayoutEdit, sampleList, sampleScale, sheetRows, stepSlot, stripRefusal, targetRefusal, V3_OPS } from './strip-edit.ts';

test('v3 edits and anchors round-trip exactly; legacy lists keep their original version', () => {
  const p = editablePlan(), edits = v3Edits();
  const saved = makePrintEdits(p, edits);
  assert.equal(saved.version, 3);
  assert.deepEqual(readPrintEdits(JSON.parse(JSON.stringify(saved))), saved);
  assert.equal(makePrintEdits(p, [{ op: 'move', strip: key('s1'), sheet: 0 }]).version, undefined);
  assert.equal(makePrintEdits(p, [{ op: 'arrange' }]).version, 2);
  edits[0].grains.push('g99');
  assert.deepEqual(saved.edits[0].grains, ['g1'], 'saved data is a snapshot');
});

test('malformed new operations, anchors and future versions are rejected without mutation', () => {
  const invalid = [
    { op: 'move_grains', area: 'a1', grains: [], to: { sheet: 0 } },
    { op: 'move_grains', area: 'a1', grains: ['g1'], to: { sheet: -1 } },
    { op: 'move_grains', area: 'a1', grains: ['g1'], to: { sheet: 0, origin_mm: [0] } },
    { op: 'place', strip: key('s1'), sheet: 0, row: 0.5, index: 0 },
    { op: 'order_samples', samples: ['A', 1] },
    ...[0, -1, NaN, Infinity].map(um_per_mm => ({ op: 'scale_sample', sample: 'A', um_per_mm })),
    { op: 'lock', target: { strips: [] }, locked: true },
    { op: 'lock', target: { sheet: 0 }, locked: 'yes' },
  ];
  for (const edit of invalid) assert.equal(readPrintEdits({ version: 3, params: {}, edits: [edit] }), null);
  const raw = { version: 3, params: {}, edits: [], anchors: [{ key: key('s1'), grains: [42] }] };
  const before = structuredClone(raw);
  assert.equal(readPrintEdits(raw), null); assert.deepEqual(raw, before);
  assert.equal(readPrintEdits({ version: 4, params: {}, edits: [] }), null);
});

test('anchors preserve original, split and moved identities across repeated saves', () => {
  const p = editablePlan(), next = structuredClone(p);
  next.strips[0].bands[0].grains = ['g2'];
  next.strips.push(strip('s1', { key: key('s1', 1), bands: [{ ...band('new'), grains: ['g1'] }] }));
  const anchors = collectAnchors([p, next]);
  assert.deepEqual(anchors.find(a => keyId(a.key) === keyId(key('s1'))).grains, ['g1', 'g2']);
  assert.deepEqual(anchors.find(a => keyId(a.key) === keyId(key('s1', 1))).grains, ['g1']);
  const saved = makePrintEdits(p, v3Edits(), next, anchors);
  assert.deepEqual(collectAnchors([next], saved.anchors), saved.anchors);
  assert.equal(new Set(saved.anchors.map(a => keyId(a.key))).size, saved.anchors.length);
});

test('row locks cover every sibling and refuse both sources and targets; sheet locks inherit', () => {
  const p = editablePlan(); p.strips[0].locked = true;
  assert.equal(stripRefusal(p, p.strips[1]), 'Row is locked');
  assert.equal(targetRefusal(p, 0, 0), 'Row is locked');
  assert.equal(targetRefusal(p, 0, 1), null);
  assert.equal(editRefusal(p, { op: 'place', strip: key('s4'), sheet: 0, row: 0, index: 0 }), 'Row is locked');
  assert.equal(editRefusal(p, { op: 'move_grains', area: 'a1', grains: ['g1'], to: { sheet: 1 } }), 'Row is locked');
  assert.equal(editRefusal(p, { op: 'move_grains', area: 'a1', grains: ['g5'], to: { strip: key('s2') } }), 'Row is locked');
  for (const op of [
    { op: 'crop', band: key('s2'), mosaic_rect_um: [0, 0, 50, 50] },
    { op: 'label', strip: key('s2'), text: 'New' },
    { op: 'scale_sample', sample: 'A', um_per_mm: 10 },
    { op: 'move_sheet', from: 1, to: 0 },
    { op: 'order_samples', samples: ['B', 'A'] },
  ]) {
    assert.equal(editRefusal(p, op), 'Row is locked');
  }
  assert.equal(editRefusal(p, { op: 'rerun' }), null);
  assert.equal(editRefusal(p, { op: 'lock', target: { strips: [key('s1')] }, locked: false }), null);
  p.locked_sheets = [1];
  assert.equal(stripRefusal(p, p.strips[3]), 'Sheet is locked');
  assert.equal(targetRefusal(p, 1, 1), 'Sheet is locked');
  assert.equal(editRefusal(p, { op: 'remove_sheet', sheet: 1 }), 'Sheet is locked');
  assert.equal(editRefusal(p, { op: 'move_sheet', from: 0, to: 1 }), 'Sheet is locked');
  assert.equal(editRefusal(p, { op: 'lock', target: { sheet: 1 }, locked: false }), null);
});

test('grain moves reject a different sample; sheet moves keep the original scale', () => {
  const p = editablePlan(), before = structuredClone(p);
  assert.match(editRefusal(p, { op: 'move_grains', area: 'a1', grains: ['g1'], to: { strip: key('s3') } }), /stay with their sample/);
  assert.equal(editRefusal(p, { op: 'move_grains', area: 'a1', grains: ['g1'], to: { sheet: 1 } }), null);
  assert.equal(sampleScale(p, p.strips[0]), 8);
  p.sample_scales = { A: { um_per_mm: 12 } };
  assert.equal(sampleScale(p, p.strips[0]), 12); assert.equal(sampleScale(p, p.strips[2]), 8);
  delete p.sample_scales; assert.deepEqual(p, before);
});

test('keyboard placement navigates noncontiguous rows, append slots and sheets without mutating the plan', () => {
  const p = editablePlan(), before = structuredClone(p);
  assert.deepEqual(sheetRows(p, 0).map(row => row.map(s => s.key.grains_hash)), [['s1', 's2'], ['s3']]);
  let slot = bandSlot(p, p.strips[0]);
  assert.deepEqual(slot, { sheet: 0, row: 0, index: 0 });
  slot = stepSlot(p, slot, 'ArrowRight'); assert.equal(slot.index, 1);
  slot = stepSlot(p, slot, 'ArrowDown'); assert.deepEqual(slot, { sheet: 0, row: 1, index: 0 });
  slot = stepSlot(p, slot, 'ArrowDown'); assert.equal(slot.row, 2);
  slot = stepSlot(p, slot, 'ArrowRight'); assert.equal(slot.index, 0);
  slot = stepSlot(p, slot, 'PageDown'); assert.deepEqual(slot, { sheet: 1, row: 1, index: 0 });
  assert.deepEqual(stepSlot(p, slot, 'PageDown'), { sheet: 2, row: 0, index: 0 });
  assert.equal(targetRefusal(p, -1), 'Choose an existing sheet');
  assert.equal(targetRefusal(p, 0, 3), 'Choose an existing row or a new row');
  assert.deepEqual(p, before);
  assert.deepEqual(sampleList(p), [{ name: 'A', grains: 4, sheets: 2 }, { name: 'B', grains: 1, sheets: 1 }]);
});

test('each v3 action and reset has one reversible list step; a new branch clears redo', () => {
  const h = new StripHistory();
  for (const edit of v3Edits()) {
    const before = structuredClone(h.edits); h.push(edit);
    assert.equal(h.past.length, before.length + 1);
    h.undo(); assert.deepEqual(h.edits, before);
    h.redo(); assert.deepEqual(h.edits, [...before, edit]);
  }
  const before = structuredClone(h.edits);
  h.automatic(); assert.deepEqual(h.edits, []);
  h.undo(); assert.deepEqual(h.edits, before);
  h.redo(); assert.deepEqual(h.edits, []);
  h.undo(); h.push({ op: 'rerun' }); assert.equal(h.future.length, 0);
});

test('refused UI and engine actions never reach shared history or saved project state', async () => {
  const p = editablePlan(), current = [{ op: 'label', strip: key('s3'), text: 'B' }];
  const before = structuredClone({ p, current }); let calls = 0;
  p.locked_sheets = [1];
  const refused = await proposeLayoutEdit(p, current, { op: 'place', strip: key('s1'), sheet: 1, row: 0, index: 0 }, async () => { calls++; return {}; });
  assert.deepEqual(refused, { refused: 'Sheet is locked' }); assert.equal(calls, 0);
  delete p.locked_sheets;
  const op = { op: 'place', strip: key('s1'), sheet: 1, row: 0, index: 0 };
  assert.deepEqual(await proposeLayoutEdit(p, current, op, async list => ({ dropped: list.length>current.length ? [{ index: 1, reason: 'No room' }] : [] })), { refused: 'No room', result: { dropped: [] } });
  assert.deepEqual(await proposeLayoutEdit(p, current, op, async () => ({ dropped: [{ index: 0, reason: 'Earlier band is no longer available' }] })), { refused: 'Earlier band is no longer available', result: { dropped: [{ index: 0, reason: 'Earlier band is no longer available' }] } });
  assert.equal(await proposeLayoutEdit(p, current, op, async () => null), null);
  const accepted = await proposeLayoutEdit(p, current, op, async edits => ({ dropped: [], count: edits.length }));
  assert.deepEqual(accepted.edits, [...current, op]); assert.equal(accepted.result.count, 2);
  assert.deepEqual({ p, current }, before);
});

test('all new edits save and reopen through print_sheets with spots, names, links and geometry unchanged', () => {
  const p = editablePlan(), project = {
    uuid: 'p1', areas: [{ id: 'a1', name: 'A', mosaic: { origin_um: [20, 30] } }],
    grainatlas_ui: { grains: { a1: [{ id: 'g1', number: 1, name: 'A-1', outline: [[0, 0], [2, 3]], bbox_um: [0, 0, 2, 3] }] }, spots: [{ id: 'spot1', name: 'A-1-1', grain_id: 'g1', x_um: 1, y_um: 2, acquisition_id: 'acq1' }], labels: [{ id: 'label1', text: 'A' }] },
    upbdb: { mount_id: 'mount1', project_uuid: 'p1' },
  };
  const app = { project: structuredClone(project), readOnly: false, dirty: false };
  storePrintEdits(app, p, v3Edits());
  const reopened = JSON.parse(JSON.stringify(app.project));
  assert.equal(reopened.print_sheets.version, 3);
  assert.deepEqual(readPrintEdits(reopened.print_sheets).edits, v3Edits());
  assert.deepEqual(reopened.print_sheets.anchors, collectAnchors([p]));
  delete reopened.print_sheets;
  assert.deepEqual(reopened, project);
});

import { boxSelection, cornerScale, emptyPages, fullWidthBands, grainGroups, moveBandSelection, moveSelectedGrains, pageItems, paperGrains, placeSelection, proposeLayoutEdits, sectionScale, snapBands, toggleGrainSelection, unplacedMessage, unplaceSelection } from './strip-edit.ts';

test('contract 2 section scale and remove-with-content operations validate and persist as v3', () => {
  const p = editablePlan();
  const edits = [{ op: 'scale_section', strips: [key('s1'), key('s2')], um_per_mm: 5 }, { op: 'scale_section', strips: [key('s2')], um_per_mm: null }, { op: 'remove_sheet', sheet: 1, move_content: true }];
  const stored = makePrintEdits(p, edits);
  assert.equal(stored.version, 3); assert.deepEqual(readPrintEdits(JSON.parse(JSON.stringify(stored))), stored);
  assert.equal(makePrintEdits(p, [{ op: 'remove_sheet', sheet: 1, move_content: true }]).version, 3);
  assert.equal(sectionScale(p, p.strips[0], edits), 5); assert.equal(sectionScale(p, p.strips[1], edits), 8);
  assert.deepEqual(readPrintEdits({ params: {}, edits: [{ op: 'remove_sheet', sheet: 1 }] }).edits, [{ op: 'remove_sheet', sheet: 1 }]);
  for (const e of [{ op: 'scale_section', strips: [], um_per_mm: 1 }, { op: 'scale_section', strips: [key('s1')], um_per_mm: 0 }, { op: 'scale_section', strips: [key('s1')], um_per_mm: Infinity }, { op: 'remove_sheet', sheet: 0, move_content: 'yes' }]) assert.equal(readPrintEdits({ params: {}, edits: [e] }), null);
});

test('section resizing has a positive aspect-locked scale and leaves sample scale and registered geometry unchanged', () => {
  const p = editablePlan(), before = structuredClone(p), s = p.strips[0];
  const k = cornerScale(8, [100, 40], [100, 40], 3);
  assert.equal(k, 4); assert.equal(cornerScale(8, [100, 40], [-100, -40], 0), 4);
  assert.ok(cornerScale(8, [100, 40], [-10000, -10000], 3) > 0);
  const ops = [{ op: 'scale_section', strips: [s.key], um_per_mm: k }];
  assert.equal(sectionScale(p, s, ops), 4); assert.equal(sampleScale(p, s), 8);
  const a = bandRect(s, s.bands[0], 8), b = bandRect(s, s.bands[0], sectionScale(p, s, ops));
  assert.equal(b[2] - b[0], 2 * (a[2] - a[0]));
  // A 100 µm label must represent 25 paper mm at 4 µm/mm; translating its band keeps that length.
  const bar = 100 / sectionScale(p, s, ops); assert.equal(bar, 25);
  const moved = { ...s, origin_mm: [60, 100] }; const r = bandRect(moved, moved.bands[0], k);
  assert.equal(r[2] - r[0], b[2] - b[0]); assert.deepEqual(p, before);
});

test('new-page destinations, blank page descriptors and keyboard append are explicit', () => {
  const p = editablePlan(); p.sheet_bodies.push({ body_rect_mm: [8, 40, 200, 250] }); p.locked_sheets = [2];
  assert.deepEqual(emptyPages(p), [2]);
  assert.deepEqual(pageItems(p)[2], { index: 2, label: 'Page 3', empty: true, locked: true });
  assert.equal(targetRefusal(p, 3, 0), null); assert.equal(targetRefusal(p, 4), 'Choose an existing sheet');
  assert.equal(targetRefusal(p, 3, 1), 'A new page starts at row 1');
  assert.equal(editRefusal(p, { op: 'place', strip: key('s1'), sheet: 3, row: 0, index: 0 }), null);
  assert.equal(editRefusal(p, { op: 'remove_sheet', sheet: 2, move_content: true }), 'Sheet is locked');
  assert.deepEqual(stepSlot(p, { sheet: 2, row: 0, index: 0 }, 'PageDown'), { sheet: 3, row: 0, index: 0 });
  const app = { project: { uuid: 'p' }, readOnly: false, dirty: false };
  storePrintEdits(app, p, [{ op: 'add_sheet', at: 2 }, { op: 'lock', target: { sheet: 2 }, locked: true }]);
  assert.deepEqual(readPrintEdits(JSON.parse(JSON.stringify(app.project.print_sheets))).edits, app.project.print_sheets.edits);
});

test('a multi-area gesture replays once, rejects any refused member and never mutates current state', async () => {
  const p = editablePlan(), current = [{ op: 'label', strip: key('s1'), text: 'A' }], before = structuredClone({ p, current });
  const actions = [{ op: 'scale_section', strips: [key('s1')], um_per_mm: 4 }, { op: 'move', strip: key('s1'), sheet: 1, origin_mm: [10, 80] }];
  let calls = 0;
  const proposed = await proposeLayoutEdits(p, current, actions, async list => { calls++; assert.equal(list.length, 3); return { dropped: [] }; });
  assert.equal(calls, 1); assert.deepEqual(proposed.edits, [...current, ...actions]);
  const refused = await proposeLayoutEdits(p, current, actions, async list => ({ dropped: list.length>current.length ? [{ index: 1, reason: 'Row is locked' }] : [] }));
  assert.deepEqual(refused, { refused: 'Row is locked', result: { dropped: [] } }); assert.deepEqual({ p, current }, before);
  p.strips[0].locked = true; calls = 0;
  assert.deepEqual(await proposeLayoutEdits(p, current, actions, async () => { calls++; return {}; }), { refused: 'Row is locked' }); assert.equal(calls, 0);
});

test('unplace is per area, not grain deletion, and new grains remain unknown to saved anchors', () => {
  const selection = [{ area: 'a1', grain: 'g1' }, { area: 'b1', grain: 'g1' }, { area: 'a1', grain: 'g2' }, { area: 'a1', grain: 'g1' }];
  assert.deepEqual(unplaceSelection(selection), [{ op: 'unplace_grains', area: 'a1', grains: ['g1', 'g2'] }, { op: 'unplace_grains', area: 'b1', grains: ['g1'] }]);
  assert.deepEqual(placeSelection(selection, 2)[0], { op: 'move_grains', area: 'a1', grains: ['g1', 'g2'], to: { sheet: 2 } });
  const p = editablePlan(), before = structuredClone(p); p.unplaced = [{ area: 'a1', grain: 'g1', reason: 'new' }, { area: 'a1', grain: 'g3', reason: 'removed' }];
  assert.equal(unplacedMessage(p), '1 new grain not placed yet; 1 grain unplaced');
  const saved = makePrintEdits(before, unplaceSelection(selection), p);
  assert.equal(saved.version, 3); assert.deepEqual(readPrintEdits(saved), saved);
  assert.ok(saved.anchors.every(a => a.key.area !== 'a1' || !a.grains.includes('g1')));
  assert.ok(saved.anchors.some(a => a.grains.includes('g3')), 'manually unplaced grains retain their previous anchors');
  delete p.unplaced; assert.deepEqual(p, before);
  assert.equal(readPrintEdits({ params: {}, edits: [{ op: 'unplace_grains', area: 'a1', grains: [] }] }), null);
});

test('box and modifier selection preserve area identity and never select repeated context as an owner', () => {
  const p = editablePlan(), gs = { a1: [grain('g1', [0, 0, 10, 10]), grain('g2', [20, 0, 30, 10]), grain('context', [0, 0, 5, 5])] }, before = structuredClone(p);
  const hits = boxSelection(p, 0, [0, 40, 200, 80], gs);
  assert.deepEqual(hits.bands, [key('s1'), key('s2')]);
  assert.deepEqual(hits.grains, [{ area: 'a1', grain: 'g1' }, { area: 'a1', grain: 'g2' }]);
  assert.equal(boxSelection(p, 0, [0, 0, 1, 1], gs).grains.length, 0);
  let selected = toggleGrainSelection([], hits.grains[0], false);
  selected = toggleGrainSelection(selected, { area: 'b1', grain: 'g1' }, true);
  assert.equal(selected.length, 2); selected = toggleGrainSelection(selected, hits.grains[0], true);
  assert.deepEqual(selected, [{ area: 'b1', grain: 'g1' }]); assert.deepEqual(p, before);
});

test('multi-band translations and arrow nudges preserve rigid offsets and emit one op per area', () => {
  const p = editablePlan(), before = structuredClone(p), keys = [key('s1'), key('s2')];
  const ops = moveBandSelection(p, keys, [0.5, 5]); assert.equal(ops.length, 1); assert.equal(ops[0].op, 'transform');
  assert.deepEqual(ops[0].pieces.map(piece => piece.origin_mm), [[10.5, 55], [50.5, 55]]);
  assert.deepEqual(ops[0].pieces.map(piece => [piece.scale, piece.rotation_deg]), [[1, 0], [1, 0]]);
  p.strips[1].area = 'b1'; assert.equal(moveBandSelection(p, keys, [5, 0], 2).length, 2);
  p.strips[1].area = 'a1'; assert.deepEqual(p, before);
});

test('grain arrows and multi-drag use paper coordinates, keep the selection together and group by area', () => {
  const p = editablePlan(), gs = { a1: [grain('g1', [0, 0, 10, 10]), grain('g2', [20, 0, 30, 10])] };
  const selection = [{ area: 'a1', grain: 'g1' }, { area: 'a1', grain: 'g2' }];
  const rows = paperGrains(p, gs); assert.equal(rows.length, 2);
  const moved = moveSelectedGrains(p, selection, gs, [5, 0.5], 0);
  assert.equal(moved.length, 1); assert.deepEqual(moved[0].grains, ['g1', 'g2']);
  assert.deepEqual(moved[0].to.origin_mm, [rows[0].rect[0] + 5, rows[0].rect[1] - LABEL_MM + 0.5]);
  assert.deepEqual(grainGroups(selection), [{ area: 'a1', grains: ['g1', 'g2'] }]);
});

test('snap guides align edges, centres and margins with one rigid delta; Alt bypasses them', () => {
  const p = editablePlan(), before = structuredClone(p);
  const snapped = snapBands(p, [key('s1')], [-1, 0]);
  assert.equal(snapped.delta[0], -2); assert.ok(snapped.guides.some(g => g.axis === 0 && g.at === 8));
  const centred = snapBands(p, [key('s1')], [39, 0]);
  assert.equal(centred.delta[0], 40); assert.ok(centred.guides.some(g => g.axis === 0 && g.at === 50));
  assert.deepEqual(snapBands(p, [key('s1'), key('s2')], [1.234, 3.456], 0), { delta: [1.234, 3.456], guides: [] });
  assert.deepEqual(p, before);
});

test('38 grains can become two equal full-width bands of 19 with an exact 9 mm white gap', () => {
  const ids = Array.from({ length: 38 }, (_, i) => `g${i + 1}`);
  const strips = [0, 1].map(i => strip(`wide${i}`, { sample: 'A', row: i, origin_mm: [10, 50 + i * 30], size_mm: [60, LABEL_MM + 10], bands: [{ ...band(`wide${i}`), offset_mm: 0, grains: ids.slice(i * 19, (i + 1) * 19), mosaic_rect_um: [0, 0, 120, 20] }] }));
  const p = { ...editablePlan(), strips, um_per_mm: 2, sheet_bodies: [{ body_rect_mm: [8, 40, 208, 250] }] }, before = structuredClone(p);
  const ops = fullWidthBands(p, strips.map(s => s.key), 9);
  assert.equal(ops.length, 4); const scales = ops.filter(e => e.op === 'scale_section'), moves = ops.filter(e => e.op === 'move');
  assert.deepEqual(scales.map(e => e.um_per_mm), [0.6, 0.6]);
  for (const e of scales) assert.equal(120 / e.um_per_mm, 200);
  const height = LABEL_MM + 20 / scales[0].um_per_mm;
  assert.ok(Math.abs(moves[1].origin_mm[1] - moves[0].origin_mm[1] - height - 9) < 1e-10);
  assert.deepEqual(strips.map(s => s.bands.flatMap(b => b.grains).length), [19, 19]);
  assert.equal(new Set(strips.flatMap(s => s.bands.flatMap(b => b.grains))).size, 38);
  assert.deepEqual(p, before); assert.deepEqual(fullWidthBands(p, strips.map(s => s.key), -1), []);
});

test('successive saves accept reactive anchors and retain every v1/v2/v3 action', () => {
  const p = editablePlan();
  const sequences = [
    [{ op: 'split', band: key('s1'), axis: 'x', at_um: 40 }, { op: 'join', band_a: key('s1', 1), band_b: key('s1', 2) }],
    [{ op: 'arrange' }, { op: 'transform', pieces: [{ strip: key('s1'), sheet: 0, origin_mm: [20, 80], scale: 0.5, rotation_deg: 17.5 }] }],
    [{ op: 'place', strip: key('s1'), sheet: 0, row: 1, index: 0 }, { op: 'place', strip: key('s1'), sheet: 1, row: 0, index: 1 }],
    [{ op: 'crop', band: key('s1'), mosaic_rect_um: [0, 0, 100, 80] }, { op: 'scale_sample', sample: 'A', um_per_mm: 5 }],
    [{ op: 'lock', target: { strips: [key('s1')] }, locked: true }, { op: 'rerun' }],
    [{ op: 'order_samples', samples: ['B', 'A'] }, { op: 'order_samples', samples: ['A', 'B'] }],
    [{ op: 'move_grains', area: 'a1', grains: ['g1'], to: { strip: key('s2') } }, { op: 'move_grains', area: 'a1', grains: ['g1'], to: { sheet: 1 } }],
  ];
  for (const edits of sequences) {
    const app = proxy({ project: { uuid: 'synthetic' }, readOnly: false, dirty: false });
    storePrintEdits(app, p, edits.slice(0, 1));
    const before = JSON.parse(JSON.stringify(app.project.print_sheets));
    assert.deepEqual(structuredClone(app.project.print_sheets.anchors[0]),before.anchors[0],'saved anchors stay raw and cloneable');
    // Legacy/reactive callers are still accepted at the next save boundary.
    app.project.print_sheets={...before};
    assert.throws(()=>structuredClone(app.project.print_sheets.anchors[0]),{name:'DataCloneError'});
    storePrintEdits(app, p, edits);
    const saved = JSON.parse(JSON.stringify(app.project.print_sheets));
    assert.deepEqual(readPrintEdits(saved).edits, edits);
    assert.deepEqual(saved.anchors, before.anchors);
    assert.equal(saved.version, edits.some(e => V3_OPS.has(e.op)) ? 3 : edits[0].op === 'arrange' ? 2 : undefined);
    storePrintEdits(app, p, edits.slice(0, 1)); // Undo and redo use the same persistent envelope.
    assert.deepEqual(JSON.parse(JSON.stringify(app.project.print_sheets)), before);
    storePrintEdits(app, p, edits);
    assert.deepEqual(JSON.parse(JSON.stringify(app.project.print_sheets)), saved);
  }
});

test('automatic page defaults never create a saved recipe; reset preserves deliberate display changes only',()=>{
  const plan=editablePlan();plan.params.template='strip';plan.params.spots='placed';plan.params.spot_names='full';plan.params.grain_labels=false;
  const app={project:{uuid:'invented'},readOnly:false,dirty:false};
  storePrintEdits(app,plan,[]);assert.equal(app.project.print_sheets,undefined);
  storePrintEdits(app,plan,[{op:'rerun'}]);assert.ok(app.project.print_sheets);
  storePrintEdits(app,plan,[]);assert.equal(app.project.print_sheets,undefined);
  app.project.print_sheets={version:3,um_per_mm:8,params:{...plan.params,spots:'none',spot_names:'short',grain_labels:true},edits:[]};
  storePrintEdits(app,plan,[]);
  assert.equal(app.project.print_sheets.params.spots,'none');assert.equal(app.project.print_sheets.params.spot_names,'short');assert.equal(app.project.print_sheets.params.grain_labels,true);
  assert.deepEqual(app.project.print_sheets.edits,[]);
});
