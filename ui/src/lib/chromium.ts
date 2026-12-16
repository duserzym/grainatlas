// Chromium (Teledyne Photon Machines) laser: reading and writing `.lase` session files and
// registering the mount to the laser stage from two or more reference points.
//
// A `.lase` file is an INI-style session: `[Scans]` holds `Header=` and one `ScanN=` line
// per scan (`Spot,"name",1,0,1,"x,y,z","<preablation>","<ablation>","<data>"`, stage in µm),
// and the other sections hold gas, events and laser settings. Files are Windows-1252 with
// CRLF line ends. grainatlas writes a copy of the lab's own file with only `[Scans]`
// replaced, so every other setting stays exactly as the lab saved it.
//
// Registration maps SEM stage µm (every area's mosaic maps to the SEM stage, so one
// registration covers the whole mount) to the laser stage by a similarity transform:
// rotation, translation and scale. Both frames are in µm, so the scale must come out near
// 1, which checks the readings. A mirror between the two stages cannot be fitted from two
// points; it is a setting (fixed for an instrument pair), suggested when three or more
// points fit clearly better the other way.

export interface LaseScan {
  index: number;
  type: string;
  name: string;
  x: number;
  y: number;
  z: number;
  vertices: [number, number, number][];
  /** The scan line's fields after the vertex list (preablation, ablation, data), as written. */
  tail: string;
}

export interface LaseFile {
  /** The whole file as text (decoded from Windows-1252). */
  text: string;
  header: string;
  scans: LaseScan[];
  /** System type and Chromium version, when the file says. */
  system: string;
}

// ---- Windows-1252 ------------------------------------------------------------------------

const CP1252_HIGH = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ';
const toByte = new Map<string, number>([...CP1252_HIGH].map((c, i) => [c, 0x80 + i]));

export function decodeCp1252(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b >= 0x80 && b < 0xa0 ? CP1252_HIGH[b - 0x80] : String.fromCharCode(b);
  return s;
}

/** Characters outside Windows-1252 become '?'. */
export function encodeCp1252(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  let n = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    out[n++] = c < 0x80 || (c >= 0xa0 && c <= 0xff) ? c : toByte.get(ch) ?? 0x3f;
  }
  return out.slice(0, n);
}

// ---- reading -----------------------------------------------------------------------------

/** Splits a scan line on commas outside double quotes; quotes stay on the fields. */
function splitFields(line: string): string[] {
  const out: string[] = [];
  let cur = '', quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    if (ch === ',' && !quoted) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}
const unquote = (s: string) => s.replace(/^"|"$/g, '');

export function parseLase(text: string): LaseFile {
  const lines = text.split(/\r\n|\n|\r/);
  let section = '', header = '', type = '', version = '';
  const scans: LaseScan[] = [];
  for (const line of lines) {
    const sec = /^\[(.*)\]\s*$/.exec(line);
    if (sec) { section = sec[1]; continue; }
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq), value = line.slice(eq + 1);
    if (section === 'SystemInfo' && key === 'SystemType') type = value;
    if (section === 'SystemInfo' && key === 'Version') version = value;
    if (section !== 'Scans') continue;
    if (key === 'Header') { header = value; continue; }
    const m = /^Scan(\d+)$/.exec(key);
    if (!m) continue;
    const f = splitFields(value);
    if (f.length < 6) throw new Error(`${key} in [Scans] has ${f.length} fields; a Chromium scan line has at least 6.`);
    const vertices = unquote(f[5]).split(';').filter(Boolean).map((v) => {
      const [x, y, z] = v.split(',').map(Number);
      return [x, y, z] as [number, number, number];
    });
    if (!vertices.length || vertices.some((v) => v.some((n) => !Number.isFinite(n)))) throw new Error(`${key} in [Scans] has no readable x, y, z.`);
    scans.push({ index: Number(m[1]), type: f[0], name: unquote(f[1]), x: vertices[0][0], y: vertices[0][1], z: vertices[0][2], vertices, tail: f.slice(6).join(',') });
  }
  if (!header) throw new Error('This file has no [Scans] header. Save a .lase file from Chromium with at least one spot.');
  scans.sort((a, b) => a.index - b.index);
  return { text, header, scans, system: [type, version].filter(Boolean).join(' ') };
}

// ---- writing -----------------------------------------------------------------------------

export interface LaseSpot { name: string; x: number; y: number; z: number; diameter_um: number | null }

/** Sets `Laser.SpotSize=<d>µm Circle` in a settings field, keeping the template's shape word. */
export function withSpotSize(settings: string, diameter: number | null): string {
  if (diameter == null) return settings;
  const d = Number.isInteger(diameter) ? String(diameter) : diameter.toFixed(1);
  return settings.replace(/(Laser\.SpotSize=)\d+(?:\.\d+)?µm/g, `$1${d}µm`);
}

