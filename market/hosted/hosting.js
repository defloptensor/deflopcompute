export function setupHosting({ api, check, user, openJob }) {
  const e = (s) => document.getElementById("mh" + s),
    note = (t) => (e("Message").textContent = t);
  let current,
    version = 0,
    watch,
    watchedId;
  function stop(text) {
    clearTimeout(watch?.timer);
    watch = null;
    e("Start").disabled = false;
    e("Stop").disabled = true;
    e("Watch").textContent = text;
  }
  async function monitor(state) {
    if (watch !== state) return;
    try {
      check();
      if (Date.now() >= state.until) return stop("Hosting session ended.");
      if (!state.id) {
        const j = await api("aiOffer", { amount: state.rate });
        if (watch !== state) return;
        state.id = watchedId = j.id;
        state.jobs++;
        e("Work").hidden = false;
      }
      const job = await api("status", { id: state.id });
      if (watch !== state) return;
      if (job.status === "Paid") {
        if (state.jobs >= 5) return stop("All five slots paid.");
        state.id = null;
      } else if (
        job.status === "Cancelled" ||
        ((job.status === "Open" || job.status === "Requested") &&
          job.expires < Date.now())
      )
        return stop("Slot closed or expired.");
      e("Watch").textContent =
        "Slot " +
        state.jobs +
        " / 5 · " +
        job.status +
        (job.status === "Requested"
          ? " · Open provider job to run and sign."
          : "");
      state.timer = setTimeout(() => monitor(state), 15000);
    } catch (err) {
      if (watch === state) stop(err.message);
    }
  }
  e("Start").onclick = async () => {
    const v = version;
    try {
      check();
      const rate = Math.round(e("Rate").valueAsNumber * 1e6);
      if (!Number.isSafeInteger(rate) || rate < 1000 || rate > 1e7)
        throw Error("Enter 0.001 to 10 USDC.");
      if (
        !confirm(
          "List up to 5 public GPU slots at " +
            rate / 1e6 +
            " USDC each? Your wallet and tier will be visible.",
        )
      )
        return;
      e("Start").disabled = true;
      e("Watch").textContent = "Checking browser GPU…";
      const path = "/inference.js";
      await (await import(path)).validateProviderGPU();
      if (version !== v) return;
      check();
      e("Stop").disabled = false;
      watch = { jobs: 0, rate, until: Date.now() + 1800000 };
      await monitor(watch);
    } catch (err) {
      if (version === v) stop(err.message);
    }
  };
  e("Stop").onclick = () =>
    stop("Relisting stopped. Check Remote jobs for the current slot.");
  bind("Work", async () => {
    check();
    await openJob(await api("status", { id: watchedId }));
  });

  const example = () => `// Node.js • server side
import { readFileSync } from "node:fs";
const url = "${current ? e("Url").textContent : location.origin + "/api/exchange?model=YOUR_ENDPOINT"}";
async function call(body) {
  const r = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + process.env.DEFLOP_KEY
    },
    body: JSON.stringify(body)
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error);
  return data;
}
const image = "data:image/jpeg;base64," +
  readFileSync("input.jpg").toString("base64");
const requestId = crypto.randomUUID();
const { job } = await call({ action: "predict", requestId, image });
console.log(job);
// Repeat the following call with the same job ID to check progress.
console.log(await call({ action: "result", job }));`;
  function clear() {
    e("Key").value = "";
    e("Secret").hidden = true;
  }
  function reset() {
    stop("");
    e("Work").hidden = true;
    version++;
    current = null;
    clear();
    e("Detail").hidden = e("Rotate").hidden = e("Disable").hidden = true;
    e("Login").hidden = e("Create").hidden = false;
    e("Code").textContent = example();
    note("");
  }
  function bind(name, fn) {
    e(name).onclick = async () => {
      const v = version;
      e(name).disabled = true;
      try {
        note("");
        await fn();
      } catch (err) {
        if (v === version) note(err.message);
      } finally {
        e(name).disabled = false;
      }
    };
  }
  function choose(provider) {
    const s = e("Provider");
    if (provider && ![...s.options].some((o) => o.value === provider))
      s.add(new Option("Pinned · " + provider, provider));
    s.value = provider || "";
  }
  async function manage(command) {
    check();
    if (
      command === "rotate" &&
      !confirm("Replace the current API key and apply these routing settings?")
    )
      return;
    if (
      command === "disable" &&
      !confirm("Revoke API access? Existing jobs stay in your wallet history.")
    )
      return;
    const v = version,
      cap = Math.round(e("Cap").valueAsNumber * 1e6);
    const x = await api("modelManage", {
      command,
      cap,
      provider: e("Provider").value,
    });
    if (v !== version) return;
    current = x;
    clear();
    e("Login").hidden = e("Create").hidden = true;
    e("Detail").hidden = e("Rotate").hidden = false;
    e("Disable").hidden = !x.active;
    e("Job").hidden = !x.last;
    e("Cap").value = x.cap / 1e6;
    choose(x.provider);
    e("State").textContent =
      (x.active ? "Enabled" : "Inactive") +
      " · " +
      x.count +
      " / 100 jobs · expires " +
      new Date(x.expires).toLocaleDateString();
    e("Url").textContent =
      location.origin + "/api/exchange?model=" + x.endpoint;
    e("Code").textContent = example();
    if (x.key) {
      e("Key").value = x.key;
      delete x.key;
      e("Secret").hidden = false;
    }
  }
  bind("Refresh", async () => {
    const { offers } = await api("network");
    const s = e("Provider"),
      old = s.value;
    s.length = 1;
    const rows = offers.filter((x) => x.provider !== user());
    for (const x of rows)
      s.add(
        new Option(
          x.provider.slice(0, 8) +
            "…" +
            x.provider.slice(-6) +
            " · " +
            x.amount / 1e6 +
            " USDC",
          x.provider,
        ),
      );
    choose(old);
    e("Availability").textContent =
      rows.filter(
        (x) =>
          x.amount <= e("Cap").valueAsNumber * 1e6 &&
          (!old || old === x.provider),
      ).length +
      " matching offers at last refresh. Each offer serves one request.";
  });
  for (const k of ["Cap", "Provider"])
    e(k).onchange = () =>
      (e("Availability").textContent =
        "Refresh offers to check these settings.");
  bind("Login", () => document.getElementById("login").click());
  for (const [b, c] of Object.entries({
    Create: "create",
    Load: "get",
    Rotate: "rotate",
    Disable: "disable",
  }))
    bind(b, () => manage(c));
  bind("Copy", async () => {
    await navigator.clipboard.writeText(e("Key").value);
    note("Key copied.");
  });
  bind("Clear", clear);
  bind("Example", async () => {
    await navigator.clipboard.writeText(example());
    note("Example copied without credentials.");
  });
  bind("Job", async () => {
    check();
    await openJob(await api("status", { id: current.last }));
  });
  e("File").onchange = async () => {
    const file = e("File").files[0];
    if (!file) return;
    const out = e("Labels");
    out.textContent = "Running local inference…";
    e("Preview").hidden = true;
    try {
      if (
        file.size > 10000000 ||
        !["image/jpeg", "image/png", "image/webp"].includes(file.type)
      )
        throw Error("Select a JPEG, PNG or WebP up to 10 MB.");
      const img = await createImageBitmap(file),
        n = Math.min(img.width, img.height),
        canvas = document.createElement("canvas");
      canvas.width = canvas.height = 224;
      canvas
        .getContext("2d")
        .drawImage(
          img,
          (img.width - n) / 2,
          (img.height - n) / 2,
          n,
          n,
          0,
          0,
          224,
          224,
        );
      img.close();
      const input = canvas.toDataURL("image/jpeg", 0.9);
      e("Preview").src = input;
      e("Preview").hidden = false;
      const path = "/inference.js",
        model = await import(path),
        labels = await model.classify(input);
      out.innerText = labels
        .map((x) => x.label + " · " + (x.score * 100).toFixed(1) + "%")
        .join("\n");
    } catch (err) {
      out.textContent = err.message;
    }
  };
  reset();
  return reset;
}
