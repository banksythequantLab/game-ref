// "Watch how to play": a full-screen, video-style walkthrough of a game's lesson.
// Offline version: Zeb's poses + animated step cards + Zeb's voice (device speech), built from the lesson text that
// ships with the app (public/lessons.json), so it plays with no signal. Online version: when the device is online and
// a rendered MP4 exists for the game (public/videos/manifest.json), that video plays instead, with a switch back.
import type { Lesson } from "./referee";
import { soundOn } from "./fun";
// The Android app serves its own copy of the site offline; HD videos live only on the hosted site.
const HD_BASE = location.hostname === "appassets.androidplatform.net" ? "https://game-ref-d0107.web.app" : "";

type Pose = "idle" | "thinking" | "yes" | "no" | "depends" | "appeal" | "upheld";
interface Scene { tag: string; text: string; pose: Pose; big?: boolean }

export function scenesFor(name: string, l: Lesson): Scene[] {
  const s: Scene[] = [{ tag: "How to play", text: name, pose: "idle", big: true }];
  s.push({ tag: "The goal", text: l.goal, pose: "thinking" });
  if (l.needs) s.push({ tag: "You need", text: l.needs, pose: "idle" });
  l.setup.forEach((t, i) => s.push({ tag: `Set up · ${i + 1} of ${l.setup.length}`, text: t, pose: i % 2 ? "idle" : "thinking" }));
  l.turn.forEach((t, i) => s.push({ tag: `On your turn · ${i + 1} of ${l.turn.length}`, text: t, pose: i % 2 ? "yes" : "idle" }));
  s.push({ tag: "How it ends", text: l.winning, pose: "yes" });
  l.tips.forEach((t) => s.push({ tag: "Beginner tip", text: t, pose: "depends" }));
  s.push({ tag: "You're ready", text: `That's ${name}! Ask me any rule while you play.`, pose: "upheld", big: true });
  return s;
}

let videoManifest: Record<string, string> | null = null;
async function onlineVideo(id: string): Promise<string | null> {
  if (!navigator.onLine) return null;
  try {
    videoManifest ??= (await (await fetch(`${HD_BASE}/videos/manifest.json`, { cache: "no-cache" })).json()) as Record<string, string>;
  } catch {
    videoManifest = {};
  }
  return videoManifest[id] ? HD_BASE + videoManifest[id] : null;
}

/** Speak and resolve when done (or after a reading-time estimate when sound is off / no completion event). */
function say(text: string, signal: { cancelled: boolean }): Promise<void> {
  const estimate = Math.max(2600, text.split(/\s+/).length * 380);
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  if (!soundOn()) return wait(estimate);
  const nativeTts = (window as unknown as { ZebNative?: { speak(t: string): void } }).ZebNative;
  if (nativeTts) {
    nativeTts.speak(text);
    return wait(estimate + 400);
  }
  if (!("speechSynthesis" in window)) return wait(estimate);
  return new Promise((resolve) => {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = speechSynthesis.getVoices().find((x) => /en[-_]US/i.test(x.lang) && /male|david|guy|daniel/i.test(x.name)) ??
      speechSynthesis.getVoices().find((x) => /^en/i.test(x.lang));
    if (v) u.voice = v;
    u.rate = 1.05;
    u.pitch = 1.1;
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    u.onend = finish;
    u.onerror = finish;
    setTimeout(finish, estimate * 2.5); // safety net: some browsers never fire onend
    if (!signal.cancelled) speechSynthesis.speak(u);
    else finish();
  });
}