/**
 * The template's file with `[Scans]` holding one spot line per spot. Preablation, ablation
 * and data fields come from the template's first spot scan; only positions, names and
 * (when asked) the spot size change. Every other section stays as it was.
 */
export function writeLase(template: LaseFile, spots: LaseSpot[], setSpotSize: boolean): string {
  const model = template.scans.find((s) => s.type === 'Spot') ?? template.scans[0];
  if (!model) throw new Error('The Chromium file has no spot to copy the laser settings from. Save one with at least one spot.');
  const tail = splitFields(model.tail);
  const nl = template.text.includes('\r\n') ? '\r\n' : '\n';
  const scanLines = spots.map((s, i) => {
    const fields = tail.map((f) => (setSpotSize && /Laser\.SpotSize=/.test(f) ? withSpotSize(f, s.diameter_um) : f));
    const name = s.name.replace(/"/g, "'");
    return `Scan${i}=Spot,"${name}",1,0,1,"${s.x.toFixed(2)},${s.y.toFixed(2)},${s.z.toFixed(2)}",${fields.join(',')}`;
  });
  const block = ['[Scans]', `Header=${template.header}`, ...scanLines];
  const lines = template.text.split(/\r\n|\n|\r/);
  const start = lines.findIndex((l) => /^\[Scans\]\s*$/.test(l));
  let end = start + 1;
  while (end < lines.length && !/^\[.*\]\s*$/.test(lines[end])) end++;
  // Keep a trailing blank line only where the template had one.
  const kept = lines.slice(start + 1, end).filter((l) => l.trim() === '').length && end < lines.length ? [''] : [];
  return [...lines.slice(0, start), ...block, ...kept, ...lines.slice(end)].join(nl);
}

// ---- registration ------------------------------------------------------------------------

export interface Similarity {
  /** laser = [a·x − b·y + tx, b·x + a·y + ty] after the optional x flip of the SEM point. */
  a: number; b: number; tx: number; ty: number;
  flipX: boolean;
  scale: number;
  rotation_deg: number;
  residuals: number[];
  rms: number;
  max: number;
  n: number;
}

export const SCALE_WARN = 0.002;
export const RESIDUAL_WARN_UM = 10;

/** Least-squares similarity (rotation, translation, scale) from SEM µm to laser µm. */
export function fitSimilarity(sem: [number, number][], laser: [number, number][], flipX: boolean): Similarity | null {
  const n = Math.min(sem.length, laser.length);
  if (n < 2) return null;
  const p = sem.slice(0, n).map(([x, y]) => [flipX ? -x : x, y] as [number, number]);
  const q = laser.slice(0, n);
  const mean = (v: [number, number][]) => [v.reduce((s, a) => s + a[0], 0) / n, v.reduce((s, a) => s + a[1], 0) / n];
  const [px, py] = mean(p), [qx, qy] = mean(q);
  // Complex least squares: q' = c·p', c = Σ conj(p')·q' / Σ|p'|².
  let re = 0, im = 0, norm = 0;
  for (let i = 0; i < n; i++) {
    const ux = p[i][0] - px, uy = p[i][1] - py, vx = q[i][0] - qx, vy = q[i][1] - qy;
    re += ux * vx + uy * vy;
    im += ux * vy - uy * vx;
    norm += ux * ux + uy * uy;
  }
  if (norm < 1e-6) return null;
  const a = re / norm, b = im / norm;
  const tx = qx - (a * px - b * py), ty = qy - (b * px + a * py);
  const residuals = p.map(([x, y], i) => Math.hypot(a * x - b * y + tx - q[i][0], b * x + a * y + ty - q[i][1]));
  return {
    a, b, tx, ty, flipX, n,
    scale: Math.hypot(a, b),
    rotation_deg: (Math.atan2(b, a) * 180) / Math.PI,
    residuals,
    rms: Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / n),
    max: Math.max(...residuals),
  };
}

export function applySimilarity(t: Similarity, x: number, y: number): [number, number] {
  const u = t.flipX ? -x : x;
  return [t.a * u - t.b * y + t.tx, t.b * u + t.a * y + t.ty];
}

/** With three or more points: true when the other mirror setting fits clearly better. */
export function otherMirrorFitsBetter(sem: [number, number][], laser: [number, number][], flipX: boolean): boolean {
  if (Math.min(sem.length, laser.length) < 3) return false;
  const now = fitSimilarity(sem, laser, flipX), other = fitSimilarity(sem, laser, !flipX);
  if (!now || !other) return false;
  return other.rms < now.rms / 3 && Math.abs(other.scale - 1) < Math.abs(now.scale - 1) + 0.01;
}

