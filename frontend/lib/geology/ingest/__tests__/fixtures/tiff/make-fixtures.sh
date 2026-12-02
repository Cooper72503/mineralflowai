#!/usr/bin/env bash
# Regenerates the TIFF decoder fixtures: small synthetic rasters drawn here (no third-party images), encoded with
# libtiff (tiffcp, ppm2tiff) and Pillow, plus each file's reference decode by Pillow (libtiff) as 8-bit gray:
# a SHA-256, and for lossy JPEG files the reference pixels themselves (gzip, base64).
# Needs: libtiff tools (tiffcp, tiffset, ppm2tiff) and python3 with Pillow. Output: *.tif and refs.json here.
set -euo pipefail
cd "$(dirname "$0")"
rm -f ./*.tif refs.json _*.pbm
python3 - <<'PY'
import random
from PIL import Image, ImageDraw
random.seed(7)
# Bilevel: grid, a wandering 2-px curve, text, speckle, and rows that start/end black or are all black.
W, H = 400, 300
b = Image.new("L", (W, H), 255); d = ImageDraw.Draw(b)
for x in range(0, W, 20): d.line([(x, 0), (x, H)], fill=0, width=3 if x % 100 == 0 else 1)
for y in range(0, H, 25): d.line([(0, y), (W, y)], fill=0, width=1)
x = 200
for y in range(H):
    x = max(2, min(W - 3, x + random.randint(-3, 3))); d.line([(x - 1, y), (x + 1, y)], fill=0)
d.text((30, 40), "GAMMA RAY 0 150 API", fill=0); d.text((250, 200), "4600", fill=0)
for _ in range(400): d.point((random.randrange(W), random.randrange(H)), fill=0)
d.line([(0, 150), (W, 150)], fill=0); d.line([(0, 151), (37, 151)], fill=0); d.line([(W - 41, 152), (W, 152)], fill=0)
d.rectangle([(320, 60), (399, 90)], fill=0)
bi = b.point(lambda v: 255 if v > 127 else 0).convert("1")
bi.save("_b.pbm")                                            # → min-is-white via ppm2tiff
bi.save("b1-none.tif")                                       # Pillow: min-is-black
bi.save("b1-mh.tif", compression="tiff_ccitt")
bi.save("b0-mh.tif", compression="tiff_ccitt", tiffinfo={262: 0})
# 8-bit gray: gradient, curve, mild noise.
g = Image.new("L", (120, 90)); px = g.load()
for y in range(90):
    for x in range(120): px[x, y] = (x * 2 + y * 2 + random.randint(-3, 3)) % 256
ImageDraw.Draw(g).line([(10, 10), (110, 80)], fill=0, width=3)
g.save("_g8.tif"); g.crop((0, 0, 96, 64)).save("_j8.tif")
# RGB and palette.
rgb = Image.new("RGB", (96, 64)); pr = rgb.load()
for y in range(64):
    for x in range(96): pr[x, y] = ((x * 3) % 256, (y * 5) % 256, (x * y) % 256)
rgb.save("_rgb.tif")
rgb.quantize(colors=40).save("pal-lzw.tif", compression="tiff_lzw")
# 16-bit gray.
g16 = Image.new("I;16", (64, 40)); p16 = g16.load()
for y in range(40):
    for x in range(64): p16[x, y] = (x * 517 + y * 263 + random.randint(0, 300)) % 65536
g16.save("g16-none.tif")
PY
c() { tiffcp "$@"; }
ppm2tiff -c none _b.pbm _b0.tif
c -c none _b0.tif b0-none.tif
c -c g3:1d _b0.tif b0-g3-1d.tif
c -c g3:2d _b0.tif b0-g3-2d.tif
c -c g3:2d:fill _b0.tif b0-g3-2d-fill.tif
c -c g4 _b0.tif b0-g4.tif
c -c g4 -r 7 _b0.tif b0-g4-strips7.tif
c -c g4 -f lsb2msb _b0.tif b0-g4-fill2.tif
c -c g3:2d -f lsb2msb _b0.tif b0-g3-2d-fill2.tif
c -c g4 -t -w 128 -l 64 _b0.tif b0-g4-tiled.tif
c -c g4 -8 _b0.tif b0-g4-bigtiff.tif
c -c g4 b1-none.tif b1-g4.tif
c -c packbits _b0.tif b0-packbits.tif
c -c lzw b1-none.tif b1-lzw.tif
c -c none -f lsb2msb b1-none.tif b1-none-fill2.tif
c -c none _g8.tif g8-none.tif
c -c lzw _g8.tif g8-lzw.tif
c -c lzw:2 -r 16 _g8.tif g8-lzw-pred2.tif
c -c zip _g8.tif g8-zip.tif
c -c zip:2 _g8.tif g8-zip-pred2.tif
c -c packbits _g8.tif g8-packbits.tif
c -c lzw -t -w 32 -l 48 _g8.tif g8-lzw-tiled.tif
c -c zip -8 -t -w 48 -l 32 _g8.tif g8-zip-tiled-bigtiff.tif
c -c jpeg:90 -r 16 _j8.tif j8-jpeg.tif
c -c jpeg:90 -t -w 32 -l 32 _j8.tif j8-jpeg-tiled.tif
c -c jpeg:90 -r 16 _rgb.tif rgb-jpeg-ycbcr.tif
c -c lzw:2 -p separate _rgb.tif rgb-lzw-pred2-planar.tif
c -c none _rgb.tif rgb-none.tif
c -c zip:2 g16-none.tif g16-zip-pred2.tif
cp g8-zip.tif g8-deflate32946.tif && tiffset -s 259 32946 g8-deflate32946.tif 2>/dev/null
c b0-g4.tif g8-lzw.tif b1-mh.tif multipage.tif
cp b0-g4.tif bad-oldjpeg.tif && tiffset -s 259 6 bad-oldjpeg.tif
cp b0-g4.tif bad-jbig.tif && tiffset -s 259 9 bad-jbig.tif
cp g16-zip-pred2.tif bad-pred3.tif && tiffset -s 317 3 bad-pred3.tif
head -c 1200 b0-none.tif > bad-truncated.tif
rm -f _*.tif _*.pbm
python3 - <<'PY'
import base64, glob, gzip, hashlib, json
from PIL import Image
refs = {}
for f in sorted(glob.glob("*.tif")):
    if f.startswith("bad-"): continue
    im = Image.open(f); pages = []
    for i in range(getattr(im, "n_frames", 1)):
        im.seek(i)
        if im.mode.startswith("I;16"):
            v = memoryview(im.tobytes()); big = im.mode == "I;16B"
            data = bytes(v[k] if big else v[k + 1] for k in range(0, len(v), 2))   # high byte = v >> 8
        else: data = im.convert("L").tobytes()
        page = {"width": im.width, "height": im.height, "sha256": hashlib.sha256(data).hexdigest()}
        if "jpeg" in f: page["gray"] = base64.b64encode(gzip.compress(data, 9, mtime=0)).decode()
        pages.append(page)
    refs[f] = pages
json.dump(refs, open("refs.json", "w"), indent=1)
PY
du -ch ./*.tif refs.json | tail -1
