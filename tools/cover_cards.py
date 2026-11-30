"""Cover cards for the submission: YouTube thumbnail (1280x720), Devpost thumbnail (3:2) and gallery cards.
Output: D:/game-ref/.mascot/brand/cards/*.png"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = Path(r"D:\game-ref")
OUT = ROOT / ".mascot" / "brand" / "cards"
OUT.mkdir(parents=True, exist_ok=True)
ZEB = ROOT / "public" / "zeb"
TMP = ROOT / ".mascot" / "video" / "tmp"
HD = ROOT / ".mascot" / "video" / "hd"
F = r"C:\Windows\Fonts"
YEL, DARK, WHITE, MUTED, GREEN, BLUE = (245, 197, 24), (14, 15, 18), (238, 240, 244), (154, 160, 171), (46, 204, 113), (90, 169, 255)


def font(size, bold=True):
    return ImageFont.truetype(f"{F}\\{'seguibl.ttf' if bold else 'segoeui.ttf'}", size)


def fit(d, text, size, maxw, bold=True):
    """Largest font (<= size) that fits text in maxw."""
    while size > 10 and d.textlength(text, font=font(size, bold)) > maxw:
        size -= 2
    return font(size, bold)


def wrap(d, text, f, maxw):
    out, cur = [], ""
    for w_ in text.split():
        t = (cur + " " + w_).strip()
        if d.textlength(t, font=f) > maxw and cur:
            out.append(cur); cur = w_
        else:
            cur = t
    return out + [cur]


def backdrop(w, h):
    """Dark stripes (the app header's referee stripes) with a soft glow."""
    im = Image.new("RGB", (w, h), DARK)
    d = ImageDraw.Draw(im)
    s = max(w, h) // 22
    for x in range(-h, w + h, 2 * s):
        d.polygon([(x, 0), (x + s, 0), (x + s - h * 0.58, h), (x - h * 0.58, h)], fill=(22, 24, 29))
    glow = Image.new("RGB", (w, h), (0, 0, 0))
    ImageDraw.Draw(glow).ellipse([w * 0.02, h * 0.05, w * 0.55, h * 1.1], fill=(70, 60, 20))
    return Image.blend(im, glow.filter(ImageFilter.GaussianBlur(w // 10)), 0.45)


def pill(d, xy, text, color, f):
    x, y = xy
    tw = d.textlength(text, font=f)
    h = f.size + 18
    d.rounded_rectangle([x, y, x + tw + 36, y + h], radius=h // 2, outline=color, width=3, fill=(12, 13, 16))
    d.text((x + 18, y + 6), text, font=f, fill=color)
    return x + tw + 50


def zeb(pose, height):
    im = Image.open(ZEB / f"{pose}.webp").convert("RGBA")
    return im.resize((int(im.width * height / im.height), height), Image.LANCZOS)


def title_card(w, h, pose="yes", name="cover"):
    im = backdrop(w, h).convert("RGBA")
    z = zeb(pose, int(h * 0.92))
    im.alpha_composite(z, (int(w * 0.03), h - z.height))
    d = ImageDraw.Draw(im)
    x = int(w * 0.40)
    maxw = w - x - int(w * 0.03)
    d.text((x, int(h * 0.12)), "GAME REF", font=fit(d, "GAME REF", int(h * 0.20), maxw), fill=YEL)
    d.text((x + 4, int(h * 0.36)), "Every rule. Every variation.", font=fit(d, "Instant calls from Zeb the Ref.", int(h * 0.075), maxw), fill=WHITE)
    d.text((x + 4, int(h * 0.45)), "Instant calls from Zeb the Ref.", font=fit(d, "Instant calls from Zeb the Ref.", int(h * 0.075), maxw), fill=WHITE)
    f = font(int(h * 0.042))
    y, nx = int(h * 0.60), x
    for text, color in [("ON-DEVICE  Gemini Nano", GREEN), ("CLOUD  Gemini", BLUE), ("83 games", YEL), ("Web + Android", YEL)]:
        if nx > x and nx + d.textlength(text, font=f) + 36 > x + maxw:   # wrap to the next row
            y, nx = y + int(h * 0.09), x
        nx = pill(d, (nx, y), text, color, f)
    d.text((x, int(h * 0.88)), "Firebase AI Logic hybrid inference  ·  #BuildHybridAI", font=font(int(h * 0.038), False), fill=MUTED)
    im.convert("RGB").save(OUT / f"{name}.png")


def feature_card(w, h, shot, head, sub, pose, name, shot_box=None):
    """Big headline + screenshot on the right + Zeb peeking."""
    im = backdrop(w, h).convert("RGBA")
    d = ImageDraw.Draw(im)
    pad = int(w * 0.04)
    col = int(w * 0.36)                      # text column; the screenshot gets the rest
    d.text((pad, pad), head, font=fit(d, head, int(h * 0.085), col), fill=YEL)
    y = pad + int(h * 0.12)
    fs = font(int(h * 0.038), False)
    for line in wrap(d, " ".join(sub), fs, col):
        d.text((pad, y), line, font=fs, fill=WHITE)
        y += int(h * 0.052)
    s = Image.open(shot).convert("RGB")
    if shot_box:
        s = s.crop(shot_box)
    maxw, maxh = w - col - 3 * pad, int(h * 0.84)
    s.thumbnail((maxw, maxh), Image.LANCZOS)
    sx, sy = w - s.width - pad, (h - s.height) // 2 + int(h * 0.04)
    border = Image.new("RGB", (s.width + 10, s.height + 10), YEL)
    im.paste(border, (sx - 5, sy - 5))
    im.paste(s, (sx, sy))
    z = zeb(pose, int(h * 0.5))
    im.alpha_composite(z, (pad, h - z.height))
    im.convert("RGB").save(OUT / f"{name}.png")


title_card(1280, 720, "yes", "youtube_thumbnail")
title_card(1500, 1000, "idle", "devpost_cover")
feature_card(1600, 900, TMP / "g_ruling.png", "Instant, cited rulings",
             ["Ask in plain English: YES / NO / IT DEPENDS.", "Zeb quotes the exact rule he used.",
              "Gemini Nano on your device first;", "the cloud takes over only when needed."], "no", "gallery_1_ruling")
feature_card(1600, 900, HD / "uno-card-game-wiki" / "scene_07.png", "Learn to play",
             ["83 how-to-play videos voiced by Zeb.", "Offline step-through built into the app,", "HD video when you're online."],
             "thinking", "gallery_2_learn")
feature_card(1600, 900, TMP / "g_search.png", "83 games built in",
             ["Card, poker, board, dice and yard games,", "rules from Wikipedia (CC BY-SA), offline.", "Any other game: search Wikipedia or",
              "upload a PDF rulebook."], "upheld", "gallery_3_library")
print("cards ->", OUT)
