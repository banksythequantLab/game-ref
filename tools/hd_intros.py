"""Splices the lip-synced Zeb intros (made on the box by box_zeb_intros.py) onto the front of each HD how-to-play video,
then redeploys Hosting every few games. Runs until the box batch says ALLDONE. Usage: python tools/hd_intros.py"""
import json, shutil, subprocess, time
from pathlib import Path

ROOT = Path(r"D:\game-ref")
WORK = ROOT / ".mascot" / "video" / "hd"
BASE = WORK / "base"           # untouched first versions (so a redo never stacks two intros)
INTRO = WORK / "intros"
VIDS = ROOT / "public" / "videos"
MANIFEST = VIDS / "manifest.json"
KEY = str(Path.home() / ".ssh" / "vesper_banksybox")
BOX = "banksiai@192.168.68.72"
SSH = ["ssh", "-i", KEY, "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", BOX]
SCP = ["scp", "-i", KEY, "-o", "BatchMode=yes"]


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def run(cmd, **kw):
    return subprocess.run(cmd, check=True, capture_output=True, text=True, **kw)


def splice(gid):
    base = BASE / f"{gid}.mp4"
    if not base.exists():
        shutil.copy(VIDS / f"{gid}.mp4", base)
    intro, out = INTRO / f"{gid}.mp4", WORK / f"{gid}.with_intro.mp4"
    # Zeb square centred on the same dark backdrop as the title cards (a blurred-copy background left a black band).
    fc = ("[0:v]scale=-2:680,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=0x131519,fps=30,format=yuv420p,setsar=1[iv];"
          "[0:a]aresample=48000,aformat=channel_layouts=stereo,apad=pad_dur=0.35[ia];"
          "[iv]tpad=stop_mode=clone:stop_duration=0.35[iv2];"
          "[1:v]fps=30,format=yuv420p,setsar=1[bv];[1:a]aresample=48000,aformat=channel_layouts=stereo[ba];"
          "[iv2][ia][bv][ba]concat=n=2:v=1:a=1[v][a]")
    run(["ffmpeg", "-v", "error", "-y", "-i", str(intro), "-i", str(base), "-filter_complex", fc, "-map", "[v]", "-map", "[a]",
         "-c:v", "libx264", "-preset", "veryfast", "-tune", "stillimage", "-crf", "24", "-c:a", "aac", "-b:a", "128k",
         "-movflags", "+faststart", str(out)])
    shutil.move(out, VIDS / f"{gid}.mp4")


def deploy():
    subprocess.run("npm run build && npx firebase deploy --only hosting", cwd=ROOT, shell=True, check=True, capture_output=True)
    log("deployed")


def main():
    BASE.mkdir(parents=True, exist_ok=True)
    INTRO.mkdir(parents=True, exist_ok=True)
    pending = 0
    while True:
        try:
            listing = run(SSH + ["ls /tmp/zebintro/*.mp4 2>/dev/null; tail -1 /tmp/zebintro/batch.log"], timeout=60).stdout.split()
        except Exception as e:
            log("box unreachable", repr(e)[:120]); time.sleep(120); continue
        finished_batch = "ALLDONE" in listing
        for p in [x for x in listing if x.endswith(".mp4")]:
            gid = Path(p).stem
            if (INTRO / f"{gid}.mp4").exists():
                continue
            try:
                run(SCP + [f"{BOX}:{p}", str(INTRO / f"{gid}.mp4")], timeout=300)
                splice(gid)
                m = json.loads(MANIFEST.read_text())
                m[gid] = f"/videos/{gid}.mp4?v=zeb1"   # new query string so phones skip the cached first version
                MANIFEST.write_text(json.dumps(m, indent=1))
                pending += 1
                log("intro added", gid)
            except Exception as e:
                log("FAILED", gid, repr(e)[:200], getattr(e, "stderr", "")[-200:] if hasattr(e, "stderr") else "")
        if pending and (pending >= 3 or finished_batch):
            try:
                deploy(); pending = 0
            except Exception as e:
                log("deploy failed", repr(e)[:200])
        if finished_batch and not pending:
            log("ALL DONE"); break
        time.sleep(90)


if __name__ == "__main__":
    main()
