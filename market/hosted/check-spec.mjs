import { glyphs, race, advance } from "./spec-engine.mjs";
import models from "./spec-model.json" with { type: "json" };
import assert from "node:assert/strict";
for (const [i, x] of glyphs.entries()) {
  for (let flip = -1; flip < 35; flip++) {
    const input = x.slice();
    if (flip >= 0) input[flip] ^= 1;
    const run = (id, ...args) => advance(models[id], input, ...args);
    const full = await race(models, input, 48, run);
    if (flip < 0) assert.equal(full.digit, i);
    for (const step of [4, 8, 16]) {
      const actual = await race(models, input, step, run);
      assert.equal(actual.digit, full.digit);
      assert.equal(actual.score, full.score);
      assert.ok(actual.macs <= full.macs);
      for (const round of actual.rounds)
        for (const state of round) {
          const v = full.rounds[0][state.id].score;
          assert.ok(v >= state.low && v <= state.high);
        }
    }
  }
}
console.log("1080 comparisons passed");
