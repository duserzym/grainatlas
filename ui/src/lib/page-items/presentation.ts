import type { PageItem, FieldName } from './types';

export const fieldLabels: Record<FieldName, string> = {
  title: 'Title', sheet: 'Sheet number', sheets: 'Total sheets', sample: 'Sample',
  grains: 'Grain count', area: 'Area', scale: 'Print scale', magnification: 'Magnification',
  median: 'Median grain', imaged: 'Imaged date', printed: 'Printed date', details: 'Sample details',
  instrument: 'Instrument', detector: 'Detector', beam: 'Beam', scan: 'Scan', tiles: 'Tiles',
  tone: 'Tone', package: 'Package', total: 'Totals', registration: 'Registration file', source: 'Source file',
};

export function isRotatable(kind: string): boolean {
  return ['text', 'grainlabel', 'line', 'rect', 'group'].includes(kind);
}

export const KIND_LABELS: Record<string, string> = {
    text: 'Text',
    spotkey: 'Spot-size key',
    map: 'Mount map',
    line: 'Line',
    rect: 'Box',
    marks: 'Registration marks',
    scalebar: 'Scale bar',
    spotdot: 'Spot circle',
    grainlabel: 'Grain label',
    group: 'Group',
  };

export function humanizeItem(item: Pick<PageItem, 'id' | 'kind'>): string {
    const id = item.id.toLowerCase();
    if (id.startsWith('spotname.')) return 'Spot name';
    if (id.startsWith('spotmarker.')) return 'Spot circle';
    if (id === 'title') return 'Title';
    if (id === 'spotkey') return 'Spot-size key';
    if (id === 'map') return 'Mount map';
    if (id === 'page.number') return 'Page number';
    if (id === 'grainlabels') return 'Grain labels';
    if (id.startsWith('sample.')) return 'Sample heading';
    if (id.startsWith('details.')) return 'Sample details';
    if (id.startsWith('map.label.')) return 'Map label';
    if (id.startsWith('divider.')) return 'Divider';
    if (id.startsWith('footer.')) return 'Footer';
    if (id.startsWith('fact.')) {
      const part = id.split('.')[1] ?? '';
      const factNames: Record<string, string> = {
        instrument: 'Instrument',
        detector: 'Detector',
        beam: 'Beam',
        scan: 'Scan',
        tiles: 'Tiles',
        imaged: 'Imaged',
        print: 'Print scale',
        tone: 'Tone',
        package: 'Package',
        total: 'Totals',
      };
      if (factNames[part]) return factNames[part];
    }
    if (id.endsWith('.scalebar')) return 'Scale bar';
    if (id.endsWith('.spotdot')) return 'Spot circle';
    if (id.startsWith('grainlabel.')) return 'Grain label';
    return KIND_LABELS[item.kind] ?? 'Page item';
  }