export async function openHowTo(id: string, name: string, l: Lesson, credit = ""): Promise<void> {
  document.getElementById("howto")?.remove();
  const scenes = scenesFor(name, l);
  const el = document.createElement("div");
  el.id = "howto";
  el.className = "howto";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", `How to play ${name}`);
  el.innerHTML = `
    <div class="ht-frame">
      <div class="ht-bar">${scenes.map(() => `<span><i></i></span>`).join("")}</div>
      <div class="ht-scene"><img class="ht-zeb" alt="" /><div class="ht-card"><div class="ht-tag"></div><div class="ht-text"></div></div></div>
      <video class="ht-video hidden" controls playsinline></video>
      <div class="ht-controls">
        <button data-a="prev" aria-label="Previous">⏮</button>
        <button data-a="play" aria-label="Pause">⏸</button>
        <button data-a="next" aria-label="Next">⏭</button>
        <span class="ht-pos muted"></span>
        <span class="spacer"></span>
        <button data-a="mode" class="hidden"></button>
        <button data-a="close" aria-label="Close">✕ Close</button>
      </div>
      <div class="ht-credit muted">${credit}</div>
    </div>`;
  document.body.appendChild(el);
  const q = <T extends Element>(s: string) => el.querySelector(s) as T;
  const bars = [...el.querySelectorAll<HTMLElement>(".ht-bar i")];
  let i = 0;
  let playing = true;
  let token = { cancelled: false };

  const show = async () => {
    token.cancelled = true;
    token = { cancelled: false };
    const my = token;
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    const sc = scenes[i];
    bars.forEach((b, k) => { b.style.transition = "none"; b.style.width = k < i ? "100%" : "0%"; });
    const zeb = q<HTMLImageElement>(".ht-zeb");
    zeb.src = `/zeb/${sc.pose}.webp`;
    zeb.className = `ht-zeb ${sc.pose}`;
    const card = q<HTMLElement>(".ht-card");
    card.classList.remove("in"); void card.offsetWidth; card.classList.add("in");
    card.classList.toggle("big", !!sc.big);
    q<HTMLElement>(".ht-tag").textContent = sc.tag;
    q<HTMLElement>(".ht-text").textContent = sc.text;
    q<HTMLElement>(".ht-pos").textContent = `${i + 1} / ${scenes.length}`;
    q<HTMLButtonElement>("[data-a=play]").textContent = playing ? "⏸" : "▶";
    if (!playing) return;
    const est = Math.max(2600, sc.text.split(/\s+/).length * 380);
    requestAnimationFrame(() => { bars[i].style.transition = `width ${est}ms linear`; bars[i].style.width = "100%"; });
    await say(sc.big && i === 0 ? `How to play ${sc.text}.` : `${sc.tag.replace(/ · .*/, "")}. ${sc.text}`, my);
    if (my.cancelled || !playing) return;
    bars[i].style.transition = "none"; bars[i].style.width = "100%";
    await new Promise((r) => setTimeout(r, 650));
    if (my.cancelled || !playing) return;
    if (i < scenes.length - 1) { i++; show(); }
    else { playing = false; q<HTMLButtonElement>("[data-a=play]").textContent = "↺"; }
  };

  const close = () => {
    token.cancelled = true;
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    removeEventListener("keydown", onKey);
    el.remove();
  };
  const act = (a: string) => {
    if (a === "close") return close();
    if (a === "prev") { i = Math.max(0, i - 1); playing = true; return show(); }
    if (a === "next") { i = Math.min(scenes.length - 1, i + 1); playing = true; return show(); }
    if (a === "play") {
      if (i === scenes.length - 1 && !playing) i = 0;
      playing = !playing;
      if (!playing) { token.cancelled = true; if ("speechSynthesis" in window) speechSynthesis.cancel(); bars[i].style.transition = "none"; }
      return show();
    }
    if (a === "mode") return toggleMode();
  };
  el.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-a]");
    if (b) act(b.dataset.a!);
    else if (e.target === el) close();
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowRight") act("next");
    else if (e.key === "ArrowLeft") act("prev");
    else if (e.key === " ") { e.preventDefault(); act("play"); }
  };
  addEventListener("keydown", onKey);

  // Online: prefer the rendered video when there is one; the offline walkthrough stays one tap away.
  const url = await onlineVideo(id);
  let videoMode = false;
  const toggleMode = () => {
    videoMode = !videoMode;
    const v = q<HTMLVideoElement>(".ht-video");
    v.classList.toggle("hidden", !videoMode);
    q<HTMLElement>(".ht-scene").classList.toggle("hidden", videoMode);
    q<HTMLElement>(".ht-bar").classList.toggle("hidden", videoMode);
    el.querySelectorAll<HTMLElement>("[data-a=prev],[data-a=play],[data-a=next],.ht-pos").forEach((b) => b.classList.toggle("hidden", videoMode));
    q<HTMLButtonElement>("[data-a=mode]").textContent = videoMode ? "Offline walkthrough" : "▶ HD video";
    if (videoMode) { token.cancelled = true; playing = false; if ("speechSynthesis" in window) speechSynthesis.cancel(); v.src = url!; v.play().catch(() => {}); }
    else { v.pause(); playing = true; show(); }
  };
  if (url) {
    q<HTMLButtonElement>("[data-a=mode]").classList.remove("hidden");
    playing = false;
    toggleMode();
  } else {
    show();
  }
}
