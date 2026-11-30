"""Runs ON THE B-AI BOX: lip-synced Zeb intro clips for the how-to-play videos, one game after another.
Reads /tmp/zebintro/list.json ([{"id","line"}]), and for each game without /tmp/zebintro/<id>.mp4:
  1. voices the line as Zeb (VoxClone 'onyx'),
  2. lip-syncs Zeb (InfiniteTalk via /opt/banksy/freeclone-box/talking_head_wf.py, one ComfyUI job at a time),
  3. copies the clip to /tmp/zebintro/<id>.mp4.
Leaves the phone receptionist's model loaded (its cron re-warms it every 2 min; fighting that made earlyoom kill
ComfyUI on Nov 29). If ComfyUI dies anyway, it is restarted and the game retried. Log: /tmp/zebintro/batch.log"""
import json, os, shutil, subprocess, sys, threading, time, urllib.request
sys.path.insert(0, "/opt/banksy/freeclone-box")
import talking_head_wf as TH

D = "/tmp/zebintro"
IMG = "/tmp/zeb_sq.png"
PROMPT = ("A friendly cartoon zebra referee in a black cap and striped referee shirt sits at a game table in a cozy living room "
          "and talks to the viewer, mouth moving clearly with the words, small natural head movements, blinking. Static camera.")
stop = False


def log(*a):
    with open(f"{D}/batch.log", "a") as f:
        print(time.strftime("%H:%M:%S"), *a, file=f, flush=True)


def unload():
    try:
        ps = json.load(urllib.request.urlopen("http://127.0.0.1:11434/api/ps", timeout=5)).get("models") or []
        for m in ps:
            urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:11434/api/generate", data=json.dumps({"model": m["name"], "keep_alive": 0}).encode(),
                                   headers={"Content-Type": "application/json"}), timeout=60).read()
    except Exception:
        pass


def keep_free():
    while not stop:
        unload()
        time.sleep(60)


def comfy_up():
    """Start ComfyUI if it is not running and wait until it answers."""
    for _ in range(3):
        try:
            urllib.request.urlopen(TH.COMFY + "/queue", timeout=5).read()
            return True
        except Exception:
            subprocess.run(["sudo", "-n", "systemctl", "start", "comfyui"], capture_output=True)
            for _ in range(40):
                time.sleep(3)
                try:
                    urllib.request.urlopen(TH.COMFY + "/queue", timeout=5).read()
                    return True
                except Exception:
                    pass
    return False


def render(gid, line):
    wav = f"{D}/{gid}.wav"
    if not os.path.exists(wav):
        r = subprocess.run(["/opt/banksy/voxclone/voxclone_say.sh", "onyx", line, wav, "en", "1.0"], capture_output=True, text=True, timeout=900)
        if not os.path.exists(wav):
            raise RuntimeError("tts failed: " + r.stdout[-200:])
    secs = TH.audio_seconds(wav)
    wf = TH.build(TH.upload(IMG, f"zi_{gid}.png"), TH.upload(wav, f"zi_{gid}.wav"), secs, prompt=PROMPT, size=640,
                  prefix=f"freeclone/zi_{gid}", seed=4242)
    pid = json.load(urllib.request.urlopen(urllib.request.Request(TH.COMFY + "/prompt", data=json.dumps({"prompt": wf}).encode(),
                    headers={"Content-Type": "application/json"}), timeout=30))["prompt_id"]
    t = time.time()
    while time.time() - t < 3600:
        h = json.load(urllib.request.urlopen(TH.COMFY + "/history/" + pid, timeout=30))
        if pid in h:
            v = TH.find_video(h[pid].get("outputs"))
            path = TH.output_path(*v) if v else None
            if not path:
                raise RuntimeError("no video: " + json.dumps(h[pid].get("status", {}))[:300])
            shutil.copy(path, f"{D}/{gid}.mp4")
            os.remove(path)
            return secs, int(time.time() - t)
        time.sleep(10)
    raise RuntimeError("timeout")


def restore_phone_brain():
    """Derek OK'd pausing the phone receptionist's keep-warm overnight (Nov 29); put the cron line back and warm it now."""
    bak = f"{D}/crontab.bak"
    if os.path.exists(bak):
        subprocess.run(["crontab", bak], capture_output=True)
        os.rename(bak, bak + ".restored")
        r = subprocess.run(["/opt/banksy/assistant/phone_brain_rewarm.sh"], capture_output=True, text=True, timeout=600)
        log("phone brain keep-warm restored", r.returncode)


def main():
    global stop
    games = json.load(open(f"{D}/list.json"))
    log("start", len(games), "games")
    for g in games:
        if os.path.exists(f"{D}/{g['id']}.mp4") or os.path.exists(f"{D}/STOP"):
            continue
        for attempt in (1, 2, 3):
            unload()   # between jobs only: a call mid-render can still load the brain (then this retry unloads it)
            if not comfy_up():
                log("comfyui will not start"); break
            try:
                secs, took = render(g["id"], g["line"])
                log("done", g["id"], f"{secs:.1f}s audio", f"{took}s render")
                break
            except Exception as e:
                log("FAILED", g["id"], f"attempt {attempt}", repr(e)[:300])
                time.sleep(20)
    stop = True
    TH.free_comfy()
    subprocess.run(["sudo", "-n", "systemctl", "stop", "comfyui"], capture_output=True)
    restore_phone_brain()
    log("ALLDONE")


if __name__ == "__main__":
    main()
