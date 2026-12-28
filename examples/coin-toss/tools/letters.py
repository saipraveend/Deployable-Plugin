#!/usr/bin/env python3
"""Writes src/letters.h: the letters the screen needs, smooth-edged. Needs Pillow."""
import os
from PIL import Image, ImageDraw, ImageFont
B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
SETS = [("big", 64, "HEADSTIL"), ("small", 30, "0123456789HEADSTIL PRUOM")]
here = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(here, "..", "src", "letters.h"), "w") as f:
    f.write("/* Letters as 8-bit coverage. Made by tools/letters.py. */\n")
    for name, size, chars in SETS:
        font = ImageFont.truetype(B, size); up, down = font.getmetrics(); h = int(size * .80)
        data, rows = [], []
        for c in dict.fromkeys(chars):
            w = round(font.getlength(c)); im = Image.new("L", (max(w, 1), h), 0)
            ImageDraw.Draw(im).text((0, h - 2), c, 255, font=font, anchor="ls")
            rows.append((c, w, len(data))); data += list(im.tobytes())
        f.write("static const uint8_t %s_data[] = {%s};\n" % (name, ",".join(map(str, data))))
        f.write("static const struct letter %s_letters[] = {%s};\n" % (name, ", ".join("{'%s', %d, %d}" % r for r in rows)))
        f.write("static const struct font %s = {%s_letters, ARRAY_SIZE(%s_letters), %s_data, %d};\n" % (name, name, name, name, h))
