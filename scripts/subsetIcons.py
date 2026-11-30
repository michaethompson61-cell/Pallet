"""
Builds public/fonts/material-symbols-outlined.woff2 with ONLY the icons this site uses.

The full Material Symbols font is ~4 MB. The subset is a few dozen KB.
Run `npm run icons` after adding an icon (it scans src/ and public/js for icon names).

Needs: pip install fonttools brotli   and   npm install (for the source font).
"""
import pathlib
import re
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCE = ROOT / 'node_modules/material-symbols/material-symbols-outlined.woff2'
TARGET = ROOT / 'public/fonts/material-symbols-outlined.woff2'
SCAN_FOLDERS = [ROOT / 'src', ROOT / 'public/js']
SCAN_SUFFIXES = {'.ejs', '.js', '.json'}

font = TTFont(SOURCE)
cmap = font.getBestCmap()
char_by_glyph = {glyph: chr(code) for code, glyph in cmap.items()}


def ligature_subtables():
    for lookup in font['GSUB'].table.LookupList.Lookup:
        for subtable in lookup.SubTable:
            subtable = getattr(subtable, 'ExtSubTable', subtable)
            if hasattr(subtable, 'ligatures'):
                yield subtable


# icon name (e.g. "local_shipping") -> glyph name of the icon drawing
icon_glyphs = {}
for subtable in ligature_subtables():
    for first_glyph, ligatures in subtable.ligatures.items():
        for ligature in ligatures:
            parts = [first_glyph, *ligature.Component]
            name = ''.join(char_by_glyph.get(part, '?') for part in parts)
            icon_glyphs[name] = ligature.LigGlyph

text = ''
declared = set()
for folder in SCAN_FOLDERS:
    for path in folder.rglob('*'):
        if path.suffix in SCAN_SUFFIXES:
            content = path.read_text(encoding='utf-8', errors='ignore')
            text += content
            declared.update(re.findall(r'material-symbols-outlined[^>]*>\s*([a-z0-9_]+)\s*<', content))

wanted = {token for token in set(re.findall(r'[a-z][a-z0-9_]*', text)) if token in icon_glyphs}
missing = sorted(name for name in declared if name not in icon_glyphs)
if missing:
    print('WARNING - not in the font:', ', '.join(missing))

wanted_glyphs = {icon_glyphs[name] for name in wanted}

for subtable in ligature_subtables():
    subtable.ligatures = {
        first: kept
        for first, ligatures in subtable.ligatures.items()
        if (kept := [lig for lig in ligatures if lig.LigGlyph in wanted_glyphs])
    }

letters = [glyph for glyph, char in char_by_glyph.items() if re.fullmatch(r'[a-z0-9_]', char)]
options = subset.Options()
options.layout_features = ['rlig', 'rclt']  # Material Symbols stores its icon ligatures under 'rlig'
options.hinting = False
options.notdef_outline = True
subsetter = subset.Subsetter(options)
subsetter.populate(glyphs=letters + sorted(wanted_glyphs))
subsetter.subset(font)

# Pin the variable axes to the defaults the design uses (Outlined, weight 400, no fill).
font = instancer.instantiateVariableFont(font, {'FILL': 0, 'GRAD': 0, 'wght': 400, 'opsz': 24})
font.flavor = 'woff2'
font.save(TARGET)
print(f'{len(wanted)} icons -> {TARGET.relative_to(ROOT)} ({TARGET.stat().st_size // 1024} KB)')
sys.exit(0)
