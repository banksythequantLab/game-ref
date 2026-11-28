// Pre-writes a beginner lesson for every built-in game, using the app's own teach() (Firebase AI Logic) through the
// local dev server, and saves them to public/lessons.json so "Watch how to play" works offline from the first launch.
// Run: npm run dev (in another window), then: node tools/make-lessons.mjs [--redo]
import { chromium } from "playwright";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const OUT = process.env.LESSONS_OUT ?? new URL("../public/lessons.json", import.meta.url);
const done = existsSync(OUT) && !process.argv.includes("--redo") ? JSON.parse(readFileSync(OUT, "utf8")) : {};
const b = await chromium.launch({ channel: "chrome" });
const open = async () => {
  const p = await b.newPage();
  await p.goto("http://localhost:5173/", { waitUntil: "networkidle" });
  await p.waitForFunction(() => typeof window.__lessonFor === "function" && window.__gameIds().length > 50);
  return p;
};
const first = await open();
const ids = (await first.evaluate(() => window.__gameIds())).filter((id) => !done[id]);
console.log(`${ids.length} lessons to write (${Object.keys(done).length} already done)`);
const pages = [first, await open(), await open()];
let n = 0;
const save = () => writeFileSync(OUT, JSON.stringify(done));
await Promise.all(pages.map(async (p) => {
  while (ids.length) {
    const id = ids.shift();
    const t0 = Date.now();
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const l = await p.evaluate((x) => window.__lessonFor(x), id);
        if (!l?.goal || !(l.setup?.length + l.turn?.length)) throw new Error("empty lesson");
        done[id] = l; save();
        console.log(`ok ${++n} ${id} ${((Date.now() - t0) / 1000).toFixed(0)}s steps=${l.setup.length + l.turn.length}`);
        break;
      } catch (e) {
        console.log(`retry ${attempt} ${id}: ${String(e.message ?? e).slice(0, 120)}`);
        await p.waitForTimeout(5000 * attempt);
      }
    }
  }
}));
console.log(`DONE ${Object.keys(done).length} lessons -> public/lessons.json`);
await b.close();
