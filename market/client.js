import { getWallets } from "@wallet-standard/app";
import bs58 from "bs58";
import nacl from "tweetnacl";
const $ = (x) => document.getElementById(x),
  money = (n) => (n / 1e6).toFixed(6) + " USDC",
  short = (a) => a.slice(0, 5) + "…" + a.slice(-5);
const esc = (x) =>
  String(x)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
let inputHash = null,
  uploading = false;
let data,
  account,
  wallet,
  off,
  selected,
  quote,
  net = {},
  revision = 0;
const wallets = getWallets();
async function api(path, p = {}) {
  const r = await fetch("/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(p),
  });
  const v = await r.json();
  if (!r.ok) throw Error(v.error);
  return v;
}
function alertBox(s = "") {
  $("alert").textContent = s;
  $("alert").hidden = !s;
  if (s) scrollTo(0, 0);
}
const safe = (fn) => async (e) => {
  alertBox();
  try {
    await fn(e);
  } catch (err) {
    alertBox(err.message);
  }
};
function reset() {
  off?.();
  off = null;
  wallet = account = null;
  $("wallet").textContent = "Connect wallet";
}
$("wallet").onclick = safe(async () => {
  if (wallet) {
    const w = wallet;
    reset();
    await w.features["standard:disconnect"]?.disconnect();
    return;
  }
  $("options").textContent = "";
  $("modal").showModal();
  const ws = wallets
    .get()
    .filter(
      (w) =>
        w.chains.includes("solana:mainnet") &&
        w.features["solana:signTransaction"],
    );
  if (!ws.length)
    $("options").textContent =
      "Open in a browser with Phantom or Solflare installed.";
  for (const w of ws) {
    const b = document.createElement("button");
    b.textContent = w.name;
    b.onclick = safe(async () => {
      $("modal").close();
      const { accounts } = await w.features["standard:connect"].connect();
      const a = accounts.find((a) => a.chains.includes("solana:mainnet"));
      if (!a) throw Error("Select a Solana mainnet account.");
      wallet = w;
      account = a;
      $("wallet").textContent = short(a.address) + " · Disconnect";
      off = w.features["standard:events"]?.on("change", ({ accounts }) => {
        if (accounts && !accounts.some((x) => x.address === a.address)) reset();
      });
    });
    $("options").append(b);
  }
});
$("close").onclick = () => $("modal").close();
function requireWallet() {
  if (!account) throw Error("Connect a Solana wallet first.");
}
$("publish").onclick = safe(async () => {
  requireWallet();
  const rate = Math.round(Number($("rate").value) * 1e6);
  if (!$("rate").value || !$("rate").checkValidity())
    throw Error("Enter a valid price.");
  const c = await api("challenge", {
    alias: $("device").value,
    rate,
    wallet: account.address,
  });
  const [r] = await wallet.features["solana:signMessage"].signMessage({
    account,
    message: new TextEncoder().encode(c.message),
  });
  await api("offer", {
    signature: bs58.encode(r.signature),
    wallet: account.address,
    nonce: c.nonce,
  });
  await load();
  alertBox(
    rate ? "Provider payout address saved." : "Device returned to free use.",
  );
});
function route() {
  const id = ["jobs", "providers", "guide"].includes(location.hash.slice(1))
    ? location.hash.slice(1)
    : "market";
  document.querySelectorAll("section").forEach((s) => (s.hidden = s.id !== id));
  document
    .querySelectorAll("nav a")
    .forEach((a) =>
      a.classList.toggle("active", !a.dataset.jump && a.hash === "#" + id),
    );
  const toc = $("toc");
  toc.replaceChildren();
  document
    .querySelectorAll(
      "#" +
        id +
        " h1, #" +
        id +
        " h2, #" +
        id +
        " article h3, #" +
        id +
        " .layout>.panel",
    )
    .forEach((node, i) => {
      const a = document.createElement("a");
      a.textContent =
        { detail: "Job details", history: "Execution history" }[node.id] ||
        (node.tagName === "H1" && id === "market"
          ? "Overview"
          : node.firstChild?.textContent);
      a.href = "#" + id;
      a.onclick = (e) => {
        e.preventDefault();
        node.scrollIntoView();
      };
      toc.append(a);
    });
  scrollTo(0, 0);
}
window.onhashchange = () => {
  alertBox();
  route();
};
const ops = {
  mm: "Matrix multiplication",
  mlp: "Two-layer ReLU",
  attention: "Attention",
};
const line = (a, b) =>
  "<div class=line><span>" +
  esc(a) +
  "</span><strong>" +
  esc(b) +
  "</strong></div>";
