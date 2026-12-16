"""Packs the game into Final-Mile.html, which opens with a double-click.

Run again after changing the game:  python tools/single_file.py
Browsers will not load modules from a folder on disk, so every local module is
carried inside the page as a data: address and named in the import map.
Three.js and the fonts still come from the internet.
"""
import base64
import json
import posixpath
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'Final-Mile.html'
STATIC = re.compile(r"""(\bfrom\s+|^import\s+)'(\.{1,2}/[^']+)'""", re.M)
DYNAMIC = re.compile(r'import\(`(\.{1,2}/[^`]+)`\)')


def read(path):
    return (ROOT / path).read_text(encoding='utf-8')


def named(folder, ref):
    return 'app/' + posixpath.normpath(posixpath.join(folder, ref))


def module(path):
    folder = posixpath.dirname(path)
    code = STATIC.sub(lambda m: f"{m[1]}'{named(folder, m[2])}'", read(path))
    code = DYNAMIC.sub(lambda m: f'import(`{named(folder, m[1])}`)', code)
    return 'data:text/javascript;charset=utf-8;base64,' + base64.b64encode(code.encode('utf-8')).decode('ascii')


def swap(page, old, new):
    assert page.count(old) == 1, f'index.html no longer has exactly one: {old}'
    return page.replace(old, new)


def build():
    page = read('index.html')
    found = re.search(r'<script type="importmap">(.*?)</script>', page, re.S)
    imports = json.loads(found[1])['imports']
    for path in sorted([*ROOT.glob('js/*.js'), *ROOT.glob('models/*.js'), *ROOT.glob('sounds/*.js')]):
        name = path.relative_to(ROOT).as_posix()
        imports['app/' + name] = module(name)
    page = swap(page, found[0], f'<script type="importmap">{json.dumps({"imports": imports})}</script>')
    page = swap(page, '<link rel="stylesheet" href="style.css">', f'<style>\n{read("style.css")}</style>')
    page = swap(page, '<script type="module" src="js/main.js"></script>',
                '<script type="module">import \'app/js/main.js\';</script>')
    page = swap(page, 'run it with play.bat, then reload', 'open this file in Chrome or Edge, then reload')
    OUT.write_text(page, encoding='utf-8')
    print(f'{OUT.name}: {OUT.stat().st_size / 1e6:.1f} MB, {len(imports) - 2} modules')


build()
