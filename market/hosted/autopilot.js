import { tiers } from "./constants.mjs";
const level = (t) => tiers.find((x) => x[1] === t)?.[0] ?? -1;
export function shortlist(offers, p, history, excluded = []) {
  const score = (o) => {
    let h = history.filter((x) => x.provider === o.provider && x.done);
    if (p.sort === "quality")
      return -(1 + h.filter((x) => x.ok).length) / (2 + h.length);
    if (p.sort === "speed") {
      h = h.filter((x) => x.ok);
      return h.length ? h.reduce((a, x) => a + x.ms, 0) / h.length : Infinity;
    }
    return o.amount;
  };
  return offers
    .filter(
      (o) =>
        o.provider !== p.wallet &&
        !excluded.includes(o.provider) &&
        o.expires > Date.now() + 5000 &&
        Number.isSafeInteger(o.amount) &&
        o.amount >= 1000 &&
        o.amount <= p.max &&
        (!p.tier || level(o.tier) >= level(p.tier)),
    )
    .sort((a, b) => score(a) - score(b) || a.amount - b.amount);
}
export function available(p, h, spent) {
  const day = new Date().toISOString().slice(0, 10);
  return Math.min(
    p.cap - spent,
    p.day - h.filter((x) => x.day === day).reduce((a, x) => a + x.amount, 0),
  );
}
export async function crop(file) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 1e7
  )
    throw Error("Unsupported image or file too large.");
  const img = await createImageBitmap(file);
  try {
    const side = Math.min(img.width, img.height),
      c = document.createElement("canvas");
    c.width = c.height = 224;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 224, 224);
    ctx.drawImage(
      img,
      (img.width - side) / 2,
      (img.height - side) / 2,
      side,
      side,
      0,
      0,
      224,
      224,
    );
    return c.toDataURL("image/jpeg", 0.9);
  } finally {
    img.close();
  }
}
export function setupPilot({
  api,
  check,
  user,
  price,
  openJob,
  wrap,
  hash,
  decode,
  modelPath,
}) {
  const $ = (s) => document.getElementById("ap" + s),
    say = (t) => (document.getElementById("pilotStatus").textContent = t);
  const remote = () => $("Mode").value === "remote";
  let run = 0,
    rows = [],
    spent = 0,
    active = false,
    agent = "",
    loading = false;
  function budget(id) {
    const el = $(id);
    if (!el.checkValidity() || !el.value) throw Error("Check the USDC limits.");
    return Math.round(+el.value * 1e6);
  }
  function policy() {
    return {
      wallet: user(),
      max: budget("Max"),
      cap: budget("Cap"),
      day: budget("Day"),
      sort: $("Sort").value,
      tier: $("Tier").value,
      retry: +$("Retry").value,
    };
  }
  const key = (p) => "deflop.agents.1." + p.wallet;
  const history = (p) => JSON.parse(localStorage.getItem(key(p)) || "[]");
  const write = (p, h) => localStorage.setItem(key(p), JSON.stringify(h));
  function controls(state) {
    $("State").textContent = state;
    $("Count").textContent =
      rows.filter((x) => x.complete).length + " / " + rows.length + " complete";
    $("Cost").textContent = remote() ? price(spent) + " reserved" : "Free";
    $("Start").disabled =
      active || loading || !rows.some((x) => x.state === "Queued");
    $("Stop").disabled = !active;
    $("Export").disabled = !rows.length || active;
    for (const el of document.querySelectorAll(
      "#pilot input,#pilot select,#apRefresh",
    ))
      el.disabled = active || loading;
  }
  function draw() {
    $("Queue").replaceChildren();
    for (const r of rows) {
      const box = document.createElement("div"),
        pic = new Image(),
        body = document.createElement("div"),
        note = document.createElement("small");
      box.className = "rowP";
      pic.src = r.image;
      pic.alt = "";
      body.textContent = r.file;
      note.textContent = r.state;
      body.append(note);
      box.append(pic, body);
      if (r.id) {
        const b = document.createElement("button");
        b.textContent = "Open job";
        b.onclick = wrap(async () => {
          check();
          await openJob(await api("status", { id: r.id }));
        });
        box.append(b);
      }
      $("Queue").append(box);
    }
    controls(active ? "Running" : $("State").textContent);
  }
  function reset() {
    run++;
    active = false;
    loading = false;
    rows = [];
    spent = 0;
    $("Files").value = "";
    $("Offers").textContent = "";
    say("");
    draw();
    controls("Idle");
  }
  $("Mode").onchange = () => {
    reset();
    $("Policy").hidden = !remote();
  };
  $("Files").onchange = async () => {
    const files = [...$("Files").files],
      n = ++run;
    rows = [];
    spent = 0;
    loading = true;
    draw();
    controls("Preparing");
    say("");
    try {
      if (files.length > 12) throw Error("Select up to 12 files.");
      for (const f of files) {
        const image = await crop(f);
        if (n !== run) return;
        rows.push({ image, file: f.name, state: "Queued", attempts: [] });
      }
    } catch (e) {
      if (n === run) {
        rows = [];
        say(e.message);
      }
    } finally {
      if (n === run) {
        loading = false;
        draw();
        controls("Ready");
      }
    }
  };
  $("Refresh").onclick = async () => {
    try {
      const p = policy(),
        h = history(p),
        o = shortlist((await api("network")).offers, p, h);
      $("Offers").textContent = o.length
        ? o.length + " eligible slots · best match " + price(o[0].amount)
        : "No matching offers. Check your price and tier or try later.";
    } catch (e) {
      say(e.message);
    }
  };
  $("Stop").onclick = () => {
    run++;
    active = false;
    for (const r of rows)
      if (!r.complete && r.state !== "Queued")
        r.state = "Stopped · check your jobs for any submitted request";
    draw();
    controls("Stopped");
    say("No further requests. Stopping does not cancel submitted jobs.");
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function dispatch(r, p, guard) {
    const excluded = [];
    for (let i = 0; i <= p.retry; i++) {
      guard();
      const offers = (await api("network")).offers;
      guard();
      const o = await navigator.locks.request(key(p), () => {
        guard();
        const h = history(p),
          limit = available(p, h, spent);
        const next = shortlist(
          offers.filter((o) => !h.some((record) => record.id === o.id)),
          p,
          h,
          excluded,
        ).find((x) => x.amount <= limit);
        if (!next)
          throw Error(
            "No matching offer within remaining limits. Check offers before restarting.",
          );
        h.push({
          id: next.id,
          provider: next.provider,
          amount: next.amount,
          day: new Date().toISOString().slice(0, 10),
        });
        write(p, h);
        spent += next.amount;
        return next;
      });
      guard();
      r.id = o.id;
      r.attempts.push({ id: o.id, provider: o.provider, amount: o.amount });
      excluded.push(o.provider);
      r.state = "Requesting · " + price(o.amount);
      draw();
      const start = Date.now();
      let j = await api("aiRequest", {
        id: o.id,
        amount: o.amount,
        image: r.image,
      });
      for (;;) {
        guard();
        if (
          j.provider !== o.provider ||
          j.amount !== o.amount ||
          j.id !== o.id ||
          j.buyer !== p.wallet
        )
          throw Error("Request details changed. Check Job explorer.");
        if (j.status !== "Requested" || Date.now() > j.expires + 5000) break;
        r.state =
          "Waiting for " + o.provider.slice(0, 6) + "… · " + price(o.amount);
        draw();
        await sleep(10000);
        guard();
        j = await api("status", { id: r.id });
      }
      const ok =
        ["Review", "Paid", "Pending"].includes(j.status) && j.result?.verified;
      if (!ok && j.status !== "Cancelled" && j.status !== "Requested")
        throw Error("Check the job before proceeding.");
      if (ok && j.inputHash !== (await hash(decode(r.image.slice(23)))))
        throw Error("Image digest mismatch.");
      guard();
      await navigator.locks.request(key(p), () => {
        const h = history(p),
          item = h.find((x) => x.id === o.id);
        if (item) {
          Object.assign(item, { done: true, ok: !!ok, ms: Date.now() - start });
          write(p, h);
        }
      });
      guard();
      if (ok) {
        r.complete = true;
        r.digest = j.result.sha256;
        r.state =
          "Verified · " +
          price(o.amount) +
          " · " +
          (j.status === "Review" ? "Open job to review payment" : j.status);
        return;
      }
      r.state = "Expired or cancelled";
      draw();
    }
  }
  $("Start").onclick = async () => {
    const n = ++run,
      paid = remote(),
      delay = +$("Delay").value * 1000;
    let p, current;
    agent = $("Name").value.trim() || "Vision";
    function guard() {
      if (n !== run) throw Error("Stopped");
      if (paid) {
        check();
        if (p.wallet !== user()) throw Error("Wallet changed.");
      }
    }
    try {
      if (paid) {
        check();
        p = policy();
        const limit = available(p, history(p), spent);
        if (limit < 1000)
          throw Error("Budget exhausted. Check your daily and batch limits.");
        p.cap = spent + limit;
        if (!navigator.locks)
          throw Error(
            "Browser locks unavailable. Use a supported secure browser.",
          );
        if (
          !confirm(
            "Share queued image crops with deFLOP and automatically selected providers? They can save them. Up to " +
              p.retry +
              " retries per image with different providers. Maximum " +
              price(limit) +
              " in new quotes. Each payment needs a separate signature.",
          )
        )
          return;
      }
      active = true;
      controls("Running");
      say(agent + " · MobileNet classification");
      for (const r of rows.filter((r) => r.state === "Queued")) {
        if (current && delay) {
          controls("Scheduled");
          await sleep(delay);
        }
        guard();
        current = r;
        if (paid) await dispatch(r, p, guard);
        else {
          r.state = "Classifying on this GPU…";
          draw();
          const { classify } = await import(modelPath);
          guard();
          const labels = await classify(r.image);
          guard();
          r.labels = labels;
          r.complete = true;
          r.state =
            labels[0].label +
            " · " +
            (labels[0].score * 100).toFixed(1) +
            "% confidence";
        }
        guard();
        draw();
      }
      guard();
      controls("Finished");
      say(
        agent +
          " · Run finished. " +
          (paid
            ? "Open verified jobs to review payment."
            : "No images uploaded."),
      );
    } catch (e) {
      if (n === run) {
        if (current && !current.complete && current.id)
          current.state = "Check job before retrying";
        controls("Paused");
        say(e.message);
      }
    } finally {
      if (n === run) {
        active = false;
        draw();
      }
    }
  };
  $("Export").onclick = () => {
    const a = document.createElement("a");
    a.download = "deflop-run.json";
    a.href = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            {
              agent,
              quotedMicroUSDC: spent,
              items: rows.map(({ image, ...rest }) => rest),
            },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
    );
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  controls("Idle");
  return reset;
}
