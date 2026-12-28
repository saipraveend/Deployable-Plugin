#!/usr/bin/env python3
"""Draws the coin's two faces as height maps and writes src/faces.h. Needs numpy and Pillow.
   Run it only to change the artwork: python3 tools/faces.py"""
import math, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

N = 256          # height map size, as the firmware expects it
K = 4            # drawn larger, then reduced
M = N * K
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"
P = lambda u, v: ((u + 1) * M / 2, (v + 1) * M / 2)   # -1..1 across the coin to pixels


def spline(pts, n=24):
    """A closed Catmull-Rom curve through the points."""
    out = []
    for i in range(len(pts)):
        p0, p1, p2, p3 = (np.array(pts[(i + k) % len(pts)], float) for k in (-1, 0, 1, 2))
        for t in np.linspace(0, 1, n, endpoint=False):
            out.append(tuple(.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t ** 3)))
    return out


def blur(img, r):
    return np.asarray(img.filter(ImageFilter.GaussianBlur(r * M)), float) / 255


def dome(img, r=.05):
    """A flat shape becomes a rounded relief."""
    m = np.asarray(img, float) / 255
    return m * sum(blur(img, r * k) for k in (.12, .35, 1)) / 3


def layer():
    im = Image.new("L", (M, M), 0)
    return im, ImageDraw.Draw(im)


def ring_text(word, radius, size, centre, step):
    """Letters round the rim, upright at the top (centre -90) or the bottom (90)."""
    im = Image.new("L", (M, M), 0)
    f = ImageFont.truetype(FONT, int(size * M))
    bottom = centre > 0
    for i, c in enumerate(word):
        a = math.radians(centre + (i - (len(word) - 1) / 2) * step * (-1 if bottom else 1))
        g = Image.new("L", (int(size * M * 2),) * 2, 0)
        ImageDraw.Draw(g).text((g.width / 2, g.height / 2), c, 255, font=f, anchor="mm")
        g = g.rotate(-math.degrees(a) - 90 + (180 if bottom else 0), Image.BICUBIC)
        x, y = P(radius * math.cos(a), radius * math.sin(a))
        im.paste(255, (int(x - g.width / 2), int(y - g.height / 2)), g)
    return im


def blank():
    v, u = np.mgrid[0:M, 0:M] / (M / 2) - 1 + 1 / M
    r = np.hypot(u, v)
    s = lambda a, b: np.clip((r - a) / (b - a), 0, 1) ** 2 * (3 - 2 * np.clip((r - a) / (b - a), 0, 1))
    h = .62 * s(.905, .935) - .25 * s(.975, 1.0)
    beads, d = layer()
    for i in range(72):
        x, y = P(.872 * math.cos(i * math.tau / 72), .872 * math.sin(i * math.tau / 72))
        d.ellipse([x - .015 * M / 2, y - .015 * M / 2, x + .015 * M / 2, y + .015 * M / 2], fill=255)
    return h + .35 * blur(beads, .0015)


