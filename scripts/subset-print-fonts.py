#!/usr/bin/env python3
"""Offline, deterministic OTF→TrueType + Unicode subset (fontTools 4.62.1).
Plex is a reserved name: modified families are renamed GrainAtlas Sans,
GrainAtlas Condensed, GrainAtlas Serif and GrainAtlas Mono.
Sources: .refs/fonts; existing DejaVu fallback remains unmodified.
"""
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools import subset
import shutil
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'crates/grainatlas-core/assets/fonts/page-items'
OUT.mkdir(parents=True, exist_ok=True)
UNICODES = list(range(0x20, 0x180)) + list(range(0x370, 0x400)) + list(range(0x2000, 0x2070)) + list(range(0x2190, 0x2300)) + [0xFFFD]
for family, new in [('Sans', 'Sans'), ('SansCondensed', 'Condensed'), ('Serif', 'Serif'), ('Mono', 'Mono')]:
    for style in ['Regular', 'Bold', 'Italic', 'BoldItalic']:
        font = TTFont(ROOT / f'.refs/fonts/IBMPlex{family}-{style}.otf', recalcTimestamp=False)
        opts = subset.Options()
        opts.recalc_timestamp = False
        opts.canonical_order = True
        sub = subset.Subsetter(options=opts)
        sub.populate(unicodes=UNICODES)
        sub.subset(font)
        glyphs = font.getGlyphSet()
        converted = {}
        for name in font.getGlyphOrder():
            pen = TTGlyphPen(glyphs)
            glyphs[name].draw(Cu2QuPen(pen, max_err=1.0, reverse_direction=True))
            converted[name] = pen.glyph()
        del font['CFF ']
        if 'VORG' in font: del font['VORG']
        font.sfntVersion = '\x00\x01\x00\x00'
        fb = FontBuilder(font=font, isTTF=True)
        fb.isTTF = True
        fb.setupGlyf(converted)
        fb.setupMaxp()
        fb.setupPost(keepGlyphNames=True)
        family_name = f'GrainAtlas {new}'
        display_style = {'BoldItalic':'Bold Italic'}.get(style, style)
        for record in font['name'].names:
            if record.nameID in [1, 2, 3, 4, 6, 16, 17]:
                value = {1:family_name,2:display_style,3:f'{family_name}-{style}-subset-1',4:f'{family_name} {display_style}',6:f'GrainAtlas{new}-{style}',16:family_name,17:display_style}[record.nameID]
                record.string = value.encode(record.getEncoding())
        font['head'].created = font['head'].modified = 2082844800
        font.save(OUT / f'GrainAtlas{new}-{style}.ttf', reorderTables=True)
shutil.copyfile(ROOT / '.refs/fonts/LICENSE.txt', OUT / 'LICENSE_PLEX.txt')
print(sum(p.stat().st_size for p in OUT.glob('*.ttf')), 'font bytes (16 faces)')
