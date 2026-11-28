// HD how-to-play videos, step 1: screenshot every scene of the in-app player at 1920x1080 (controls hidden)
// and write the narration line for each scene. Usage: node hd_frames.mjs <outDir> <gameId...>
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
const [outDir, ...ids] = process.argv.slice(2);
const b = await chromium.launch({ channel: "chrome" });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
await p.addInitScript(() => localStorage.setItem("gameref:muted", "1"));
await p.goto("http://localhost:5173/", { waitUntil: "networkidle" });
await p.waitForFunction(() => document.querySelectorAll("#game-select option").length > 10);
await p.addStyleTag({ content: `
  .howto { background: #0b0c0f !important; padding: 0 !important; animation: none !important; }
  .ht-frame { width: 1920px !important; height: 1080px !important; max-height: none !important; aspect-ratio: auto !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; }
  .ht-controls { visibility: hidden; } .ht-bar { padding-top: 24px !important; }
  .ht-card.in, .ht-zeb { animation: none !important; }
  .ht-text { font-size: 3rem !important; } .ht-card.big .ht-text { font-size: 5.2rem !important; } .ht-tag { font-size: 1.5rem !important; }
  .ht-card { padding: 48px 56px !important; border-radius: 28px !important; }
  .ht-credit { font-size: 1.05rem !important; bottom: 28px !important; right: 36px !important; }` });
for (const id of ids) {
  const dir = `${outDir}/${id}`;
  mkdirSync(dir, { recursive: true });
  await p.evaluate((x) => { const s = document.getElementById("game-select"); s.value = x; s.dispatchEvent(new Event("change")); }, id);
  await p.click("#btn-howto");
  await p.waitForSelector("#howto .ht-text");
  await p.evaluate(() => document.querySelector("#howto [data-a=play]").click()); // pause auto-play; we step manually
  const total = Number((await p.$eval("#howto .ht-pos", (e) => e.textContent)).split("/")[1]);
  const lines = [];
  for (let k = 0; k < total; k++) {
    if (k) await p.evaluate(() => document.querySelector("#howto [data-a=next]").click());
    await p.evaluate(() => document.querySelector("#howto [data-a=play]").click()); // next resumes play; pause again
    await p.evaluate(() => { document.querySelectorAll(".ht-bar i").forEach((b, i, all) => { b.style.transition = "none"; }); });
    await p.waitForTimeout(250);
    const tag = await p.innerText("#howto .ht-tag");
    const text = await p.innerText("#howto .ht-text");
    // Progress bar: scenes before this one full, this one empty (the video adds no bar animation).
    await p.evaluate((k) => document.querySelectorAll(".ht-bar i").forEach((b, i) => (b.style.width = i < k ? "100%" : i === k ? "50%" : "0%")), k);
    await p.locator("#howto .ht-frame").screenshot({ path: `${dir}/scene_${String(k).padStart(2, "0")}.png` });
    const tagWord = tag.replace(/ · .*/, "").toLowerCase().replace(/^./, (c) => c.toUpperCase());
    // Spoken lines read naturally: "First, set up." / "Now, your turn." / "Next." instead of repeating the card tag.
    const kind = tag.replace(/ · .*/, "").toLowerCase();
    const first = / 1 of /i.test(tag.replace(/·/g, " "));
    let say;
    if (k === 0) say = `How to play ${text}.`;
    else if (k === total - 1) say = text;
    else if (kind === "set up") say = first ? `First, set up. ${text}` : `Next. ${text}`;
    else if (kind === "on your turn") say = first ? (/^on your turn/i.test(text) ? text : `Now, your turn. ${text}`) : `Then. ${text}`;
    else if (kind === "you need") say = `You'll need: ${text}`;
    else say = `${tagWord}. ${text}`;
    lines.push(say);
  }
  writeFileSync(`${dir}/lines.json`, JSON.stringify(lines, null, 1));
  await p.keyboard.press("Escape");
  console.log("frames", id, total);
}
await b.close();
