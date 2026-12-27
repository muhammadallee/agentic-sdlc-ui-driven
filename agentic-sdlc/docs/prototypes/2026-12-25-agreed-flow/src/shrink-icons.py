"""Run after build.mjs: keeps only the icons the page names. Needs fonttools and brotli."""
import base64, io, re
from fontTools import subset
from fontTools.ttLib import TTFont
html = open('index.html', encoding='utf8').read()
uri = max(re.findall(r'data:font/woff2;base64,[A-Za-z0-9+/=]+', html), key=len)
font = TTFont(io.BytesIO(base64.b64decode(uri.split(',')[1])))
cmap = font.getBestCmap()
chars = {cmap[ord(c)]: c for c in 'abcdefghijklmnopqrstuvwxyz0123456789_' if ord(c) in cmap}
icons = {}
for lookup in font['GSUB'].table.LookupList.Lookup:
    for table in lookup.SubTable:
        table = getattr(table, 'ExtSubTable', table)
        for first, ligatures in getattr(table, 'ligatures', {}).items():
            for lig in ligatures:
                icons[''.join(chars.get(g, '?') for g in [first, *lig.Component])] = lig.LigGlyph
words = set(re.findall(r'["\'`]([a-z][a-z0-9_]+)["\'`]', html.replace(uri, '')))
used = {icons[w] for w in words if w in icons}
options = subset.Options(layout_closure=False, flavor='woff2', layout_features=['*'])
work = subset.Subsetter(options)
work.populate(glyphs=[*chars, *used])
work.subset(font)
out = io.BytesIO(); font.flavor = 'woff2'; font.save(out)
html = html.replace(uri, 'data:font/woff2;base64,' + base64.b64encode(out.getvalue()).decode())
open('index.html', 'w', encoding='utf8', newline='\n').write(html)
print(len(used), 'icons,', len(html) // 1024, 'KB')
