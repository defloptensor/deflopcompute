// Rebuild the fixed demo models from synthetic glyphs. No external dataset.
import { glyphs, width } from "./spec-engine.mjs";
import { writeFileSync } from "node:fs";
let seed = 942;
const random = () =>
  (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const models = glyphs.map((_, id) => {
  const units = Array.from({ length: width }, () => ({
    w: Array.from({ length: 35 }, () => random() - 0.5),
    v: random() - 0.5,
    b: 0,
  }));
  let bias = 0;
  const h = new Float64Array(width);
  for (let t = 0; t < 9000; t++) {
    const n = t % 3 === 0 ? id : Math.floor(random() * 10);
    const x = glyphs[n].map((v) => (random() < 0.04 ? 1 - v : v));
    let score = bias;
    units.forEach(({ w, v, b }, i) => {
      for (let j = 0; j < 35; j++) b += w[j] * x[j];
      h[i] = sigmoid(b);
      score += v * h[i];
    });
    const d = 0.075 * (Number(n === id) - sigmoid(score));
    bias += d;
    units.forEach((u, i) => {
      const g = d * u.v * h[i] * (1 - h[i]);
      u.b += g;
      u.v += d * h[i];
      for (let j = 0; j < 35; j++) u.w[j] += g * x[j];
    });
  }
  return { bias, units: units.sort((a, b) => Math.abs(b.v) - Math.abs(a.v)) };
});
writeFileSync(
  new URL("./spec-model.json", import.meta.url),
  JSON.stringify(models, (_, v) => (typeof v === "number" ? +v.toFixed(7) : v)),
);
