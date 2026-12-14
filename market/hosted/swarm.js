import { crop, shortlist } from "./autopilot.js";
import { split } from "./constants.mjs";
import nacl from "tweetnacl";
import bs58 from "bs58";
const enc = new TextEncoder();
export function setupSwarm({
  api,
  user,
  check,
  price,
  wrap,
  openJob,
  hash,
  decode,
  modelPath,
  verifiedOutput,
}) {
  const $ = (k) => document.getElementById("sw" + k),
    say = (t) => ($("Message").textContent = t);
  let rows = [],
    local = 0,
    lock = false,
    epoch = 0,
    timer,
    owner = "";
  const key = () => "deflop.swarm.1." + owner;
  const active = () => rows.some((r) => r.sent);
  const sum = (f) => rows.reduce((n, r) => n + f(r), 0);
  const complete = () => rows.length > 0 && rows.every((r) => r.output);
  function save() {
    if (owner && active())
      localStorage.setItem(
        key(),
        JSON.stringify({
          local,
          rows: rows.map(({ input, offer, sent }) => ({ input, offer, sent })),
        }),
      );
  }
  function draw() {
    const n = rows.length,
      planned = n > 0 && rows.every((r) => r.offer),
      sent = active();
    const count = sum((r) => +!!r.verified);
    const elapsed =
      count === n && n
        ? Math.max(...rows.map((r) => r.end)) -
          Math.min(...rows.map((r) => r.start))
        : 0;
    const sec = (t) => (t > 0 ? (t / 1000).toFixed(2) + " s" : "—");
    $("Stats").replaceChildren();
    for (const [k, v] of [
      ["Verified", count + " / " + n],
      ["Quote", planned ? price(sum((r) => r.offer.amount)) : "—"],
      [
        "Providers earned",
        price(sum((r) => (r.paid ? split(r.offer.amount).net : 0))),
      ],
      ["Single GPU", sec(local)],
      ["Swarm", sec(elapsed)],
      [
        "Speedup",
        elapsed > 0 && local ? (local / elapsed).toFixed(2) + "×" : "—",
      ],
    ]) {
      const el = document.createElement("div"),
        b = document.createElement("b");
      b.textContent = v;
      el.append(k, b);
      $("Stats").append(el);
    }
    $("Login").hidden = !!user();
    $("Files").disabled = $("Cap").disabled = lock || sent;
    $("Local").disabled = lock || !n || !rows.every((r) => r.image);
    $("Plan").disabled = lock || sent;
    $("Send").disabled = lock || sent || !planned || !user();
    $("Sync").disabled = lock || !sent;
    $("Clear").disabled = lock || !n;
    $("Export").disabled = !rows.some((r) => r.output);
    $("Export").textContent =
      active() && !complete() ? "Export available results" : "Export batch";
    $("Rows").replaceChildren();
    rows.forEach((r, i) => {
      const box = document.createElement("div"),
        txt = document.createElement("div");
      box.className = "swLane";
      if (r.image) {
        let pic = new Image();
        pic.src = r.image;
        pic.alt = "";
        box.append(pic);
      }
      box.append(txt);
      txt.textContent =
        String(i + 1).padStart(2, "0") +
        " / " +
        (r.name || "Image") +
        " · " +
        (r.error || r.state || "Ready");
      const note = (t) => {
        const e = document.createElement("small");
        e.textContent = t;
        txt.append(e);
      };
      if (r.offer) {
        let { provider, amount } = r.offer;
        note(
          provider.slice(0, 6) +
            "…" +
            provider.slice(-5) +
            " · " +
            price(amount) +
            " · " +
            (r.paid ? "Earned " : "Net if paid ") +
            price(split(amount).net),
        );
      }
      if (r.local) note("Browser · " + r.local);
      if (r.verified)
        note(
          "CPU check passed · " +
            ((r.end - r.start) / 1000).toFixed(2) +
            " s to verify",
        );
      if (r.output)
        note(
          "Provider · " +
            r.output[0].label +
            " · " +
            (100 * r.output[0].score).toFixed(1) +
            "%",
        );
      if (r.sent && r.accepted && !r.paid && !r.error) {
        const btn = document.createElement("button");
        btn.textContent = r.state === "Review" ? "Review payment" : "Open job";
        btn.onclick = wrap(async () => {
          check();
          const j = await api("status", { id: r.offer.id });
          if (j.buyer !== user() || j.inputHash !== r.input)
            throw Error("Job changed");
          await openJob(j);
        });
        box.append(btn);
      }
      $("Rows").append(box);
    });
  }
  function task(fn) {
    return async () => {
      if (lock) return;
      lock = true;
      const version = epoch;
      draw();
      const guard = () => {
        if (version !== epoch) throw Error("Session changed");
      };
      try {
        await fn(guard);
      } catch (e) {
        if (version === epoch) say(e.message);
      } finally {
        if (version === epoch) {
          lock = false;
          draw();
        }
      }
    };
  }
  function reset() {
    epoch++;
    clearInterval(timer);
    lock = false;
    owner = "";
    rows = [];
    local = 0;
    $("Files").value = "";
    say("Select images to start or check provider availability.");
    draw();
  }
  function restore() {
    if (owner === user()) return;
    if (owner) reset();
    owner = user();
    draw();
    try {
      let data = JSON.parse(localStorage.getItem(key()));
      if (!data) return;
      epoch++;
      lock = false;
      rows = data.rows;
      local = data.local;
      $("Files").value = "";
      draw();
      poll();
      sync();
    } catch {
      say("Unable to restore batch. Open Remote jobs for individual requests.");
    }
  }
  $("Files").onchange = task(async (guard) => {
    const files = Array.from($("Files").files);
    rows = [];
    local = 0;
    if (files.length < 2 || files.length > 8) throw Error("Choose 2–8 images.");
    const next = [];
    for (const f of files) {
      let image = await crop(f),
        input = await hash(decode(image.slice(23)));
      guard();
      next.push({ image, input, name: f.name });
    }
    rows = next;
    say("Ready. Benchmark locally or find a provider for each image.");
  });
  $("Local").onclick = task(async (guard) => {
    local = 0;
    const { classify } = await import(modelPath);
    guard();
    const t = performance.now();
    for (const r of rows) {
      say("Running sequentially on this browser GPU…");
      let result = await classify(r.image);
      guard();
      r.local = result[0].label;
    }
    local = performance.now() - t;
    save();
    say(
      "Single-GPU baseline complete. The benchmark runs entirely in this browser.",
    );
  });
  $("Login").onclick = () =>
    $("Login").ownerDocument.getElementById("login").click();
  const cap = () => {
    if (!$("Cap").value || !$("Cap").checkValidity())
      throw Error("Check your batch limit.");
    return Math.round(+$("Cap").value * 1e6);
  };
  $("Cap").oninput = () => {
    if (!active()) {
      rows.forEach((r) => delete r.offer);
      draw();
    }
  };
  $("Plan").onclick = task(async (guard) => {
    rows.forEach((r) => delete r.offer);
    const { offers } = await api("network");
    guard();
    const seen = new Set(),
      slots = shortlist(offers, { wallet: user(), max: 10000000 }, []).filter(
        (o) => !seen.has(o.provider) && seen.add(o.provider),
      );
    const availability =
      slots.length + " distinct provider wallets available. ";
    if (!rows.length || slots.length < rows.length)
      return say(
        availability +
          "One open slot per image is required. Try the free browser benchmark.",
      );
    if (!user()) return say(availability + "Sign in to reserve a batch.");
    const total = slots.slice(0, rows.length).reduce((a, x) => a + x.amount, 0);
    if (total > cap())
      throw Error(
        "Lowest batch quote is " + price(total) + ", above your limit.",
      );
    rows.forEach((r, i) => (r.offer = slots[i]));
    say(
      "Review the assignments below. Dispatch sends the crops without paying.",
    );
  });
  async function inspect(r, j, guard) {
    guard();
    check();
    if (
      j.kind !== "classification" ||
      j.buyer !== owner ||
      j.id !== r.offer.id ||
      j.provider !== r.offer.provider ||
      j.amount !== r.offer.amount ||
      j.inputHash !== r.input
    )
      throw Error("No matching reservation. Check Remote jobs.");
    r.accepted = true;
    r.state = j.status;
    r.error = "";
    if (j.status === "Requested" && j.expires <= Date.now())
      r.state = "Expired";
    if (!["Paid", "Review", "Pending"].includes(j.status)) return;
    const c = j.receipt,
      p = JSON.parse(c.payload);
    if (
      !nacl.sign.detached.verify(
        enc.encode(c.payload),
        bs58.decode(c.signature),
        bs58.decode(c.signer),
      ) ||
      p.id !== j.id ||
      p.inputHash !== r.input ||
      p.buyer !== owner ||
      p.provider !== j.provider ||
      p.amount !== j.amount ||
      !p.result.verified ||
      p.result.sha256 !== j.result.sha256 ||
      p.status !== "Review"
    )
      throw Error("Receipt mismatch");
    r.verified = true;
    r.receipt = c;
    r.start = p.requestedAt;
    r.end = p.verifiedAt;
    if (j.status === "Paid" && j.tx?.pay) {
      r.paid = true;
      r.payment = j.tx.pay;
      const labels = await verifiedOutput(j);
      guard();
      r.output = labels;
    }
  }
  const refresh = async (guard) => {
    check();
    await Promise.all(
      rows
        .filter((r) => r.sent && !r.output)
        .map(async (r) => {
          try {
            await inspect(r, await api("status", { id: r.offer.id }), guard);
          } catch (e) {
            guard();
            r.error = e.message;
          }
        }),
    );
    guard();
    if (complete()) {
      clearInterval(timer);
      say(
        "All outputs verified and assembled in input order. Export the batch.",
      );
    } else
      say(
        "Review each verified job individually. Paid outputs unlock after finalization. Failed slots are never resubmitted automatically.",
      );
  };
  const sync = task(refresh);
  function poll() {
    clearInterval(timer);
    timer = setInterval(() => {
      if (
        !document.hidden &&
        location.hash === "#swarm" &&
        rows.some(
          (r) =>
            r.sent &&
            !r.output &&
            !r.error &&
            !["Expired", "Cancelled"].includes(r.state),
        )
      )
        sync();
    }, 15000);
  }
  $("Sync").onclick = sync;
  $("Send").onclick = task(async (guard) => {
    check();
    const total = sum((r) => r.offer.amount);
    if (
      total > cap() ||
      !confirm(
        "Send " +
          rows.length +
          " image crops to separate provider wallets for " +
          price(total) +
          " total? Providers can keep copies. Each payment needs approval.",
      )
    )
      return;
    if (rows.some((r) => r.offer.expires <= Date.now() + 2000))
      throw Error("Offer expired. Find providers again.");
    rows.forEach((r) => {
      r.sent = true;
      r.state = "Dispatching";
    });
    try {
      save();
    } catch {
      rows.forEach((r) => {
        r.sent = false;
        r.state = "Ready";
      });
      throw Error("Enable local storage to resume jobs before dispatch.");
    }
    draw();
    say("Dispatching in parallel…");
    await Promise.all(
      rows.map(async (r) => {
        const { id, amount } = r.offer;
        try {
          await inspect(
            r,
            await api("aiRequest", { id, amount, image: r.image }),
            guard,
          );
        } catch (e) {
          guard();
          r.error = e.message;
        }
        guard();
        draw();
      }),
    );
    guard();
    poll();
    say(
      sum((r) => +!!r.accepted) +
        " / " +
        rows.length +
        " assigned. Providers run independently. Refresh to check progress.",
    );
  });
  $("Export").onclick = () => {
    if (!rows.some((r) => r.output)) return;
    const data = {
      complete: complete(),
      swarmMs: rows.every((r) => r.verified)
        ? Math.max(...rows.map((r) => r.end)) -
          Math.min(...rows.map((r) => r.start))
        : null,
      singleGpuMs: local || null,
      items: rows.map(({ input, offer, receipt, output, payment }, index) => ({
        index,
        input,
        provider: offer.provider,
        job: offer.id,
        amountMicroUSDC: offer.amount,
        netPaidMicroUSDC: payment ? split(offer.amount).net : 0,
        receipt,
        payment,
        output,
      })),
    };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    );
    a.download = "deflop-swarm.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  };
  $("Clear").onclick = () => {
    if (
      active() &&
      !complete() &&
      !confirm(
        "Clear the local batch? Individual requests remain in Remote jobs.",
      )
    )
      return;
    if (owner) localStorage.removeItem(key());
    reset();
    owner = user();
  };
  reset();
  return { reset, restore };
}
