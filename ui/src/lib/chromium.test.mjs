import test from 'node:test';
import assert from 'node:assert/strict';
import { applySimilarity, decodeCp1252, encodeCp1252, fitSimilarity, focusModel, otherMirrorFitsBetter, parseLase, withSpotSize, writeLase } from './chromium.ts';

// A synthetic session in the layout Chromium 2.4 writes (no lab data).
const pre = 'Dosage=1;DwellTime=1.00;Laser.Output=100.00;ShotCount=100;Laser.SpotSize=20µm Circle;Laser.SpotRotation=0.00;ZDepth=0.00';
const abl = 'Dosage=0;DwellTime=1.00;Laser.Output=30.00;ShotCount=100;Laser.SpotSize=20µm Circle;Laser.SpotRotation=0.00;ZDepth=0.00';
const scan = (i, name, x, y, z) => `Scan${i}=Spot,"${name}",1,0,1,"${x},${y},${z}","${pre}","${abl}","ExpectedLaseTime=10.0;ScanLength=0.0"`;
const template = [
  '[Scans]',
  'Header=Scan Type,Description,Selected,Lock Edit,Vertex Count,Vertex List,Preablation Settings,Ablation Settings,Data',
  scan(0, 'Spot 1', '43520.00', '68160.00', '29945.10'),
  scan(1, 'Spot 2', '40800.00', '46240.00', '29950.00'),
  '[GasControl:Bypass]',
  'Valve0=0',
  'FlowController0.End=0.8',
  '[SystemInfo]',
  'SystemType=Excite',
  'SerialNumber=000000',
  'Version=2.4.0.0',
  '',
].join('\r\n');
const bytes = encodeCp1252(template);

test('Windows-1252 round-trips every byte, µ as 0xB5', () => {
  const all = Uint8Array.from({ length: 256 }, (_, i) => i);
  assert.deepEqual(encodeCp1252(decodeCp1252(all)), all);
  assert.ok(bytes.includes(0xb5));
  assert.equal(decodeCp1252(bytes), template);
  assert.deepEqual([...encodeCp1252('a€ζ')], [0x61, 0x80, 0x3f]);
});

test('scans are read with name, stage position in µm and focus', () => {
  const f = parseLase(decodeCp1252(bytes));
  assert.equal(f.scans.length, 2);
  assert.deepEqual(f.scans.map((s) => [s.name, s.x, s.y, s.z]), [['Spot 1', 43520, 68160, 29945.1], ['Spot 2', 40800, 46240, 29950]]);
  assert.equal(f.system, 'Excite 2.4.0.0');
  assert.throws(() => parseLase('[SystemInfo]\r\nVersion=1'), /no \[Scans\] header/);
});

test('writing replaces only [Scans]; every other line stays byte for byte', () => {
  const f = parseLase(template);
  const out = writeLase(f, [
    { name: 'Z1_1', x: 41234.567, y: 50000, z: 29947.25, diameter_um: 25 },
    { name: 'Z1_2 "b"', x: 41300, y: 50100.004, z: 29947.25, diameter_um: null },
  ], true);
  const lines = out.split('\r\n');
  assert.ok(!/[^\r]\n/.test(out), 'CRLF only');
  assert.deepEqual(lines.slice(0, 2), template.split('\r\n').slice(0, 2));
  assert.equal(lines[2], `Scan0=Spot,"Z1_1",1,0,1,"41234.57,50000.00,29947.25","${pre.replace('20µm', '25µm')}","${abl.replace('20µm', '25µm')}","ExpectedLaseTime=10.0;ScanLength=0.0"`);
  assert.equal(lines[3], `Scan1=Spot,"Z1_2 'b'",1,0,1,"41300.00,50100.00,29947.25","${pre}","${abl}","ExpectedLaseTime=10.0;ScanLength=0.0"`);
  assert.equal(lines.slice(4).join('\r\n'), template.split('\r\n').slice(4).join('\r\n'));
  // Read back as Chromium would.
  const back = parseLase(out);
  assert.deepEqual(back.scans.map((s) => s.name), ['Z1_1', "Z1_2 'b'"]);
  assert.equal(writeLase(f, [{ name: 'a', x: 1, y: 2, z: 3, diameter_um: 25 }], false).includes('25µm'), false, 'template size kept when asked');
});

test('the spot size keeps the template shape and accepts decimals', () => {
  assert.equal(withSpotSize('Laser.SpotSize=20µm Circle;X=1', 35), 'Laser.SpotSize=35µm Circle;X=1');
  assert.equal(withSpotSize('Laser.SpotSize=20µm Square', 12.5), 'Laser.SpotSize=12.5µm Square');
  assert.equal(withSpotSize('Laser.SpotSize=20µm Circle', null), 'Laser.SpotSize=20µm Circle');
});