async function update() {
  const rev = ++revision;
  quote = null;
  document
    .querySelectorAll("#devices button")
    .forEach((b, i) =>
      b.classList.toggle(
        "selected",
        data.devices[i].alias === $("alias").value,
      ),
    );
  const q = await api("quote", {
    alias: $("alias").value,
    inputHash,
    n: +$("n").value,
    steps: +$("steps").value,
    op: $("op").value,
    seed: +$("seed").value,
  });
  if (rev !== revision) return;
  quote = q;
  const cloud = q.alias === "modal";
  $("limit").hidden = !q.amount;
  $("hint").hidden = false;
  $("quote").innerHTML =
    line("Matrix work", (q.flops / 1e9).toFixed(3) + " GFLOP") +
    line(
      "Job price",
      q.amount ? money(q.amount) : cloud ? "Modal usage" : "Free",
    ) +
    (q.amount ? "<code>" + esc(q.provider) + "</code>" : "");
  $("modeBox").hidden = !net.escrow || !q.amount;
  if ($("modeBox").hidden) $("mode").value = "direct";
  $("hint").textContent = q.amount
    ? "Mainnet USDC plus SOL fees and possible account rent. Review before signing."
    : "Free execution · No wallet required";
  if (cloud)
    $("hint").textContent =
      "Modal charges apply outside the USDC limit. The worker receives your input matrices.";
  if (!q.amount && q.alias.startsWith("pair/"))
    $("hint").textContent = "The selected host receives both matrices.";
  $("submit").textContent =
    $("mode").value === "escrow" ? "Create escrow quote" : "Run job　→";
}
$("form").oninput = safe(async (e) => {
  if (!["upload", "cap"].includes(e.target.id)) await update();
});
$("form").onsubmit = safe(async (e) => {
  e.preventDefault();
  if (!quote && !uploading) await update();
  if (!quote) throw Error("Wait for a valid quote.");
  if (uploading) throw Error("Wait for your file to finish uploading.");
  const cap = Math.round(Number($("cap").value) * 1e6);
  if (quote.amount && cap < quote.amount)
    throw Error("Job exceeds your USDC limit.");
  if (quote.amount) requireWallet();
  const cloudApproved = quote.alias === "modal";
  if (
    cloudApproved &&
    !confirm(
      "Send both matrices to Modal and start a paid NVIDIA T4 job? Modal bills your account separately. Startup may take several minutes.",
    )
  )
    return;
  if (
    quote.alias.startsWith("pair/") &&
    !confirm("Share both matrices with the selected GPU host?")
  )
    return;
  $("submit").disabled = true;
  $("submit").textContent = "Running…";
  try {
    const request = {
      ...quote,
      cap,
      cloudApproved,
      buyer: account?.address,
      wallet: account?.address,
      mode: $("mode").value,
    };
    if (request.amount) {
      $("submit").textContent = "Sign compute request…";
      const c = await api("authorize", request);
      const [r] = await wallet.features["solana:signMessage"].signMessage({
        account,
        message: new TextEncoder().encode(c.message),
      });
      request.nonce = c.nonce;
      request.signature = bs58.encode(r.signature);
      $("submit").textContent = "Processing…";
    }
    const j = await api("run", request);
    selected = j.id;
    await load();
    location.hash = "jobs";
  } finally {
    $("submit").disabled = false;
    await update();
  }
});
function rows(id, jobs) {
  $(id).innerHTML =
    jobs
      .map(
        (j) =>
          '<button class="row ' +
          (j.id === selected ? "selected" : "") +
          '"><div>' +
          ops[j.op] +
          " · " +
          j.n +
          "²<small>" +
          esc(j.label) +
          " · " +
          new Date(j.created).toLocaleString() +
          "</small></div><div class=spacer></div><span class=tag>" +
          esc(j.pending ? "Pending" : j.status) +
          "</span></button>",
      )
      .join("") || "<div class=pad>Run a job to see its receipt here.</div>";
  $(id)
    .querySelectorAll("button")
    .forEach(
      (b, i) =>
        (b.onclick = () => {
          selected = jobs[i].id;
          renderJobs();
          location.hash = "jobs";
        }),
    );
}
function renderJobs() {
  selected ??= data.jobs[0]?.id;
  rows("recent", data.jobs.slice(0, 3));
  rows("history", data.jobs);
  const j = data.jobs.find((x) => x.id === selected);
  if (!j) {
    $("detail").textContent = "";
    return;
  }
  let html =
    line("Status", j.pending ? "Pending" : j.status) +
    line("Device", j.label) +
    line("Size", j.n + "² × " + j.steps) +
    line("Seed", j.seed) +
    line("Price", money(j.amount));
  if (j.provider)
    html +=
      "<p>Provider</p><code>" +
      esc(j.provider) +
      "</code><p>Buyer</p><code>" +
      esc(j.buyer) +
      "</code>";
  if (j.result) {
    const r = j.result,
      c = j.receipt;
    const valid =
      c.signer === data.signer &&
      nacl.sign.detached.verify(
        new TextEncoder().encode(c.payload),
        bs58.decode(c.signature),
        bs58.decode(c.signer),
      ) &&
      JSON.parse(c.payload).result.sha256 === r.sha256 &&
      JSON.parse(c.payload).id === j.id;
    html +=
      line("Elapsed", (r.us / 1000).toFixed(3) + " ms") +
      line("Matrix GFLOP", (r.matmulFlops / 1e9).toFixed(4)) +
      line("CPU max error", r.maxError.toExponential(2)) +
      "<p>Output SHA-256</p><code>" +
      r.sha256 +
      "</code><p class=ok>" +
      (valid ? "✓ Receipt signature verified" : "Invalid signature") +
      "</p><button id=receipt>Download receipt</button>";
    if (["Paid", "Complete"].includes(j.status))
      html += '<a href="/result/' + j.id + '">Download float32 tensor ↓</a>';
  }
  if (j.inputHash)
    html += "<p>Input SHA-256</p><code>" + esc(j.inputHash) + "</code>";
  if (j.alias === "modal") html += "<p>Cloud usage billed by Modal</p>";
  if (j.error) html += "<p>" + esc(j.error) + "</p>";
  if (j.expiry)
    html +=
      "<p>Refund time · " + new Date(j.expiry * 1000).toLocaleString() + "</p>";
  for (const [act, sig] of Object.entries({
    ...j.tx,
    ...(j.pending ? { pending: j.pending.sig } : {}),
  }))
    html +=
      '<a target=_blank rel=noopener href="https://explorer.solana.com/tx/' +
      esc(sig) +
      '">' +
      act +
      " on Explorer ↗</a>";
  $("detail").innerHTML =
    "<h3>Job " + short(j.id) + "</h3><div class=pad>" + html + "</div>";
  if (j.receipt)
    $("receipt").onclick = () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([JSON.stringify(j.receipt)], { type: "application/json" }),
      );
      a.download = j.id + ".json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    };
  const action = (title, fn) => {
    const b = document.createElement("button");
    b.textContent = title;
    b.className = "green";
    b.onclick = safe(async () => {
      b.disabled = true;
      try {
        await fn();
      } finally {
        b.disabled = false;
        await load();
      }
    });
    $("detail").querySelector(".pad").append(b);
  };
  if (
    j.mode === "escrow" &&
    j.expiry &&
    j.expiry * 1000 > Date.now() &&
    !["Paid", "Refunded"].includes(j.status)
  )
    action("Refresh timer", () => api("status", { id: j.id }));
  if (j.pending)
    action("Refresh confirmation", () => api("status", { id: j.id }));
  else if (
    j.mode === "escrow" &&
    j.expiry &&
    Date.now() >= j.expiry * 1000 &&
    !["Paid", "Refunded"].includes(j.status)
  )
    action("Request refund", () => pay(j, "refund"));
  else if (j.status === "Review")
    action("Approve " + money(j.amount), () =>
      pay(j, j.mode === "direct" ? "pay" : "release"),
    );
  else if (j.status === "Quoted") action("Fund escrow", () => pay(j, "fund"));
  else if (j.status === "Funded")
    action("Execute job", () => api("execute", { id: j.id }));
}
async function pay(j, action) {
  requireWallet();
  if (account.address !== j.buyer)
    throw Error("Connect the original buyer wallet.");
  if (
    !confirm(
      action +
        " · " +
        money(j.amount) +
        " on Solana mainnet\nRecipient " +
        (action === "refund" ? j.buyer : j.provider) +
        "\nSOL network fees and account rent may apply.",
    )
  )
    return;
  const t = await api("prepare", { id: j.id, action, wallet: account.address });
  const [r] = await wallet.features["solana:signTransaction"].signTransaction({
    account,
    chain: "solana:mainnet",
    transaction: Uint8Array.from(atob(t.wire), (c) => c.charCodeAt(0)),
  });
  let v = await api("submit", {
    id: j.id,
    wire: btoa(String.fromCharCode(...r.signedTransaction)),
  });
  for (let i = 0; i < 14 && v.pending; i++) {
    await load();
    await new Promise((resolve) => setTimeout(resolve, 2500));
    v = await api("status", { id: j.id });
  }
}
async function load() {
  data = await api("list");
  for (const id of ["alias", "device"]) {
    const old = $(id).value;
    $(id).replaceChildren(
      ...data.devices.map(
        (d) => new Option(d.label + " · " + d.alias, d.alias),
      ),
    );
    if (data.devices.some((d) => d.alias === old)) $(id).value = old;
  }
  $("devices").innerHTML = data.devices
    .map(
      (d) =>
        "<button class=row><span class=chip>▦</span><div>" +
        esc(d.label) +
        "<small>" +
        esc(d.kind) +
        " · " +
        esc(d.alias) +
        "</small></div><span class=spacer></span><span>" +
        (d.offer
          ? money(d.offer.rate) + " / TFLOP"
          : d.alias === "modal"
            ? "Modal usage"
            : "Free") +
        "</span></button>",
    )
    .join("");
  $("devices")
    .querySelectorAll("button")
    .forEach(
      (b, i) =>
        (b.onclick = safe(async () => {
          $("alias").selectedIndex = i;
          await update();
          if (innerWidth < 760) $("form").scrollIntoView();
        })),
    );
  const locals = data.devices.filter((d) =>
    ["metal", "cpu", "cuda"].includes(d.alias),
  );
  $("localCount").textContent = locals.length + " available";
  $("localName").textContent = locals[0]?.label || "This computer";
  $("localRun").onclick = safe(async () => {
    $("alias").value = locals[0].alias;
    await update();
  });
  const linked = data.devices.some((d) => d.alias === "modal");
  const start = $("cloudStart");
  start.textContent = linked
    ? "Configure cloud job　→"
    : "Connect cloud GPU　→";
  start.href = linked ? "#market" : "#providers";
  start.dataset.jump = linked ? "form" : "cloudSetup";
  start.onclick = linked
    ? safe(async () => {
        $("alias").value = "modal";
        await update();
      })
    : null;
  $("total").textContent = data.devices.length;
  $("count").textContent = data.jobs.length;
  $("key").textContent = "Receipt key\n" + data.signer;
  $("earnings").textContent =
    "Total finalized on this installation · " +
    money(
      data.jobs
        .filter((j) => j.status === "Paid")
        .reduce((s, j) => s + j.amount, 0),
    );
  renderJobs();
  await update();
}
$("refresh").onclick = safe(async () => {
  await api("refresh");
  await load();
});
route();
safe(load)();
async function status() {
  try {
    net = await api("network");
    $("net").textContent = "Solana mainnet · slot " + net.slot.toLocaleString();
  } catch {
    net = {};
    $("net").textContent = "Solana RPC unavailable";
  }
  $("escrow").textContent = net.escrow
    ? "Escrow requires buyer release. The buyer may recover funds after 30 minutes."
    : "Escrow program unavailable on mainnet. Direct settlement only.";
  if (net.escrow && data && !$("submit").disabled) await update();
}
safe(status)();