/** Focus for a point: a plane through three or more references (tilted mounts), else their mean. */
export function focusModel(points: { x: number; y: number; z: number }[]): (x: number, y: number) => number {
  const n = points.length;
  if (!n) return () => 0;
  const mz = points.reduce((s, p) => s + p.z, 0) / n;
  if (n < 3) return () => mz;
  const mx = points.reduce((s, p) => s + p.x, 0) / n, my = points.reduce((s, p) => s + p.y, 0) / n;
  let sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0;
  for (const p of points) {
    const x = p.x - mx, y = p.y - my, z = p.z - mz;
    sxx += x * x; sxy += x * y; syy += y * y; sxz += x * z; syz += y * z;
  }
  const det = sxx * syy - sxy * sxy;
  if (Math.abs(det) <= 1e-9 * Math.max(sxx * syy, 1e-300)) return () => mz;
  const gx = (sxz * syy - syz * sxy) / det, gy = (syz * sxx - sxz * sxy) / det;
  return (x, y) => mz + gx * (x - mx) + gy * (y - my);
}

// ---- the mount's registration and export -----------------------------------------------

/** A reference point: a grain's centre, a grain's tip (a fixed point) or a spot, in one area of the mount. */
export interface ChromiumRef { kind: 'grain' | 'spot' | 'tip'; id: string; area_id: string; label: string; x_um?: number; y_um?: number }

/** What is kept per project on this computer. */
export interface ChromiumState {
  refs: ChromiumRef[];
  /** Index into the loaded file's scans for each reference; -1 = not read yet. */
  matches: number[];
  fileName: string;
  fileText: string;
}

export interface RefRow {
  ref: ChromiumRef;
  /** SEM stage µm, null when the grain or spot is gone or the area has no stage positions. */
  sem: [number, number] | null;
  scan: LaseScan | null;
  /** Laser position predicted by the fit (from the other references when this one is unread). */
  predicted: [number, number] | null;
  /** Distance between the reading and the fit, µm. */
  miss: number | null;
}

export interface Registration {
  rows: RefRow[];
  fit: Similarity | null;
  /** Points used in the fit. */
  used: number;
  suggestFlip: boolean;
  focus: (x: number, y: number) => number;
  focusLabel: string;
}

export function register(refs: RefRow[], flipX: boolean): Registration {
  const pairs = refs.filter((r) => r.sem && r.scan);
  const sem = pairs.map((r) => r.sem!), laser = pairs.map((r) => [r.scan!.x, r.scan!.y] as [number, number]);
  const fit = fitSimilarity(sem, laser, flipX);
  const rows = refs.map((r) => {
    const predicted = fit && r.sem ? applySimilarity(fit, ...r.sem) : null;
    const miss = predicted && r.scan && pairs.length > 2 ? Math.hypot(predicted[0] - r.scan.x, predicted[1] - r.scan.y) : null;
    return { ...r, predicted, miss };
  });
  const zs = pairs.map((r) => ({ x: r.scan!.x, y: r.scan!.y, z: r.scan!.z }));
  const flat = zs.every((p) => Math.abs(p.z - (zs[0]?.z ?? 0)) < 0.005);
  return {
    rows, fit, used: pairs.length,
    suggestFlip: otherMirrorFitsBetter(sem, laser, flipX),
    focus: focusModel(zs),
    focusLabel: !zs.length ? '' : flat ? `focus ${zs[0].z.toFixed(2)} µm from the references` : zs.length >= 3 ? 'focus from a plane through the references (tilted mount)' : 'focus: mean of the two references',
  };
}

export interface ExportSpot { name: string; kind: string; sem: [number, number] | null; diameter_um: number | null }

/** Spots in the laser frame; lines, rasters and spots without SEM stage positions are left out and counted. */
export function laserSpots(spots: ExportSpot[], reg: Registration): { rows: LaseSpot[]; lines: number; noStage: number } {
  const rows: LaseSpot[] = [];
  let lines = 0, noStage = 0;
  if (!reg.fit) return { rows, lines, noStage };
  for (const s of spots) {
    if (s.kind !== 'spot') { lines++; continue; }
    if (!s.sem) { noStage++; continue; }
    const [x, y] = applySimilarity(reg.fit, ...s.sem);
    rows.push({ name: s.name, x, y, z: reg.focus(x, y), diameter_um: s.diameter_um });
  }
  return { rows, lines, noStage };
}

/** A reference marked on the canvas. */
export interface RefMark { area_id: string; x: number; y: number; label: string }
