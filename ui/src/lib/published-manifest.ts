import type { PublishedArea } from './published-assembly.ts';
/** Only a complete published tile manifest can identify reusable decoded pixels.
 * Old bundles without it still assemble normally; a raw recipe hash is no substitute. */
export function publishedManifests<T extends PublishedArea>(areas: T[], tile: number, files: { path: string; sha256: string }[]): T[] {
  const hashes = new Map(files.map(file => [file.path, file.sha256]));
  return areas.map(area => {
    const columns = Math.ceil(area.w / tile), rows = Math.ceil(area.h / tile);
    const tileHashes = Array.from({ length: columns * rows }, (_, i) => hashes.get(`${area.path}/${area.level ?? 0}/${i % columns}_${Math.floor(i / columns)}.webp`) ?? '');
    return tileHashes.every(hash => /^[a-f0-9]{64}$/i.test(hash)) ? { ...area, tileHashes } : area;
  });
}
