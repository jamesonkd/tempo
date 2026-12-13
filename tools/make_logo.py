"""Draw the Tempo logo into site/img. Needs Pillow; run only when the logo changes.

Coordinates are on the 1024 x 1024 grid of the chosen design.
"""
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

OUT = Path(__file__).resolve().parents[1] / "site" / "img"
BACK = "#0f1014"
# Hextech gold, light to deep, running from the top left.
GOLD = [(243, 220, 166), (200, 162, 83), (143, 112, 52)]

# A path is a start point followed by line ends (x, y) and curves (cx, cy, x, y).
OUTER = [(473, 208), (512, 186, 551, 208), (754, 325), (793, 347, 793, 392), (793, 634),
         (793, 678, 754, 700), (551, 816), (512, 838, 473, 816), (270, 700),
         (231, 678, 231, 634), (231, 392), (231, 347, 270, 325)]
INNER = [(479, 263), (512, 245, 545, 263), (721, 364), (738, 374, 738, 402), (738, 621),
         (738, 649, 721, 659), (545, 760), (512, 778, 479, 760), (303, 659),
         (286, 649, 286, 621), (286, 402), (286, 374, 303, 364)]


def rounded(corners, radius=12):
    """A path through a polygon with its corners rounded off."""
    path = []
    for i, corner in enumerate(corners):
        ends = []
        for other in (corners[i - 1], corners[(i + 1) % len(corners)]):
            dx, dy = other[0] - corner[0], other[1] - corner[1]
            t = radius / (dx * dx + dy * dy) ** 0.5
            ends.append((round(corner[0] + dx * t, 1), round(corner[1] + dy * t, 1)))
        path += [ends[0], (*corner, *ends[1])]
    return path


T = [rounded([(354, 455), (539, 364), (539, 409), (354, 500)]),
     rounded([(485, 463), (670, 373), (670, 419), (485, 510)]),
     rounded([(485, 536), (539, 510), (539, 676), (485, 676)])]
# For the browser tab: heavier pieces and wider gaps, so they stay apart when tiny.
T_SMALL = [rounded([(332, 438), (522, 343), (522, 419), (332, 514)]),
           rounded([(520, 450), (698, 361), (698, 437), (556, 508), (520, 508)]),
           rounded([(470, 548), (542, 530), (542, 690), (470, 690)])]


def d(path):
    parts = ["M{} {}".format(*path[0])]
    for step in path[1:]:
        parts.append(("L{} {}" if len(step) == 2 else "Q{} {} {} {}").format(*step))
    return "".join(parts) + "Z"


def points(path, steps=16):
    out = [path[0]]
    for step in path[1:]:
        if len(step) == 2:
            out.append(step)
            continue
        (x0, y0), (cx, cy, x, y) = out[-1], step
        for n in range(1, steps + 1):
            t = n / steps
            out.append(((1 - t) ** 2 * x0 + 2 * (1 - t) * t * cx + t * t * x,
                        (1 - t) ** 2 * y0 + 2 * (1 - t) * t * cy + t * t * y))
    return out


def stops(colors):
    return "".join(f'<stop offset="{i / (len(colors) - 1):g}" stop-color="#{r:02x}{g:02x}{b:02x}"/>'
                   for i, (r, g, b) in enumerate(colors))


def shade(t):
    """The colour a fraction t of the way along the gold."""
    at = min(1, max(0, t)) * (len(GOLD) - 1)
    i = min(int(at), len(GOLD) - 2)
    return tuple(round(a + (b - a) * (at - i)) for a, b in zip(GOLD[i], GOLD[i + 1]))


def svg(view, pieces, background="", letter_color=None):
    """letter_color replaces the gold gradient on the T."""
    letters = "".join(f'<path d="{d(p)}"/>' for p in pieces)
    gradient = "" if letter_color else (
        '<linearGradient id="t" gradientUnits="userSpaceOnUse" x1="354" y1="0" x2="670" y2="0">'
        f'{stops(GOLD[:2])}</linearGradient>')
    ring = f'<linearGradient id="r" x1="0" y1="0" x2="1" y2="1">{stops(GOLD)}</linearGradient>'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}">{background}{gradient}{ring}'
            f'<path fill="url(#r)" fill-rule="evenodd" d="{d(OUTER)}{d(INNER)}"/>'
            f'<g fill="{letter_color or "url(#t)"}">{letters}</g></svg>\n')


def raster(size, crop, pieces, radius=0, oversample=4):
    """The same drawing as pixels; crop is (left, top, width) of a square on the grid."""
    big = size * oversample
    left, top, width = crop
    scale = big / width

    def mask(path):
        image = Image.new("L", (big, big), 0)
        ImageDraw.Draw(image).polygon(
            [((x - left) * scale, (y - top) * scale) for x, y in points(path)], fill=255)
        return image

    canvas = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    ImageDraw.Draw(canvas).rounded_rectangle((0, 0, big - 1, big - 1), radius * oversample, fill=BACK)
    # The ring is shaded corner to corner, the T left to right.
    span = [(x - left) * scale for x in (231, 793)], [(y - top) * scale for y in (208, 838)]
    (x0, x1), (y0, y1) = span
    diagonal = Image.new("RGB", (big, big))
    diagonal.putdata([shade(((x - x0) / (x1 - x0) + (y - y0) / (y1 - y0)) / 2)
                      for y in range(big) for x in range(big)])
    canvas.paste(diagonal, mask=ImageChops.subtract(mask(OUTER), mask(INNER)))

    across = Image.new("RGB", (big, 1))
    for px in range(big):
        across.putpixel((px, 0), shade((px / scale + left - 354) / (670 - 354) / 2))
    across = across.resize((big, big))
    for piece in pieces:
        canvas.paste(across, mask=mask(piece))
    return canvas.resize((size, size), Image.LANCZOS)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    # Header and sidebar: a faint frosted white glass center with a white T, so it stands out
    # on the dark page. Brightest at the top left, like the sheen on the page's panes.
    glass = ('<linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
             '<stop offset="0" stop-color="#fff" stop-opacity=".42"/>'
             '<stop offset=".5" stop-color="#fff" stop-opacity=".24"/>'
             '<stop offset="1" stop-color="#fff" stop-opacity=".32"/></linearGradient>'
             f'<path d="{d(OUTER)}" fill="url(#g)"/>')
    (OUT / "logo.svg").write_text(
        svg("225 190 574 644", T_SMALL, glass, letter_color="#fff"), encoding="utf-8")
    # Browser tab: a dark tile so the pale ring shows on light tab bars too.
    tile = f'<rect x="196" y="196" width="632" height="632" rx="130" fill="{BACK}"/>'
    (OUT / "favicon.svg").write_text(svg("196 196 632 632", T_SMALL, tile), encoding="utf-8")
    raster(32, (196, 196, 632), T_SMALL, radius=7).save(OUT / "favicon-32.png")
    # iPhone and iPad home screen: opaque and square; iOS rounds the corners itself.
    raster(180, (132, 132, 760), T).convert("RGB").save(OUT / "apple-touch-icon.png")


if __name__ == "__main__":
    main()