document.addEventListener("click", (e) => {
  const link = e.target.closest("a[data-jump]");
  if (!link) return;
  e.preventDefault();
  history.pushState({}, "", link.hash);
  route();
  $(link.dataset.jump).scrollIntoView();
});
function matches() {
  const links = [...document.querySelectorAll("nav a")].filter((a) =>
    a.innerText.toLowerCase().includes($("filter").value.toLowerCase()),
  );
  $("matches").replaceChildren(...links.map((a) => a.cloneNode(true)));
  if (!links.length) $("matches").textContent = "No matches";
}
$("filter").oninput = matches;
$("matches").onclick = () => $("finder").close();
$("search").onclick = () => {
  $("filter").value = "";
  matches();
  $("finder").showModal();
};
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    $("search").click();
  }
  if (e.key === "Enter" && $("finder").open)
    $("matches").querySelector("a")?.click();
});
$("clearFile").onclick = safe(async () => {
  $("upload").value = "";
  inputHash = null;
  $("n").disabled = false;
  $("clearFile").hidden = true;
  $("inputInfo").textContent = "Using a generated matrix.";
  await update();
});
$("upload").onchange = safe(async () => {
  const file = $("upload").files[0];
  if (!file) return;
  uploading = true;
  quote = null;
  inputHash = null;
  $("n").disabled = false;
  $("clearFile").hidden = false;
  $("inputInfo").textContent = "Checking input…";
  $("submit").disabled = true;
  $("upload").disabled = true;
  $("clearFile").disabled = true;
  try {
    if (![128, 256, 512, 1024].some((n) => n * n * 4 === file.size))
      throw Error(
        "Choose a square float32 matrix of size 128, 256, 512 or 1024.",
      );
    const r = await fetch("/upload", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: file,
    });
    const f = await r.json();
    if (!r.ok) throw Error(f.error);
    inputHash = f.inputHash;
    $("n").value = f.n;
    $("n").disabled = true;
    $("inputInfo").textContent =
      f.n + " × " + f.n + " · Saved locally · " + short(inputHash);
    await update();
  } catch (e) {
    $("inputInfo").textContent = e.message;
    $("upload").value = "";
    $("upload").required = true;
  } finally {
    uploading = false;
    $("submit").disabled = false;
    $("upload").disabled = false;
    $("clearFile").disabled = false;
  }
});
$("clearFile").addEventListener("click", () => {
  $("upload").required = false;
});
$("pair").onclick = safe(async () => {
  const code = $("invite").value.trim();
  $("invite").value = "";
  $("pair").disabled = true;
  $("pairStatus").textContent = "Connecting…";
  try {
    await api("pair", { code });
    await load();
    $("pairStatus").textContent = "Connected. Choose the device in Market.";
  } catch (e) {
    $("pairStatus").textContent = e.message;
  } finally {
    $("pair").disabled = false;
  }
});
let poll;
async function cloudState(path = "cloud") {
  clearTimeout(poll);
  const c = await api(path);
  $("connectCloud").hidden = c.waiting || c.linked;
  $("unlink").hidden = !c.waiting && !c.linked;
  $("unlink").textContent = c.waiting ? "Cancel" : "Disconnect";
  $("loginCloud").hidden = !c.url;
  if (c.url) $("loginCloud").href = c.url;
  else $("loginCloud").removeAttribute("href");
  $("cloudStatus").textContent =
    c.error ||
    (c.waiting
      ? c.url
        ? "Finish sign-in in a new tab. " + (c.code ? "Code " + c.code : "")
        : "Preparing secure sign-in…"
      : c.linked
        ? "Account connected · GPU starts on request"
        : "No account connected");
  if (c.waiting)
    poll = setTimeout(
      safe(() => cloudState()),
      2000,
    );
  else if (
    path === "disconnect" ||
    (c.linked && !data?.devices.some((d) => d.alias === "modal"))
  ) {
    await api("refresh");
    await load();
  }
}
$("connectCloud").onclick = safe(() => cloudState("connect"));
$("unlink").onclick = safe(() => cloudState("disconnect"));
safe(() => cloudState())();
const categories = [...document.querySelectorAll("#chartChoices button")];
for (const button of categories)
  button.onclick = () => {
    for (const item of categories) {
      item.setAttribute("aria-pressed", String(button === item));
      $(item.getAttribute("aria-controls")).hidden = button !== item;
    }
  };
