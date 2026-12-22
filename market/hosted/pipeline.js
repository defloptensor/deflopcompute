import {
  readCheckpoint,
  removeCheckpoint,
  storeCheckpoint,
  restoreCheckpoint,
  stageInput,
} from "./recovery.js";
import { split } from "./constants.mjs";
import nacl from "tweetnacl";
import bs58 from "bs58";

const ops = {
  mm: "Matrix multiply",
  mlp: "Two-layer ReLU",
  attention: "Attention",
};
const short = (x) => x.slice(0, 5) + "…" + x.slice(-5);
const demand = (n, op) => 2 * n ** 3 * (op === "mm" ? 1 : 2);
function save(data, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data]));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function worker(q, input, output) {
  return new Promise((resolve, reject) => {
    const w = new Worker("/pipeline-worker.js", { type: "module" });
    function end(result) {
      clearTimeout(timer);
      w.terminate();
      result.error ? reject(Error(result.error)) : resolve(result);
    }
    const timer = setTimeout(() => end({ error: "Worker timed out." }), 90000);
    w.onmessage = (e) => end(e.data);
    w.onerror = () => end({ error: "Worker unavailable. Try CPU." });
    w.postMessage({ q, input, output });
  });
}
function seedTensor(n, seed) {
  let s = seed + 1;
  return Float32Array.from({ length: n * n }, () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return (s / 2147483648 - 1) * Math.sqrt(3 / n);
  });
}
function valid(x, n) {
  if (x.length !== n * n || !x.every(Number.isFinite))
    throw Error("Expected " + n * n + " finite Float32 values.");
  return x;
}
function confirmed(j, node, run, inputHash) {
  if (
    j.buyer !== run.buyer ||
    j.provider !== node.provider ||
    j.id !== node.device ||
    j.inputHash !== inputHash ||
    j.amount !== node.amount ||
    j.op !== node.op ||
    j.n !== run.n ||
    j.seed !== node.seed ||
    j.steps !== 1 ||
    !j.pipeline
  )
    throw Error("Provider job does not match this stage.");
}
export function setupPipeline({
  api,
  check,
  user,
  price,
  hash,
  decode,
  encode,
  sync,
}) {
  const el = (id) => document.getElementById("tp" + id),
    canvas = el("Canvas");
  let graph,
    selected,
    pairs = [],
    run,
    busy = false,
    epoch = 0;
  const info = (s) => (el("Status").textContent = s);
  const by = (id) => graph.find((t) => t.id === id);
  let writes = Promise.resolve();
  const recovery = (message) => (el("Recovery").textContent = message);
  function persist(r) {
    if (!r.persist || r !== run) return Promise.resolve();
    const snapshot = structuredClone(r);
    writes = writes
      .then(() => storeCheckpoint(snapshot, hash))
      .then(() => {
        if (r === run)
          recovery(
            "Saved on device · " +
              snapshot.done.size +
              "/" +
              snapshot.stages.length +
              " verified · " +
              (r.buyer ? "Signed-in buyer" : "Local run"),
          );
      })
      .catch(() => {
        if (r === run)
          recovery(
            "Storage unavailable. Keep this tab open. No new checkpoint saved.",
          );
      });
    return writes;
  }
  function profile() {
    if (el("Profile").value === "browser") return null;
    check();
    return user();
  }
  el("Clear").onclick = async () => {
    try {
      const buyer = profile();
      if (
        !confirm(
          "Delete this profile’s saved checkpoint? Remote jobs and payments are unchanged.",
        )
      )
        return;
      if (run?.buyer === buyer) run.persist = false;
      await writes;
      await removeCheckpoint(buyer);
      el("Persist").checked = false;
      recovery("Checkpoint deleted. In-memory recovery active.");
    } catch (e) {
      recovery(e.message);
    }
  };
  el("Restore").onclick = async () => {
    const rev = epoch;
    try {
      if (
        run &&
        !confirm(
          "Replace the current graph with the saved checkpoint? Remote jobs remain unchanged.",
        )
      )
        return;
      busy = true;
      lock();
      const buyer = profile();
      recovery("Checking tensor hashes, dependencies and CPU references…");
      await writes;
      const r = await restoreCheckpoint(
        await readCheckpoint(buyer),
        buyer,
        hash,
        async (t, input, out, n) => {
          if (t.provider) {
            const j = await api("status", { id: t.device });
            confirmed(j, t, { buyer, n }, t.inputHash);
            if (
              j.status !== "Paid" ||
              !j.tx?.pay ||
              t.tx !== j.tx.pay ||
              j.result.sha256 !== t.outputHash ||
              !j.receipt ||
              j.receipt.signer !== t.receipt?.signer ||
              !nacl.sign.detached.verify(
                new TextEncoder().encode(j.receipt.payload),
                bs58.decode(j.receipt.signature),
                bs58.decode(j.receipt.signer),
              ) ||
              j.receipt.signature !== t.receipt?.signature ||
              j.receipt?.payload !== t.receipt?.payload
            )
              throw Error("Remote settlement mismatch.");
          }
          await worker(
            { op: t.op, n, seed: t.seed, steps: 1, alias: "cpu" },
            input,
            out,
          );
        },
      );
      if (rev !== epoch) return;
      r.persist = true;
      r.recoveredAt = new Date().toISOString();
      r.reusedStages = [...r.done.keys()];
      const complete = r.done.size === r.stages.length;
      if (!complete) delete r.finishedAt;
      else r.finishedAt ??= r.recoveredAt;
      run = r;
      graph = r.stages.map(({ id, op, device, parents }) => ({
        id,
        op,
        device,
        parents,
      }));
      pairs = r.stages
        .filter((t) => t.provider)
        .map((t) => ({ id: t.device, rate: t.rate, provider: t.provider }));
      selected = graph[0].id;
      el("File").value = "";
      el("Size").value = r.n;
      el("Seed").value = r.seed;
      el("Persist").checked = true;
      el("Run").textContent = complete ? "Edit pipeline" : "Resume pipeline";
      layout();
      render();
      recovery("Restored " + r.done.size + " verified stages · " + r.source);
      info(
        complete
          ? "Recovered completed run. Export the receipt or tensors."
          : "Review pending stages before resuming. No requests submitted.",
      );
    } catch (e) {
      recovery(e.message);
    } finally {
      busy = false;
      lock();
    }
  };
  async function replaceStage(r, t) {
    if (busy || run !== r || r.done.has(t.id)) return;
    try {
      busy = true;
      lock();
      check();
      if (user() !== r.buyer) throw Error("Sign in as the original buyer.");
      const old = await api("status", { id: t.device });
      if (
        old.id !== t.device ||
        old.provider !== t.provider ||
        old.buyer !== r.buyer ||
        !["Paired", "Requested", "Cancelled"].includes(old.status)
      )
        throw Error(
          "This job cannot be moved. Review its result or settlement.",
        );
      if (old.status === "Requested") confirmed(old, t, r, t.inputHash);
      const available = (await api("list")).ids.filter(
        (id) => !r.stages.some((s) => s.device === id),
      );
      const choices = [];
      for (let i = 0; i < available.length; i += 4) {
        const list = await Promise.allSettled(
          available.slice(i, i + 4).map((id) => api("status", { id })),
        );
        for (const { value: j } of list)
          if (
            j?.buyer === r.buyer &&
            j.protocol === 1 &&
            j.status === "Paired" &&
            j.expires > Date.now() &&
            j.provider !== t.provider
          )
            choices.push(j);
      }
      if (run !== r) return;
      const select = el("Backup" + t.id);
      select.replaceChildren(
        new Option("Browser CPU · Free", "cpu"),
        new Option("Browser GPU · Free", "webgl"),
      );
      for (const j of choices)
        select.add(
          new Option(
            short(j.provider) +
              " · " +
              price(Math.ceil((t.flops * j.rate) / 1e12)),
            j.id,
          ),
        );
      select.hidden = false;
      const apply = el("Switch" + t.id);
      apply.hidden = false;
      apply.onclick = async () => {
        if (busy || run !== r || r.done.has(t.id)) return;
        const next = choices.find((j) => j.id === select.value);
        if (
          !confirm(
            "Move stage " +
              t.id +
              " to " +
              (next
                ? next.provider +
                  " for " +
                  price(Math.ceil((t.flops * next.rate) / 1e12))
                : "the local " + select.value) +
              "? This cancels the old unfinished job. Resume to send input.",
          )
        )
          return;
        try {
          busy = true;
          lock();
          check();
          if (user() !== r.buyer) throw Error("Original buyer required.");
          if (next) {
            const j = await api("status", { id: next.id });
            if (
              j.buyer !== r.buyer ||
              j.status !== "Paired" ||
              j.rate !== next.rate ||
              j.provider !== next.provider ||
              j.expires <= Date.now()
            )
              throw Error("Replacement unavailable.");
          }
          if (run !== r) return;
          if (old.status !== "Cancelled") {
            const cancelled = await api("cancel", { id: t.device });
            if (cancelled.status !== "Cancelled")
              throw Error("Cancellation not confirmed.");
          }
          if (run !== r) return;
          if (next) pairs.push(next);
          const g = by(t.id);
          g.device = next?.id || select.value;
          (r.recoveries ??= []).push({
            stage: t.id,
            from: t.device,
            to: g.device,
            at: new Date().toISOString(),
            reason: "Reassigned",
          });
          Object.assign(t, quote(g), {
            device: g.device,
            status: "Queued",
            submitted: false,
          });
          delete t.error;
          delete t.startedAt;
          delete t.receipt;
          r.reconfirm = true;
          await persist(r);
          if (run === r) {
            render();
            info("Stage reassigned. Resume pipeline to continue.");
          }
        } catch (e) {
          info(e.message);
        } finally {
          busy = false;
          lock();
        }
      };
      info(
        choices.length + " alternate paired providers. Choose a device below.",
      );
    } catch (e) {
      info(e.message);
    } finally {
      busy = false;
      lock();
    }
  }
  function invalidate() {
    run = null;
    el("Results").replaceChildren();
    el("Save").disabled = true;
    el("Run").textContent = "Run pipeline";
    info("Ready · Select Run pipeline to begin.");
  }
  function reset() {
    epoch++;
    el("Persist").checked = false;
    recovery("In-memory recovery active");
    pairs = [];
    selected = 1;
    graph = ["mm", "mlp", "attention", "mm"].map((op, i) => ({
      id: i + 1,
      op,
      device: "webgl",
      parents: [[], [], [1, 2], [3]][i],
    }));
    el("File").value = "";
    el("Seed").value = 42;
    el("Size").value = "128";
    invalidate();
    layout();
    editor();
  }
  function layout() {
    const cols = [];
    for (const t of graph) {
      t.level = t.parents.length
        ? 1 + Math.max(...t.parents.map((i) => by(i).level))
        : 0;
      t.x = 25 + 203 * t.level;
      t.y = 24 + (cols[t.level] || 0) * 124;
      cols[t.level] = (cols[t.level] || 0) + 1;
    }
    for (const t of graph) t.y += 62 * (Math.max(...cols) - cols[t.level]);
    draw();
  }
  function lines() {
    const svg = canvas.querySelector("svg");
    svg.innerHTML = graph
      .flatMap((t) =>
        t.parents.map((id) => {
          const a = by(id),
            x = a.x + 172,
            y = a.y + 46,
            u = t.x,
            v = t.y + 46,
            d = Math.max(18, (u - x) / 2);
          return (
            '<path d="M' +
            x +
            " " +
            y +
            " C" +
            (x + d) +
            " " +
            y +
            " " +
            (u - d) +
            " " +
            v +
            " " +
            u +
            " " +
            v +
            '" stroke="' +
            (run?.done.has(id) ? "#95efc5" : "#ff601c") +
            '" stroke-width="2" fill="none"/>'
          );
        }),
      )
      .join("");
  }
  function draw() {
    canvas.style.width = Math.max(626, ...graph.map((t) => t.x + 200)) + "px";
    canvas.style.height = Math.max(272, ...graph.map((t) => t.y + 126)) + "px";
    canvas.innerHTML = '<svg width="100%" height="100%"></svg>';
    for (const t of graph) {
      const b = document.createElement("button");
      b.dataset.stage = t.id;
      b.style.left = t.x + "px";
      b.style.top = t.y + "px";
      b.setAttribute("aria-pressed", t.id === selected);
      const device =
        t.device === "webgl" ? "GPU" : t.device === "cpu" ? "CPU" : "Remote";
      b.innerHTML =
        "<small>0" +
        t.id +
        " · " +
        device +
        "</small><strong>" +
        ops[t.op] +
        "</strong><em></em>";
      b.querySelector("em").textContent =
        run?.stages.find((s) => s.id === t.id)?.status ||
        (!t.parents.length ? "Input tensor" : "From " + t.parents.join(" + "));
      let drag,
        connecting = false;
      const port = document.createElement("span");
      port.className = "tpPort";
      port.title = "Drag to a later stage to connect or remove this input";
      b.append(port);
      b.onpointerdown = (e) => {
        if (busy) return;
        connecting = e.target === port && !run;
        drag = [e.clientX - t.x, e.clientY - t.y];
        b.setPointerCapture(e.pointerId);
      };
      b.onpointermove = (e) => {
        if (!drag) return;
        if (connecting) {
          lines();
          const rect = canvas.getBoundingClientRect();
          const link = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "line",
          );
          for (const [k, v] of Object.entries({
            x1: t.x + 172,
            y1: t.y + 46,
            x2: e.clientX - rect.left,
            y2: e.clientY - rect.top,
            stroke: "#95efc5",
            "stroke-width": 2,
            "stroke-dasharray": "5 4",
          }))
            link.setAttribute(k, v);
          canvas.querySelector("svg").append(link);
          return;
        }
        t.x = Math.round(
          Math.max(10, Math.min(canvas.clientWidth - 185, e.clientX - drag[0])),
        );
        t.y = Math.round(
          Math.max(8, Math.min(canvas.clientHeight - 100, e.clientY - drag[1])),
        );
        b.style.left = t.x + "px";
        b.style.top = t.y + "px";
        lines();
      };
      b.onpointercancel = () => {
        drag = null;
        connecting = false;
        lines();
      };
      b.onpointerup = (e) => {
        drag = null;
        if (!connecting || busy || run) return;
        connecting = false;
        lines();
        const target = by(
          Number(
            document
              .elementFromPoint(e.clientX, e.clientY)
              ?.closest("[data-stage]")?.dataset.stage,
          ),
        );
        if (!target || target.id <= t.id)
          return info("Connect to a higher stage number to avoid cycles.");
        if (target.parents.includes(t.id))
          target.parents = target.parents.filter((id) => id !== t.id);
        else if (target.parents.length < 2) target.parents.push(t.id);
        else return info("Already two inputs. Disconnect one first.");
        selected = target.id;
        invalidate();
        draw();
        editor();
      };
      b.onclick = () => {
        if (!busy) {
          selected = t.id;
          draw();
          editor();
        }
      };
      canvas.append(b);
    }
    lines();
  }
  function editor() {
    const t = by(selected),
      box = el("Edit");
    box.innerHTML = "<b>Stage 0" + t.id + '</b><div class="tpbar"></div>';
    const bar = box.lastChild;
    function field(title, values, v, change) {
      const label = document.createElement("label"),
        s = document.createElement("select");
      label.textContent = title;
      s.dataset.field = title;
      for (const [key, text] of values) s.add(new Option(text, key));
      s.value = String(v);
      s.disabled = busy || !!run;
      s.onchange = () => {
        change(s.value);
        invalidate();
        draw();
        editor();
      };
      label.append(s);
      bar.append(label);
    }
    field("Operation", Object.entries(ops), t.op, (v) => (t.op = v));
    const sources = graph
      .filter((a) => a.id < t.id)
      .map((a) => [a.id, "Stage " + a.id]);
    if (sources.length)
      field(
        "Input",
        [["", "Input tensor"], ...sources],
        t.parents[0] || "",
        (v) => (t.parents = v ? [+v] : []),
      );
    if (t.parents.length && sources.length > 1)
      field(
        "Average with",
        [["", "None"], ...sources.filter(([k]) => k !== t.parents[0])],
        t.parents[1] || "",
        (v) => (t.parents = v ? [t.parents[0], +v] : [t.parents[0]]),
      );
    field(
      "Device",
      [
        ["webgl", "Browser GPU"],
        ["cpu", "Browser CPU"],
        ...pairs
          .filter((p) => !graph.some((a) => a !== t && a.device === p.id))
          .map((p) => [
            p.id,
            short(p.provider) +
              " / " +
              p.id.slice(-6) +
              " · " +
              price(p.rate) +
              "/TFLOP",
          ]),
      ],
      t.device,
      (v) => (t.device = v),
    );
    const remove = document.createElement("button");
    remove.textContent = "Remove";
    remove.disabled =
      busy ||
      !!run ||
      graph.length === 1 ||
      graph.some((x) => x.parents.includes(t.id));
    remove.onclick = () => {
      graph = graph.filter((x) => x !== t);
      selected = graph[0].id;
      invalidate();
      layout();
      editor();
    };
    bar.append(remove);
    const quotes = graph.map(quote);
    el("Totals").textContent =
      graph.length +
      " stages · " +
      quotes.filter((x) => x.amount).length +
      " remote · " +
      price(quotes.reduce((a, t) => a + t.amount, 0)) +
      " total · " +
      price(quotes.reduce((a, t) => a + t.net, 0)) +
      " provider net";
  }
  function quote(t) {
    const pair = pairs.find((p) => p.id === t.device);
    const flops = demand(+el("Size").value, t.op);
    const amount = pair ? Math.ceil((flops * pair.rate) / 1e12) : 0;
    return {
      flops,
      provider: pair?.provider || null,
      rate: pair?.rate || 0,
      amount,
      ...(amount ? split(amount) : { fee: 0, net: 0, reserve: 0 }),
    };
  }
  el("Layout").onclick = layout;
  el("Reset").onclick = () => {
    if (
      !run ||
      confirm(
        "Clear this graph and its local outputs? Existing remote jobs remain in Remote jobs.",
      )
    ) {
      reset();
      lock();
    }
  };
  el("Add").onclick = () => {
    if (graph.length >= 8 || graph.at(-1).id >= 8)
      return info("Maximum eight stages. Remove the last stage or reset.");
    const next = graph.at(-1).id + 1;
    graph.push({ id: next, parents: [selected], device: "webgl", op: "mm" });
    selected = next;
    invalidate();
    layout();
    editor();
    canvas.parentNode.scrollLeft = by(next).x;
  };
  el("Cpu").onclick = () => {
    graph.forEach((t) => (t.device = "cpu"));
    invalidate();
    draw();
    editor();
  };
  for (const k of ["Size", "Seed", "File"])
    el(k).onchange = () => {
      invalidate();
      editor();
    };
  el("Login").onclick = () => document.getElementById("login").scrollIntoView();
  el("Pair").onclick = () =>
    document.getElementById("pairing").scrollIntoView();
  el("Load").onclick = async () => {
    try {
      check();
      busy = true;
      lock();
      const rev = epoch,
        ids = (await api("list")).ids,
        list = [];
      for (let i = 0; i < ids.length; i += 4)
        list.push(
          ...(await Promise.all(
            ids.slice(i, i + 4).map((id) => api("status", { id })),
          )),
        );
      if (epoch !== rev) return;
      pairs = list.filter(
        (j) =>
          j.buyer === user() &&
          j.protocol === 1 &&
          j.status === "Paired" &&
          j.expires > Date.now(),
      );
      for (const t of graph)
        if (
          !["webgl", "cpu"].includes(t.device) &&
          !pairs.some((x) => x.id === t.device)
        )
          t.device = "webgl";
      draw();
      info(
        pairs.length +
          " paired jobs available. Select a stage and choose its device.",
      );
    } catch (e) {
      info(e.message);
    } finally {
      busy = false;
      lock();
    }
  };
  function lock() {
    for (const k of ["Size", "Seed", "File", "Add", "Cpu", "Load"])
      el(k).disabled = busy || !!run;
    el("Reset").disabled = el("Run").disabled = el("Layout").disabled = busy;
    el("Save").disabled = busy || !run;
    el("Restore").disabled =
      el("Profile").disabled =
      el("Clear").disabled =
        busy;
    el("Persist").disabled = busy || !!run;
    editor();
  }
  function render() {
    draw();
    const box = el("Results");
    box.replaceChildren();
    for (const t of run.stages) {
      const entry = document.createElement("div");
      entry.className = "tpEntry";
      const text = document.createElement("div");
      text.textContent = t.id + " · " + ops[t.op] + " · " + t.status;
      const line = document.createElement("small");
      line.textContent =
        (t.provider ? short(t.provider) : t.device) +
        " · " +
        price(t.amount) +
        " cost · " +
        price(t.net) +
        (t.tx ? " earned" : " expected net");
      if (!t.provider) line.textContent = t.device + " · Local · Free";
      if (t.outputHash)
        line.textContent +=
          " · " +
          (t.us / 1000).toFixed(2) +
          " ms · max error " +
          t.maxError.toExponential(2) +
          " · SHA-256 " +
          short(t.outputHash);
      const moves = run.recoveries?.filter((x) => x.stage === t.id);
      if (moves?.length)
        line.textContent +=
          " · Recovered from " +
          (moves.at(-1).from === "webgl"
            ? "browser GPU"
            : short(moves.at(-1).from));
      if (t.error) line.textContent += " · " + t.error;
      text.append(line);
      entry.append(text);
      function button(label, fn) {
        const b = document.createElement("button");
        b.textContent = label;
        b.onclick = fn;
        entry.append(b);
      }
      if (t.provider && t.submitted)
        button("Review job", async () => {
          try {
            check();
            await sync(t.device);
            document.getElementById("remoteJobs").scrollIntoView();
          } catch (e) {
            info(e.message);
          }
        });
      if (
        t.provider &&
        !run.done.has(t.id) &&
        !t.tx &&
        !t.receipt &&
        ["Awaiting GPU", "Stopped", "Queued", "Running"].includes(t.status)
      ) {
        const ownerRun = run;
        button("Find backup", () => replaceStage(ownerRun, t));
        const select = document.createElement("select"),
          apply = document.createElement("button");
        select.id = "tpBackup" + t.id;
        select.setAttribute("aria-label", "Backup for stage " + t.id);
        apply.id = "tpSwitch" + t.id;
        apply.textContent = "Move stage";
        select.hidden = apply.hidden = true;
        entry.append(select, apply);
      }
      if (run.done.has(t.id))
        button("Download F32", () =>
          save(run.done.get(t.id), "stage-" + t.id + ".f32"),
        );
      box.append(entry);
    }
  }
  async function dispatch(r, t, input) {
    const guard = () => {
      if (run !== r) throw Error("Run closed.");
    };
    t.status = "Running";
    delete t.error;
    t.startedAt ??= new Date().toISOString();
    render();
    const q = { op: t.op, n: r.n, seed: t.seed, steps: 1, alias: t.device };
    t.inputHash = await hash(input);
    guard();
    let result;
    if (!t.provider) {
      try {
        result = await worker(q, input);
      } catch (error) {
        guard();
        if (t.device !== "webgl") throw error;
        t.status = "Retrying on CPU";
        render();
        result = await worker({ ...q, alias: "cpu" }, input);
        guard();
        (r.recoveries ??= []).push({
          stage: t.id,
          from: "webgl",
          to: "cpu",
          at: new Date().toISOString(),
          reason: error.message,
        });
        by(t.id).device = t.device = "cpu";
        recovery("GPU failed · Stage " + t.id + " recovered on CPU");
      }
    } else {
      check();
      if (user() !== r.buyer) throw Error("Sign in as the original buyer.");
      let j = await api("status", { id: t.device });
      guard();
      if (j.status === "Paired") {
        if (
          j.provider !== t.provider ||
          j.rate !== t.rate ||
          j.buyer !== r.buyer ||
          j.expires < Date.now()
        )
          throw Error("Pair unavailable.");
        t.submitted = true;
        j = await api("request", {
          id: t.device,
          op: t.op,
          seed: t.seed,
          steps: 1,
          n: r.n,
          amount: t.amount,
          cap: t.amount,
          pipeline: true,
          input: encode(new Uint8Array(input.buffer)),
          inputHash: t.inputHash,
        });
      }
      guard();
      confirmed(j, t, r, t.inputHash);
      t.submitted = true;
      if (
        j.status === "Cancelled" ||
        (j.status === "Requested" && j.expires < Date.now())
      )
        throw Error("Job expired or cancelled. Pair a new job.");
      t.status = j.status;
      if (j.status === "Review") t.status = "Review payment";
      if (j.status === "Requested") t.status = "Awaiting GPU";
      if (j.receipt) {
        const c = j.receipt;
        if (
          !nacl.sign.detached.verify(
            new TextEncoder().encode(c.payload),
            bs58.decode(c.signature),
            bs58.decode(c.signer),
          )
        )
          throw Error("Receipt signature failed.");
        const signed = JSON.parse(c.payload);
        confirmed(signed, t, r, t.inputHash);
        if (signed.result.sha256 !== j.result.sha256)
          throw Error("Receipt mismatch.");
        t.receipt = c;
      }
      if (j.status !== "Paid") {
        render();
        return;
      }
      if (!t.receipt || !j.tx?.pay) throw Error("Missing receipt or payment.");
      t.tx = j.tx.pay;
      const bytes = decode((await api("download", { id: t.device })).output);
      guard();
      if ((await hash(bytes)) !== j.result.sha256)
        throw Error("Downloaded output failed SHA-256.");
      const output = valid(new Float32Array(bytes.buffer), r.n);
      result = {
        ...(await worker(q, input, output)),
        result: output,
        us: j.result.us,
      };
    }
    guard();
    const values = valid(result.result, r.n);
    Object.assign(t, {
      us: result.us,
      maxError: result.maxError,
      outputHash: await hash(values),
      status: "Verified",
      finishedAt: new Date().toISOString(),
    });
    guard();
    r.done.set(t.id, values);
    await persist(r);
    guard();
    render();
  }
  el("Run").onclick = async () => {
    const rev = epoch;
    try {
      busy = true;
      lock();
      if (run?.finishedAt) {
        pairs = pairs.filter((p) => !run.stages.some((t) => p.id === t.device));
        for (const t of graph)
          if (!["webgl", "cpu"].includes(t.device)) t.device = "webgl";
        invalidate();
        draw();
        return;
      }
      if (!run) {
        const n = +el("Size").value,
          seed = el("Seed").valueAsNumber,
          file = el("File").files[0];
        if (!el("Seed").checkValidity() || !Number.isInteger(seed))
          throw Error("Enter an integer seed from 0 to 2147483647.");
        if (file && file.size !== 4 * n * n)
          throw Error("Expected exactly " + 4 * n * n + " bytes.");
        const input = valid(
          file
            ? new Float32Array(await file.arrayBuffer())
            : seedTensor(n, seed),
          n,
        );
        const stages = graph.map(({ id, op, device, parents }) => ({
          id,
          op,
          device,
          parents,
          seed: (seed + id) % 2147483648,
          status: "Queued",
          ...quote(by(id)),
        }));
        const remote = stages.filter((t) => t.provider);
        if (remote.length) {
          check();
          if (
            !confirm(
              "Share stage tensors with the service and paired providers?\n" +
                remote
                  .map(
                    (t) =>
                      "Stage " +
                      t.id +
                      " · " +
                      t.provider +
                      " · " +
                      price(t.amount),
                  )
                  .join("\n") +
                "\nEach payment requires separate approval.",
            )
          )
            return;
        }
        const inputHash = await hash(input);
        if (rev !== epoch) return;
        run = {
          persist: el("Persist").checked,
          version: 1,
          n,
          seed,
          source: file ? "Float32 file" : "Seeded",
          inputHash,
          startedAt: new Date().toISOString(),
          buyer: remote.length ? user() : null,
          stages,
          input,
          done: new Map(),
        };
      }
      const r = run;
      if (r.recoveredAt || r.reconfirm) {
        const pending = r.stages.filter((t) => t.provider && !r.done.has(t.id));
        if (pending.length) {
          check();
          if (user() !== r.buyer) throw Error("Sign in as the original buyer.");
          if (
            !confirm(
              "Resume these remote stages and share input tensors for unfinished requests? Payment remains separate.\n" +
                pending
                  .map(
                    (t) =>
                      "Stage " +
                      t.id +
                      " · " +
                      t.provider +
                      " · " +
                      price(t.amount),
                  )
                  .join("\n"),
            )
          )
            return;
        }
        r.reconfirm = false;
      }
      el("Profile").value = r.buyer ? "wallet" : "browser";
      await persist(r);
      if (run !== r) return;
      info("Checking stage outputs against CPU references…");
      render();
      const promises = new Map();
      for (const t of r.stages) {
        promises.set(
          t.id,
          (async () => {
            if (r.done.has(t.id)) return;
            await Promise.all(t.parents.map((id) => promises.get(id)));
            if (run !== r || !t.parents.every((id) => r.done.has(id))) return;
            const input = stageInput(r, t);
            try {
              await dispatch(r, t, input);
            } catch (e) {
              t.status = "Stopped";
              t.error = e.message;
            }
          })(),
        );
      }
      await Promise.all(promises.values());
      if (run !== r) return;
      const done = r.done.size === r.stages.length;
      if (done) r.finishedAt = new Date().toISOString();
      await persist(r);
      if (run !== r) return;
      info(
        done
          ? "All " +
              r.done.size +
              " stages verified · Download a tensor or export the run."
          : "Check each stage below. Review any remote payments, then resume. Verified stages will be reused.",
      );
      el("Run").textContent = done ? "Edit pipeline" : "Resume pipeline";
      render();
    } catch (e) {
      info(e.message);
    } finally {
      busy = false;
      lock();
    }
  };
  el("Save").onclick = () => {
    const { input, done, ...report } = run;
    save(
      JSON.stringify(
        {
          ...report,
          unit: "micro-USDC",
          merge: "elementwise mean of two parents",
          steps: 1,
          verification: "abs(error) <= 0.0001 + 0.001 * abs(reference)",
          total: run.stages.reduce((v, t) => v + t.amount, 0),
          providerEarnings: run.stages
            .filter((t) => t.tx)
            .reduce((totals, t) => {
              totals[t.provider] = (totals[t.provider] || 0) + t.net;
              return totals;
            }, {}),
          paid: run.stages.reduce((v, t) => v + (t.tx ? t.amount : 0), 0),
        },
        null,
        2,
      ),
      "deflop-pipeline.json",
    );
  };
  // Read-only monitoring. Never cancel or replace a provider on a timeout alone.
  let polling = false;
  setInterval(async () => {
    const r = run;
    if (
      !r ||
      busy ||
      polling ||
      document.hidden ||
      r.finishedAt ||
      !r.buyer ||
      user() !== r.buyer
    )
      return;
    const waiting = r.stages.filter((t) => t.status === "Awaiting GPU");
    if (!waiting.length) return;
    polling = true;
    try {
      for (const t of waiting) {
        const j = await api("status", { id: t.device });
        if (run !== r || busy || j.id !== t.device) return;
        if (
          j.status === "Cancelled" ||
          (j.status === "Requested" && j.expires <= Date.now())
        ) {
          t.status = "Stopped";
          t.error = "Provider request cancelled or expired. Find a backup.";
          render();
          await persist(r);
        } else if (j.status !== "Requested") {
          info(
            "Stage " + t.id + " updated · Resume to check result and payment.",
          );
        } else if (Date.now() - Date.parse(t.startedAt) > 90000) {
          info(
            "Stage " +
              t.id +
              " has been waiting over 90 seconds. Keep waiting or find a backup.",
          );
        }
      }
    } catch {
      if (run === r && !busy)
        info("Provider status unavailable. Retry before moving a stage.");
    } finally {
      polling = false;
    }
  }, 30000);
  reset();
  return () => {
    reset();
    lock();
  };
}