// SEM points and the same points on a laser stage rotated by 37°, shifted, x mirrored.
const sem = [[-12000, 3000], [9000, -8000], [8000, 9000], [-3000, -9500]];
const turn = (flip, deg, tx, ty) => ([x, y]) => {
  const r = (deg * Math.PI) / 180, u = flip ? -x : x;
  return [Math.cos(r) * u - Math.sin(r) * y + tx, Math.sin(r) * u + Math.cos(r) * y + ty];
};

test('two points fix rotation and offset exactly at any mount rotation; scale reads 1', () => {
  for (const deg of [0, 37, 179, -123]) {
    const laser = sem.map(turn(false, deg, 45000, 52000));
    const t = fitSimilarity(sem.slice(0, 2), laser.slice(0, 2), false);
    assert.ok(Math.abs(t.scale - 1) < 1e-12);
    assert.ok(Math.abs(((t.rotation_deg - deg + 540) % 360) - 180) < 1e-9);
    // The other two are predicted to well under a micrometre.
    for (const i of [2, 3]) {
      const [x, y] = applySimilarity(t, ...sem[i]);
      assert.ok(Math.hypot(x - laser[i][0], y - laser[i][1]) < 1e-6);
    }
  }
});

test('a mis-clicked point shows in the scale with two points and in the residuals with three', () => {
  const laser = sem.map(turn(false, 20, 45000, 52000));
  laser[1] = [laser[1][0] + 60, laser[1][1]];
  const two = fitSimilarity(sem.slice(0, 2), laser.slice(0, 2), false);
  assert.ok(Math.abs(two.scale - 1) > 0.001);
  const three = fitSimilarity(sem.slice(0, 3), laser.slice(0, 3), false);
  assert.ok(three.max > 20);
});

test('a mirrored stage is found with three points and fits exactly once flipped', () => {
  const laser = sem.map(turn(true, 90, 45000, 52000));
  assert.equal(otherMirrorFitsBetter(sem.slice(0, 2), laser.slice(0, 2), false), false, 'two points cannot tell');
  assert.equal(otherMirrorFitsBetter(sem, laser, false), true);
  const t = fitSimilarity(sem, laser, true);
  assert.ok(t.max < 1e-6 && Math.abs(t.scale - 1) < 1e-12);
  assert.equal(otherMirrorFitsBetter(sem, laser, true), false);
});

test('focus follows a tilted mount with three points and is the mean with fewer', () => {
  const plane = (x, y) => 29900 + 0.001 * x - 0.002 * y;
  const pts = [[40000, 50000], [46000, 50000], [43000, 60000]].map(([x, y]) => ({ x, y, z: plane(x, y) }));
  const z = focusModel(pts);
  assert.ok(Math.abs(z(44000, 55000) - plane(44000, 55000)) < 1e-6);
  assert.equal(focusModel(pts.slice(0, 2))(0, 0), (pts[0].z + pts[1].z) / 2);
});

test('the registration predicts unread references and lists every spot in the laser frame', async () => {
  const { register, laserSpots } = await import('./chromium.ts');
  const to = turn(false, 33, 45000, 52000);
  const scanAt = (i) => { const [x, y] = to(sem[i]); return { index: i, type: 'Spot', name: `Spot ${i + 1}`, x, y, z: 29945.1, vertices: [[x, y, 29945.1]], tail: '' }; };
  const ref = (i) => ({ kind: 'grain', id: `g${i}`, area_id: 'a', label: `grain ${i}` });
  const rows = [0, 1, 2].map((i) => ({ ref: ref(i), sem: sem[i], scan: i < 2 ? scanAt(i) : null, predicted: null, miss: null }));
  const reg = register(rows, false);
  assert.equal(reg.used, 2);
  const want = to(sem[2]);
  assert.ok(Math.hypot(reg.rows[2].predicted[0] - want[0], reg.rows[2].predicted[1] - want[1]) < 1e-6, 'drive-to position for the third');
  assert.equal(reg.rows[0].miss, null, 'no miss with two points: they fit exactly');
  assert.match(reg.focusLabel, /29945\.10/);
  const out = laserSpots([
    { name: 's1', kind: 'spot', sem: sem[3], diameter_um: 25 },
    { name: 'l1', kind: 'line', sem: sem[3], diameter_um: 25 },
    { name: 's2', kind: 'spot', sem: null, diameter_um: 25 },
  ], reg);
  assert.equal(out.rows.length, 1);
  assert.deepEqual([out.lines, out.noStage], [1, 1]);
  const w3 = to(sem[3]);
  assert.ok(Math.hypot(out.rows[0].x - w3[0], out.rows[0].y - w3[1]) < 1e-6);
  assert.equal(out.rows[0].z, 29945.1);
  // A third reading that misses by 30 µm shows on its row.
  const off = scanAt(2); off.x += 30;
  const r3 = register(rows.map((r, i) => (i === 2 ? { ...r, scan: off } : r)), false);
  assert.ok(r3.rows.some((r) => r.miss > 10));
});
