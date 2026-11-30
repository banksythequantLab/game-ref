// Quick check that retrieval finds the right rule sections. Run: node tools/test-retrieve.ts
import { retrieve } from "../src/store.ts";
import { SAMPLES } from "../src/samples.ts";
const chess = SAMPLES.find((g) => g.id === "sample-chess")!;
const cases: [string, string][] = [
  ["Can I castle out of check?", "9"],
  ["Can I castle if my king was in check earlier but isn't now?", "9"],
  ["Can a pawn move backwards?", "6"],
  ["My pawn reached the last rank. Can I take a second queen?", "8"],
  ["Can I capture en passant two moves later?", "7"],
];
let ok = 0;
for (const [q, want] of cases) {
  const got = retrieve(chess, q).map((s) => s.id);
  const hit = got.slice(0, 3).includes(want);
  ok += +hit;
  console.log(hit ? "ok  " : "MISS", q, "->", got.join(","), `(want ${want} in top 3)`);
}
console.log(`${ok}/${cases.length}`);
