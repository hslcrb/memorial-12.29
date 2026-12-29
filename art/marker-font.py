"""Subset Nanum Myeongjo to the words on the sign. Requires fonttools and brotli."""
from hashlib import sha256
from pathlib import Path
from re import findall
from subprocess import run

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.cache' / 'marker'
CACHE.mkdir(parents=True, exist_ok=True)
BASE = 'https://raw.githubusercontent.com/google/fonts/main/ofl/nanummyeongjo/'
sources = {
    'NanumMyeongjo-Regular.ttf': '7ed9e8653a8ed04285d51dc343ffea6eb3d9c73afc27383ea8929ee4ffd03205',
    'NanumMyeongjo-Bold.ttf': 'bc9ed8e60d93fe6db054b8fb988481b625f2eef8cb2317ad0e9834681b8fe3f3',
    'OFL.txt': '8eb1c1019fe7fe6d0b6e7d7bbbba1d9cbdd969d8c5f26455708f6cfb8a77284c',
}
source = (ROOT / 'src/marker-copy.ts').read_text()
regular = {c for c in source if c.isprintable() and (ord(c) > 127 or c in ' .0123456789')}
# Only these three passages are printed in bold on both surfaces.
headings = findall(r'const (?:title|remembrance|localizer) = "([^"]+)"', source)
if len(headings) != 3:
    raise ValueError('Check marker title, localizer and remembrance text before subsetting')
bold = set(''.join(headings))
for name, digest in sources.items():
    src = CACHE / name
    if not src.is_file():
        run(['curl', '-fsSL', '--retry', '2', BASE+name, '-o', str(src)], check=True)
    if sha256(src.read_bytes()).hexdigest() != digest:
        raise ValueError(f'Check upstream font and licence for {name}')
    if name == 'OFL.txt':
        lines = [line.rstrip() for line in src.read_text().splitlines()]
        (ROOT/'public/marker-font-license.txt').write_text('\n'.join(lines)+'\n')
        continue
    weight = src.stem.split('-')[1]
    chars = bold if weight == 'Bold' else regular
    font = TTFont(src, recalcTimestamp=False)
    missing = chars - {chr(c) for c in font.getBestCmap()}
    if missing:
        raise ValueError(f'Missing glyphs in {weight}: {missing}')
    options = subset.Options()
    options.hinting = False
    options.name_IDs = ['*']
    options.name_languages = ['*']
    cut = subset.Subsetter(options)
    cut.populate(text=''.join(sorted(chars)))
    cut.subset(font)
    # Derivatives may not bear the OFL reserved original family name.
    family = 'Tide Marker'
    rename = {1:family, 2:weight, 3:'1.0;TideMarker-'+weight, 4:family+' '+weight,
              6:'TideMarker-'+weight, 16:family, 17:weight, 20:'TideMarker-'+weight}
    for item in font['name'].names:
        if item.nameID in rename:
            item.string = rename[item.nameID].encode(item.getEncoding())
    font.flavor='woff2'
    out = ROOT / 'public' / ('marker-'+weight.lower()+'.woff2')
    font.save(out)
    print(weight,len(chars),'characters',out.stat().st_size,'bytes')
