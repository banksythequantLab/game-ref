"""HD how-to-play videos (the online version). For each game, in priority order:
  1. screenshot each scene of the in-app player at 1920x1080 (D:/tools/shotrec/hd_frames.mjs, needs `npm run dev`),
  2. voice every line as Zeb (VoxClone 'onyx' preset on the B-AI Box),
  3. cut an MP4 (each scene held for its line, gentle push-in, short fades) into public/videos/<id>.mp4,
  4. add it to public/videos/manifest.json and, every few games, deploy Firebase Hosting.
Re-run any time: finished games are skipped. Usage: python tools/hd_build.py [max_games]"""
import json, os, shlex, subprocess, sys, time
from pathlib import Path

ROOT = Path(r"D:\game-ref")
WORK = ROOT / ".mascot" / "video" / "hd"
VIDS = ROOT / "public" / "videos"
MANIFEST = VIDS / "manifest.json"
KEY = str(Path.home() / ".ssh" / "vesper_banksybox")
BOX = "banksiai@192.168.68.72"
VOICE = os.getenv("HD_VOICE", "onyx")
POPULAR = ["sample-chess", "uno-card-game-wiki", "texas-hold-em-wiki", "monopoly-game-wiki", "gin-rummy-wiki", "scrabble-wiki",
           "sample-checkers", "sample-crazy-eights", "catan-wiki", "yahtzee-wiki", "cornhole-wiki"]
SSH = ["ssh", "-i", KEY, "-o", "BatchMode=yes", "-o", "ServerAliveInterval=30", BOX]
SCP = ["scp", "-i", KEY, "-o", "BatchMode=yes"]


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def run(cmd, **kw):
    return subprocess.run(cmd, check=True, capture_output=True, text=True, **kw)


def dur(p):
    return float(run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)]).stdout)


def voice(gid, lines, d: Path):
    """Render every line on the box in one ssh session; pull the wavs back."""
    sh = ["#!/bin/bash", f"mkdir -p /tmp/hd/{gid}; cd /tmp/hd/{gid}"]
    for k, t in enumerate(lines):
        sh.append(f"[ -s {k:02d}.wav ] || /opt/banksy/voxclone/voxclone_say.sh {VOICE} {shlex.quote(t)} /tmp/hd/{gid}/{k:02d}.wav en 1.0 > /dev/null 2>&1")
    sh.append("ls *.wav | wc -l")
    f = d / "tts.sh"
    f.write_bytes(("\n".join(sh) + "\n").encode())
    run(SCP + [str(f), f"{BOX}:/tmp/hd_{gid}.sh"])
    n = run(SSH + [f"bash /tmp/hd_{gid}.sh"], timeout=3 * 3600).stdout.strip()
    run(SCP + [f"{BOX}:/tmp/hd/{gid}/*.wav", str(d)])
    return n


def cut(gid, d: Path, n: int):
    """One clip per scene (image + its line), then concatenate."""
    parts = []
    for k in range(n):
        img, wav, out = d / f"scene_{k:02d}.png", d / f"{k:02d}.wav", d / f"part_{k:02d}.mp4"
        hold = dur(wav) + (0.9 if k == 0 else 0.5)
        frames = int(hold * 30)
        # Still frame + short fades (a zoompan push-in looked nice but took ~5 min per scene on this laptop).
        vf = f"scale=1280:720,fps=30,fade=t=in:st=0:d=0.25,fade=t=out:st={hold - 0.25:.2f}:d=0.25,format=yuv420p"
        run(["ffmpeg", "-v", "error", "-y", "-loop", "1", "-t", f"{hold:.2f}", "-i", str(img), "-i", str(wav),
             "-filter_complex", f"[0:v]{vf}[v];[1:a]aresample=48000,adelay=250|250,apad,atrim=0:{hold:.2f}[a]",
             "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "veryfast", "-tune", "stillimage", "-crf", "24", "-c:a", "aac", "-b:a", "128k",
             "-ar", "48000", "-ac", "2", str(out)])
        parts.append(out)
    lst = d / "parts.txt"
    lst.write_text("".join(f"file '{p.as_posix()}'\n" for p in parts))
    VIDS.mkdir(parents=True, exist_ok=True)
    final = VIDS / f"{gid}.mp4"
    run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", "-movflags", "+faststart", str(final)])
    return final


def deploy():
    log("deploy: build + firebase hosting")
    subprocess.run("npm run build && npx firebase deploy --only hosting", cwd=ROOT, shell=True, check=True, capture_output=True)
    log("deployed")


def main():
    limit = int(sys.argv[1]) if len(sys.argv) > 1 else 999
    lessons = json.loads((ROOT / "public" / "lessons.json").read_text(encoding="utf-8"))
    order = [g for g in POPULAR if g in lessons] + sorted(g for g in lessons if g not in POPULAR)
    manifest = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}
    made = 0
    for gid in order:
        if gid in manifest or made >= limit:
            continue
        d = WORK / gid
        t0 = time.time()
        try:
            run(["node", "hd_frames.mjs", WORK.as_posix(), gid], cwd=r"D:\tools\shotrec", timeout=600)
            lines = json.loads((d / "lines.json").read_text(encoding="utf-8"))
            log(gid, "frames", len(lines), "-> voicing on the box")
            n = voice(gid, lines, d)
            if int(n) < len(lines):
                raise RuntimeError(f"only {n}/{len(lines)} lines voiced")
            final = cut(gid, d, len(lines))
            manifest[gid] = f"/videos/{gid}.mp4"
            MANIFEST.write_text(json.dumps(manifest, indent=1))
            made += 1
            log(gid, f"DONE {dur(final):.0f}s video, {final.stat().st_size // 1024} KB, {int(time.time() - t0)}s")
            if made in (1, 3) or made % 5 == 0:
                deploy()
        except Exception as e:
            log(gid, "FAILED", repr(e)[:300], getattr(e, "stderr", "")[-300:] if hasattr(e, "stderr") else "")
    deploy()
    log("ALL DONE", made, "new videos")


if __name__ == "__main__":
    main()
