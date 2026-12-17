import { once } from "node:events";
import {
  setImmediate as yieldTurn,
  setTimeout as sleep,
} from "node:timers/promises";
import { createHash } from "node:crypto";

async function write(res, event) {
  if (res.destroyed) return false;
  if (!res.headersSent) {
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Cache-Control", "private, no-store, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
  }
  if (!res.write(JSON.stringify(event) + "\n")) {
    const controller = new AbortController();
    const close = () => controller.abort();
    res.once("close", close);
    try {
      await once(res, "drain", { signal: controller.signal });
    } finally {
      res.off("close", close);
    }
  }
  return !res.destroyed;
}

export async function tensorStream({ inputs, weights, bias }, res, check) {
  const matrix = (m, n) =>
    Array.isArray(m) &&
    m.length > 0 &&
    m.length <= 128 &&
    m.every(
      (row) =>
        Array.isArray(row) &&
        row.length === n &&
        row.every((v) => Number.isInteger(v) && Math.abs(v) <= 127),
    );
  const width = inputs?.[0]?.length,
    cols = bias?.length;
  check(
    width > 0 &&
      width <= 128 &&
      cols > 0 &&
      cols <= 128 &&
      matrix(inputs, width) &&
      matrix(weights, cols) &&
      weights.length === width &&
      matrix([bias], cols),
    "Expected compatible signed integer matrices (±127), up to 128 per axis.",
  );
  await write(res, {
    type: "start",
    shape: [inputs.length, cols],
    operator: "dense-relu",
    microUSDC: 0,
  });
  for (const [index, row] of inputs.entries()) {
    await yieldTurn();
    if (res.destroyed) return;
    const values = bias.slice();
    for (let k = 0; k < width; k++)
      for (let c = 0; c < cols; c++) values[c] += row[k] * weights[k][c];
    if (
      !(await write(res, {
        type: "row",
        index,
        values: values.map((v) => Math.max(0, v)),
      }))
    )
      return;
  }
  await write(res, { type: "done", rows: inputs.length, microUSDC: 0 });
  res.end();
}

// A stream never signs. Existing endpoint authorization, request deduplication,
// CPU checks and finalized payment checks apply on every read.
export async function modelStream(body, res, check, run) {
  let j = await run(
    body.job
      ? { action: "modelResult", job: body.job }
      : {
          action: "modelPredict",
          requestId: body.requestId,
          image: body.image,
        },
  );
  const until = Date.now() + 15000;
  while (!res.destroyed) {
    const { job, state, provider, microUSDC, inputHash } = j;
    if (state === "Paid") {
      const result = JSON.parse(j.receipt.payload);
      check(
        result.id === job &&
          result.inputHash === inputHash &&
          result.provider === provider &&
          result.amount === microUSDC &&
          result.result?.verified &&
          j.transaction &&
          createHash("sha256")
            .update(JSON.stringify(j.predictions))
            .digest("hex") === result.result.sha256,
        "Invalid output receipt.",
      );
      await write(res, { type: "output", ...j, settledMicroUSDC: microUSDC });
      break;
    }
    const resume =
      Date.now() >= until || !["Pending", "Requested"].includes(state);
    if (
      !(await write(res, {
        type: "status",
        job,
        state,
        provider,
        microUSDC,
        inputHash,
        settledMicroUSDC: 0,
        resume,
      }))
    )
      return;
    if (resume) break;
    await sleep(2000);
    if (res.destroyed) return;
    j = await run({ action: "modelResult", job });
  }
  res.end();
}
