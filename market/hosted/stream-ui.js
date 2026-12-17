import { verifiedRows } from "./stream-client.mjs";
export function setupStream() {
  const el = (id) => document.getElementById("ts" + id),
    grid = el("Grid").getContext("2d");
  let ctl, report;
  el("Code").textContent = `// Save /stream-client.js as stream-client.mjs
import { hostedBatch } from "./stream-client.mjs";
const url = "${location.origin}/api/exchange?model=YOUR_ENDPOINT";
for await (const event of hostedBatch(url, process.env.DEFLOP_KEY, "batch_001", images)) {
  console.log(event.job, event.state, event.batchMicroUSDC);
  if (event.type === "output") console.log(event.predictions);
}`;
  const matrix = (m, n) =>
    Array.from({ length: m }, (_, i) =>
      Array.from({ length: n }, (_, j) =>
        Math.round(12 * Math.sin(i * 0.18 + j * 0.27 + i * j * 0.002)),
      ),
    );
  const clear = () => {
    grid.fillStyle = "#101419";
    grid.fillRect(0, 0, 960, 384);
  };
  clear();
  el("Stop").onclick = () => ctl?.abort();
  el("Save").onclick = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(report)], { type: "application/json" }),
    );
    link.download = "deflop-tensor.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  el("Run").onclick = async () => {
    ctl = new AbortController();
    const start = performance.now(),
      file = el("File").files[0];
    let first;
    for (const k of ["Run", "Save", "Size", "File"]) el(k).disabled = true;
    el("Stop").disabled = false;
    clear();
    el("Progress").value = 0;
    el("Count").textContent = "0 rows verified";
    el("Timing").textContent = "";
    el("Note").textContent = "Waiting for the first row…";
    try {
      if (file?.size > 210000) throw Error("File exceeds 210 KB.");
      const data = file
        ? JSON.parse(await file.text())
        : {
            inputs: matrix(+el("Size").value, 48),
            weights: matrix(48, 64),
            bias: Array(64).fill(0),
          };
      const rows = data.inputs.length,
        cols = data.bias.length;
      el("Progress").max = rows;
      report = { data, output: [] };
      for await (const { values, index } of verifiedRows(
        "/api/exchange",
        data,
        ctl.signal,
      )) {
        ctl.signal.throwIfAborted();
        first ??= Math.round(performance.now() - start);
        report.output.push(values);
        values.forEach((v, j) => {
          grid.fillStyle = v
            ? "rgba(255,102,48," + Math.min(1, 0.12 + Math.log1p(v) / 9) + ")"
            : "#20252b";
          grid.fillRect(
            (j * 960) / cols,
            (index * 384) / rows,
            960 / cols - 1,
            384 / rows - 1,
          );
        });
        el("Progress").value = index + 1;
        el("Count").textContent = index + 1 + " / " + rows + " rows verified";
        el("Timing").textContent =
          "First row " + first + " ms · " + cols + " channels";
        el("Note").textContent = "Checking activations in this browser…";
        await new Promise(requestAnimationFrame);
      }
      ctl.signal.throwIfAborted();
      el("Note").textContent =
        "All " +
        rows * cols +
        " values match · " +
        Math.round(performance.now() - start) +
        " ms including display · Free";
      el("Save").disabled = false;
    } catch (e) {
      el("Note").textContent = ctl.signal.aborted
        ? "Stopped. Partial output discarded."
        : e.message;
      report = null;
    } finally {
      for (const k of ["Run", "Size", "File"]) el(k).disabled = false;
      el("Stop").disabled = true;
    }
  };
}