def heads():
    h = blank()
    im, d = layer()                      # a head in profile, looking left
    face = [(-.02, -.56), (-.20, -.50), (-.285, -.37), (-.30, -.26), (-.315, -.20), (-.40, -.045), (-.385, -.015),
            (-.325, .005), (-.345, .055), (-.325, .085), (-.345, .125), (-.305, .165), (-.31, .235), (-.25, .285),
            (-.13, .27), (-.06, .30), (-.05, .40), (-.13, .50), (.02, .56), (.22, .52), (.36, .44), (.27, .34),
            (.235, .20), (.27, .06), (.345, -.08), (.36, -.25), (.29, -.42), (.15, -.53)]
    d.polygon([P(*p) for p in spline(face)], fill=255)
    h = h + .62 * dome(im, .06)
    hair, d = layer()
    cap = [(-.06, -.60), (-.23, -.53), (-.305, -.40), (-.24, -.36), (-.15, -.33), (-.09, -.22), (-.045, -.12), (.02, -.12),
           (.05, -.02), (.10, .09), (.20, .16), (.30, .10), (.385, -.06), (.405, -.25), (.33, -.45), (.17, -.575)]
    d.polygon([P(*p) for p in spline(cap)], fill=255)
    h = h + .22 * dome(hair, .03)
    locks, d = layer()                   # strands of hair, following the skull
    for k in range(9):                   # combed back from the forehead to the nape
        c = -.62 + k * .075
        pts = [P(-.20 + .60 * t, c + .16 * t + .34 * t * t + .012 * math.sin(9 * t + k)) for t in np.linspace(-.1, 1, 40)]
        d.line(pts, fill=255, width=int(.007 * M), joint="curve")
    m = np.asarray(hair, float) / 255
    h = h - .16 * blur(locks, .002) * m
    leaf, d = layer()                    # a laurel band
    for k in range(9):
        a = math.radians(203 + k * 17.5)
        x, y = .045 + .335 * math.cos(a), -.20 + .285 * math.sin(a)
        for side in (-1, 1):
            t = a + math.pi / 2 + side * .55
            tip = (x + .125 * math.cos(t), y + .125 * math.sin(t))
            mid = ((x + tip[0]) / 2, (y + tip[1]) / 2)
            n = (-math.sin(t) * .03, math.cos(t) * .03)
            d.polygon([P(*p) for p in spline([(x, y), (mid[0] + n[0], mid[1] + n[1]), tip, (mid[0] - n[0], mid[1] - n[1])], 10)], fill=255)
    h = h + .30 * dome(leaf, .012)
    cut, d = layer()                     # eye, brow, nostril, mouth, ear
    d.line([P(*p) for p in [(-.285, -.165), (-.24, -.195), (-.175, -.175)]], fill=255, width=int(.012 * M), joint="curve")
    d.ellipse([*P(-.262, -.145), *P(-.212, -.10)], fill=220)
    d.line([P(*p) for p in [(-.335, .083), (-.255, .095)]], fill=255, width=int(.009 * M))
    d.ellipse([*P(-.335, -.03), *P(-.305, -.005)], fill=200)
    d.arc([*P(.05, -.13), *P(.16, .05)], 130, 400, fill=255, width=int(.011 * M))
    h = h - .22 * blur(cut, .004)
    return h + .42 * blur(ring_text("HEADS", .725, .075, -90, 14.5), .0022)


def tails():
    h = blank()
    pins, d = layer()                    # a chip with its pins
    w = .335
    for k in range(6):
        c = (k - 2.5) * .105
        for s in (-1, 1):
            for a, b in (((c - .026, s * w), (c + .026, s * (w + .13))), ((s * w, c - .026), (s * (w + .13), c + .026))):
                (x0, y0), (x1, y1) = P(*a), P(*b)
                d.rounded_rectangle([min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)], .006 * M, fill=255)
    h = h + .34 * blur(pins, .003)
    body, d = layer()
    d.rounded_rectangle([*P(-w, -w), *P(w, w)], .02 * M, fill=255)
    h = h * (1 - np.asarray(body, float) / 255) + .52 * blur(body, .004)
    cut, d = layer()
    d.rounded_rectangle([*P(-.265, -.265), *P(.265, .265)], .012 * M, outline=255, width=int(.006 * M))
    d.ellipse([*P(-.225, -.225), *P(-.165, -.165)], fill=255)
    h = h - .16 * blur(cut, .003)
    one, d = layer()
    d.text(P(0, .015), "1", 255, font=ImageFont.truetype(FONT, int(.20 * M)), anchor="mm")
    h = h + .34 * dome(one, .012)
    return h + .42 * blur(ring_text("TAILS", .725, .075, -90, 14.5), .0022)


def out(h):
    h = np.asarray(Image.fromarray(h.astype("float32")).resize((N, N), Image.BOX))
    return np.clip(h * 200 + 40, 0, 255).astype("uint8")


if __name__ == "__main__":
    here = os.path.dirname(os.path.abspath(__file__))
    faces = {"heads": out(heads()), "tails": out(tails())}
    with open(os.path.join(here, "..", "src", "faces.h"), "w") as f:
        f.write("/* The coin's faces as height maps, 0 low to 255 high. Made by tools/faces.py. */\n#define FACE_N %d\n" % N)
        for name, a in faces.items():
            f.write("static const uint8_t %s[FACE_N][FACE_N] = {\n" % name)
            for row in a:
                f.write("{" + ",".join(map(str, row)) + "},\n")
            f.write("};\n")
    if len(sys.argv) > 1:                # a lit preview, to look at
        for name, a in faces.items():
            z = a.astype(float)
            gx, gy = np.gradient(z, axis=1) * -.045, np.gradient(z, axis=0) * -.045
            l = np.clip((gx * -.5 + gy * -.6 + .75) / np.sqrt(gx ** 2 + gy ** 2 + 1), 0, 1.3)
            rgb = np.stack([l * 250, l * 196, l * 96], -1).clip(0, 255).astype("uint8")
            Image.fromarray(rgb).resize((512, 512), Image.BICUBIC).save(os.path.join(sys.argv[1], name + ".png"))
