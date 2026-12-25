import { glyphs, race, advance } from "./spec-engine.mjs";
import models from "./spec-model.json" with { type: "json" };
const $ = (s) => document.getElementById("sp" + s);
const execute =
  (x) =>
  (id, ...args) =>
    advance(models[id], x, ...args);
async function digest(x) {
  const data = new TextEncoder().encode(JSON.stringify(x));
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}
async function evidence(input, step, fast, full) {
  if (fast.digit !== full.digit || Math.abs(fast.score - full.score) > 1e-8)
    throw Error("Baseline disagreement.");
  return {
    version: 1,
    input,
    step,
    model: await digest(models),
    digit: fast.digit,
    macs: fast.macs,
    baseline: full.macs,
    rounds: fast.rounds.map((row) => row.map((s) => [s.used, !!s.cut])),
  };
}
function pool() {
  const workers = [],
    queue = [];
  let failure;
  function fail(err) {
    failure = err;
    for (const w of workers) {
      w.terminate();
      w.job?.reject(err);
    }
    for (const job of queue.splice(0)) job.reject(err);
  }
  function dispatch(w) {
    if (w.job || !queue.length) return;
    w.job = queue.shift();
    w.postMessage(w.job.data);
  }
  try {
    for (let i = 0; i < Math.min(4, navigator.hardwareConcurrency || 2); i++) {
      const w = new Worker("/spec-worker.js", { type: "module" });
      workers.push(w);
      w.onerror = () => fail(Error("Could not load inference workers."));
      w.onmessage = (e) => {
        w.job.resolve(e.data);
        w.job = null;
        dispatch(w);
      };
    }
  } catch (e) {
    fail(e);
    throw e;
  }
  return {
    fail,
    run: (input) => (id, start, end, score) =>
      new Promise((resolve, reject) => {
        if (failure) return reject(failure);
        queue.push({ data: { input, id, start, end, score }, resolve, reject });
        workers.forEach(dispatch);
      }),
    close: () => workers.forEach((w) => w.terminate()),
  };
}
function plot(row = [], winner) {
  const c = $("Graph").getContext("2d");
  c.clearRect(0, 0, 900, 620);
  c.lineWidth = 3;
  c.font = "24px monospace";
  for (let i = 0; i < 10; i++) {
    const state = row[i],
      y = 46 + i * 58,
      end = 187 + (445 * (state?.used || 0)) / 48;
    const color = i === winner ? "#8df5b7" : state?.cut ? "#85878e" : "#ff6a32";
    c.strokeStyle = "#34353a";
    c.beginPath();
    c.moveTo(187, y);
    c.lineTo(632, y);
    c.stroke();
    c.strokeStyle = color;
    c.beginPath();
    c.moveTo(8, 307);
    c.bezierCurveTo(90, 307, 42, y, 126, y);
    c.stroke();
    c.fillStyle = "#fafafa";
    c.fillText(i, 145, y + 8);
    c.fillStyle = color;
    c.fillRect(187, y - 3, end - 187, 6);
    c.beginPath();
    c.arc(end, y, 8, 0, Math.PI * 2);
    c.fill();
    c.fillText(
      (state?.used || 0) +
        "/48 " +
        (i === winner
          ? "WIN"
          : state?.cut
            ? "STOP"
            : state?.used === 48
              ? "FULL"
              : state
                ? "RUN"
                : "READY"),
      656,
      y + 8,
    );
  }
}
export function setupSpec() {
  let input, receipt, fast, interval;
  const initial = "Run both paths to compare predictions and work.";
  function reset() {
    clearInterval(interval);
    receipt = fast = null;
    $("Replay").disabled = $("Save").disabled = true;
    $("Fast").textContent = $("Full").textContent = "—";
    $("Status").textContent = initial;
    $("Round").textContent = "10 candidates · 48 units each";
    plot();
  }
  function pixels() {
    $("Pixels").replaceChildren(
      ...input.map((v, i) => {
        const b = document.createElement("button");
        b.setAttribute("aria-label", "Pixel " + (i + 1));
        b.setAttribute("aria-pressed", !!v);
        b.onclick = () => {
          input[i] ^= 1;
          b.setAttribute("aria-pressed", !!input[i]);
          $("Digit").value = "";
          reset();
        };
        return b;
      }),
    );
  }
  function replay() {
    clearInterval(interval);
    let i = 0;
    function tick() {
      const row = fast.rounds[i++],
        done = i === fast.rounds.length;
      plot(row, done ? fast.digit : undefined);
      $("Round").textContent =
        "Replay · " +
        i +
        "/" +
        fast.rounds.length +
        " · " +
        row.filter((s) => s.cut).length +
        " stopped";
      if (done) clearInterval(interval);
    }
    interval = setInterval(tick, 250);
    tick();
  }
  function busy(on) {
    for (const e of document.querySelectorAll(
      "#spPixels button,#spRun,#spStep,#spDigit,#spImport",
    ))
      e.disabled = on;
  }
  $("Digit").add(new Option("Custom", ""));
  $("Digit").options[0].disabled = true;
  glyphs.forEach((_, i) => $("Digit").add(new Option(i, i)));
  $("Digit").onchange = () => {
    input = glyphs[+$("Digit").value].slice();
    reset();
    pixels();
  };
  $("Digit").value = "4";
  $("Digit").onchange();
  $("Step").onchange = reset;
  $("Replay").onclick = replay;
  $("Run").onclick = async () => {
    reset();
    busy(true);
    let workers, timer;
    try {
      $("Status").textContent = "Running both paths…";
      workers = pool();
      timer = setTimeout(
        () => workers.fail(Error("Worker timeout. Retry the run.")),
        15000,
      );
      const run = workers.run(input),
        step = +$("Step").value;
      await Promise.all(models.map((_, i) => run(i, 0, 4, 0)));
      const start = performance.now(),
        full = await race(models, input, 48, run),
        mid = performance.now();
      fast = await race(models, input, step, run);
      const end = performance.now();
      receipt = await evidence(input, step, fast, full);
      const fmt = (r, t) =>
        r.macs.toLocaleString() + " MACs · " + t.toFixed(2) + " ms";
      $("Fast").textContent = fmt(fast, end - mid);
      $("Full").textContent = fmt(full, mid - start);
      $("Status").textContent =
        "Both predict " +
        fast.digit +
        " · " +
        (100 * (1 - fast.macs / full.macs)).toFixed(1) +
        "% fewer MACs.";
      $("Replay").disabled = $("Save").disabled = false;
      replay();
    } catch (e) {
      $("Status").textContent = e.message;
    } finally {
      clearTimeout(timer);
      workers?.close();
      busy(false);
    }
  };
  $("Save").onclick = () => {
    const a = document.createElement("a");
    a.download = "deFLOP-speculative-" + receipt.digit + ".json";
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(receipt)], { type: "application/json" }),
    );
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  $("Import").onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    reset();
    busy(true);
    try {
      if (file.size > 32000) throw Error("Invalid receipt");
      const r = JSON.parse(await file.text());
      if (!Array.isArray(r.input) || ![4, 8, 16].includes(r.step))
        throw Error("Invalid receipt");
      const run = execute(r.input),
        result = await race(models, r.input, r.step, run),
        full = await race(models, r.input, 48, run);
      const proof = await evidence(r.input, r.step, result, full);
      if (JSON.stringify(r) !== JSON.stringify(proof))
        throw Error("Receipt mismatch");
      input = r.input;
      fast = result;
      receipt = proof;
      $("Step").value = r.step;
      $("Digit").value = "";
      pixels();
      $("Fast").textContent = r.macs + " MACs";
      $("Full").textContent = r.baseline + " MACs";
      $("Status").textContent =
        "Receipt verified by replay · Prediction " + r.digit;
      $("Replay").disabled = $("Save").disabled = false;
      replay();
    } catch (e) {
      $("Status").textContent = "Verification failed · " + e.message;
    } finally {
      busy(false);
    }
  };
}
