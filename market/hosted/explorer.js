import { inspect } from "./proofs.mjs";
const $ = (id) => document.getElementById(id),
  records = new Map();
let cursor,
  notice = "",
  busy = false;
const names = {
  mm: "Matrix multiplication",
  mlp: "Two-layer ReLU",
  attention: "Attention",
  mobilenet: "MobileNet classification",
};
function el(parent, tag, content, cls = "") {
  const v = document.createElement(tag);
  v.textContent = content;
  v.className = cls;
  parent.append(v);
  return v;
}
const ms = (j) => (j.result.us / 1000).toFixed(3) + " ms";
const title = (j) => names[j.op] || "Tensor job";
const link = (box, label, url) => {
  const a = el(box, "a", label);
  a.href = url;
  return a;
};
async function digest(data) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}
function select({ j, paid, envelope, file }) {
  const d = $("detail");
  d.replaceChildren();
  el(d, "small", paid ? "Paid network job" : "Free browser demo");
  el(d, "h2", title(j));
  el(d, "div", "✓ Ed25519 signature verified", "good");
  el(
    d,
    "p",
    paid
      ? "deFLOP signed this public summary after settlement."
      : "Signed locally by the demo browser. No payment or network provider.",
  );
  const dl = el(d, "dl", "");
  function field(k, v) {
    el(dl, "dt", k);
    return el(dl, "dd", v);
  }
  field("Job ID", j.id);
  field(
    paid ? "Receipt timestamp (UTC)" : "Completed (UTC)",
    new Date(j.created).toISOString(),
  );
  field("Reported execution time", ms(j));
  if (j.n)
    field(
      "Matrix size and iterations",
      j.n + " × " + j.n + " · " + j.steps + " iterations",
    );
  if (!paid) field("Browser backend", j.label);
  field(
    "Result check",
    j.result.verified
      ? "Model comparison passed"
      : "Maximum absolute error · " + j.result.maxError.toExponential(4),
  );
  el(field("Output SHA-256", ""), "code", j.result.sha256);
  el(field("Receipt signer", ""), "code", envelope.signer);
  if (paid) {
    field("Job price (USDC equivalent)", (j.amount / 1e6).toFixed(6));
    link(
      field("Finalized Solana transaction", ""),
      j.tx.pay,
      "https://explorer.solana.com/tx/" + j.tx.pay,
    );
  } else field("Settlement", "Free · no transaction");
  const controls = el(d, "div", "", "tools");
  el(controls, "button", "Download receipt").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(envelope)], { type: "application/json" }),
    );
    a.download = j.id + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const copy = el(controls, "button", "Copy link");
  copy.onclick = async () => {
    const url = location.href.split("#")[0] + "#" + j.id;
    try {
      await navigator.clipboard.writeText(url);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = url;
    }
  };
  el(d, "hr", "");
  el(d, "h2", "Check the output");
  const msg = el(
    d,
    "p",
    "Compare a file with the signed digest. Files stay in this browser.",
  );
  msg.id = "check";
  msg.role = "status";
  async function compare(bytes) {
    const ok = (await digest(bytes)) === j.result.sha256;
    msg.textContent = ok
      ? "✓ Output matches the signed SHA-256 hash."
      : "Hash mismatch. This file differs from the signed output.";
    msg.className = ok ? "good" : "bad";
  }
  if (file) {
    const row = el(d, "div", "", "tools");
    el(row, "button", "Verify demo output").onclick = async () => {
      try {
        const r = await fetch(file);
        if (!r.ok) throw Error();
        await compare(await r.arrayBuffer());
      } catch {
        msg.textContent = "Output unavailable.";
      }
    };
    link(row, "Download tensor", file).download = file.split("/").pop();
  }
  const label = el(d, "label", "Check a local file · up to 32 MB", "file");
  const input = el(label, "input", "");
  input.type = "file";
  input.onchange = async () => {
    const f = input.files[0];
    if (!f) return;
    if (f.size > 33554432) return (msg.textContent = "File too large.");
    await compare(await f.arrayBuffer());
  };
  el(
    d,
    "p",
    "Signatures authenticate the receipt. A hash match checks file integrity. Neither proves the hardware used or independently reproduces the computation.",
  );
}
function render() {
  const q = $("search").value.trim().toLowerCase(),
    filter = $("kind").value;
  const all = [...records.values()]
    .filter(
      ({ j, paid, envelope }) =>
        (!filter || filter === (paid ? "paid" : "demo")) &&
        [
          j.id,
          j.result.sha256,
          j.tx?.pay,
          envelope.signature,
          envelope.signer,
          title(j),
        ].some((s) => s?.toLowerCase().includes(q)),
    )
    .sort(
      (a, b) => Number(b.paid) - Number(a.paid) || b.j.created - a.j.created,
    );
  const area = $("records");
  area.replaceChildren();
  const id = location.hash.slice(1),
    active = all.find((x) => x.j.id === id) || (!id ? all[0] : null);
  $("status").textContent =
    all.length +
    " shown · " +
    [...records.values()].filter((x) => x.paid).length +
    " paid receipts loaded. " +
    notice;
  for (const r of all) {
    const { j, paid } = r,
      b = el(area, "button", "");
    b.setAttribute("aria-pressed", r === active);
    const top = el(b, "div", "", "row");
    el(top, "small", paid ? "Network · Paid" : "Browser demo");
    el(top, "span", ms(j), "tag");
    el(b, "strong", title(j));
    el(
      b,
      "div",
      j.id.slice(0, 14) +
        "…" +
        j.id.slice(-8) +
        "  /  " +
        (paid ? "Solana" : j.label),
      "tag",
    );
    b.onclick = () => {
      history.replaceState(null, "", "#" + j.id);
      render();
      if (innerWidth < 760) $("detail").scrollIntoView({ behavior: "smooth" });
    };
  }
  if (active) select(active);
  else
    $("detail").textContent = id
      ? "Receipt unavailable. Clear the search or refresh."
      : "No matching receipts.";
  $("more").hidden = !cursor;
}
async function network(opts) {
  const r = await fetch("/api/exchange", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "proofs", ...opts }),
  });
  if (!r.ok) throw Error();
  const page = await r.json();
  for (const e of page.records) {
    const rec = inspect(e, page.signer);
    if (!rec.paid) throw Error();
    records.set(rec.j.id, rec);
  }
  return page.cursor;
}
async function load(more = false) {
  if (busy) return;
  busy = true;
  notice = "Checking public records…";
  try {
    if (!more) {
      records.clear();
      cursor = null;
      await Promise.all(
        ["cpu", "webgl", "relu"].map(async (n) => {
          const e = await (await fetch("/proofs/" + n + ".json")).json();
          const rec = inspect(e);
          records.set(rec.j.id, { ...rec, file: "/proofs/" + n + ".f32" });
        }),
      );
    }
    render();
    cursor = await network({ cursor });
    const id = location.hash.slice(1);
    if (!more && /^\d{13}[a-f0-9]{48}$/.test(id) && !records.has(id))
      await network({ id });
    notice = "Only paid jobs approved by both parties appear here.";
  } catch {
    notice =
      "Some receipts could not be loaded or verified. Showing available records only.";
  } finally {
    busy = false;
    render();
  }
}
$("more").onclick = () => load(true);
$("refresh").onclick = () => load();
$("search").oninput = $("kind").onchange = () => {
  history.replaceState(null, "", location.pathname);
  render();
};
window.onhashchange = () => load();
load();
