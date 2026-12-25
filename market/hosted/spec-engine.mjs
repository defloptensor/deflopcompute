export const glyphs = [
  "0e11131119110e",
  "040c040404040e",
  "0e11010204081f",
  "1e01010e01011e",
  "02060a121f0202",
  "1f10101e01011e",
  "0e10101e11110e",
  "1f010204080808",
  "0e11110e11110e",
  "0e11110f01010e",
].map((s) =>
  s
    .match(/../g)
    .flatMap((v) =>
      [16, 8, 4, 2, 1].map((bit) => Number(Boolean(parseInt(v, 16) & bit))),
    ),
);
export const width = 48;
export const unitCost = 36; // 35 input MACs and one output MAC
export function advance(model, input, from, to, score) {
  for (let i = from; i < to; i++) {
    const { w, b, v } = model.units[i];
    let z = b;
    for (let j = 0; j < input.length; j++) z += w[j] * input[j];
    score += v / (1 + Math.exp(-z));
  }
  // Each uncomputed sigmoid lies in [0,1]. Leave slack for rounding.
  let low = score,
    high = score;
  for (let i = to; i < width; i++) {
    const v = model.units[i].v;
    low += Math.min(0, v);
    high += Math.max(0, v);
  }
  return { score, low: low - 1e-9, high: high + 1e-9 };
}
export async function race(models, input, step, execute, update = () => {}) {
  if (
    ![4, 8, 16, 48].includes(step) ||
    input.length !== 35 ||
    !input.every((x) => x === 1 || x === 0)
  )
    throw Error("Invalid experiment");
  const states = models.map(({ bias }, id) => ({ id, score: bias, used: 0 }));
  const rounds = [];
  for (let start = 0; start < width; start += step) {
    const active = states.filter((s) => !s.cut);
    await Promise.all(
      active.map(async (s) => {
        Object.assign(s, await execute(s.id, start, start + step, s.score), {
          used: start + step,
        });
      }),
    );
    const floor = Math.max(...active.map((s) => s.low));
    for (const s of active) if (s.high < floor && s.used < width) s.cut = true;
    const snapshot = states.map((s) => ({ ...s }));
    rounds.push(snapshot);
    update(snapshot);
  }
  const winner = states
    .filter((s) => !s.cut)
    .reduce((a, b) => (a.score >= b.score ? a : b));
  return {
    digit: winner.id,
    score: winner.score,
    macs: unitCost * states.reduce((n, s) => n + s.used, 0),
    rounds,
  };
}
