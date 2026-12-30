"""Rebuild score symbols from the installed Yomogi package (fonttools[woff])."""
from pathlib import Path
import json
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.ttLib import TTFont

root = Path(__file__).resolve().parents[1]
package = root / "node_modules/@fontsource/yomogi"
glyphs = {}
for file, chars in [
    ("latin-400-normal", "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghikls#-().×"),
    ("japanese-400-normal-22", "○"),
    ("japanese-400-normal-41", "△"),
    ("japanese-400-normal-16", "振"),
    ("japanese-400-normal-21", "逃"),
]:
    font = TTFont(package / f"files/yomogi-{file}.woff2")
    assert font["head"].unitsPerEm == 1000
    outlines = font.getGlyphSet()
    for char in chars:
        name = font.getBestCmap()[ord(char)]
        shape = font["glyf"][name]
        pen = SVGPathPen(outlines)
        outlines[name].draw(pen)
        glyphs[char] = [font["hmtx"][name][0], shape.xMin, shape.yMin, shape.xMax, shape.yMax, pen.getCommands()]
(root / "src/scoreGlyphs.json").write_text(json.dumps(glyphs,ensure_ascii=False,indent=2)+"\n")
(root / "public/Yomogi-LICENSE.txt").write_bytes((package / "LICENSE").read_bytes())
