import type { PrintScreen } from './print-screen';

let serial = 0;
const pages = new Map<string, { svg: string; screen: PrintScreen }>();
export function screenPage(url: string) { return pages.get(url); }
export function createScreenPage(svg: string, screen?: PrintScreen | null): string {
  if (screen && /grainatlas-(band|frame):|data-print-deferred-sheet=/.test(svg)) {
    const key = `grainatlas-page:${++serial}`; pages.set(key,{svg,screen}); return key;
  }
  return URL.createObjectURL(new Blob([svg], {type:'image/svg+xml'}));
}
export function revokeScreenPage(url: string) { if (!pages.delete(url)) URL.revokeObjectURL(url); }

