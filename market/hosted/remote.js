import bs58 from "bs58";
import nacl from "tweetnacl";
import { record } from "./browser.js";
export function setupRemote({ account, wallet, refresh, connect }) {
  const $ = (id) => document.getElementById(id);
  const price = (n) => (n / 1e6).toFixed(6) + " USDC";
  const encode = (b) => {
    let s = "";
    for (let i = 0; i < b.length; i += 8192)
      s += String.fromCharCode(...b.subarray(i, i + 8192));
    return btoa(s);
  };
  const decode = (x) => Uint8Array.from(atob(x), (c) => c.charCodeAt(0));
  const hash = async (bytes) =>
    Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
  let session = "",
    owner = "",
    job = null,
    busy = false;
  function clear() {
    $("walletSelect").replaceChildren();
    $("walletSelect").hidden = true;
    $("walletSummary").replaceChildren();
    $("walletNote").textContent =
      "Sign in to see private requests and payments.";
    $("jobsLogin").textContent = "Sign in with Solana";
    session = owner = "";
    job = null;
    for (const id of ["orders", "orderInfo", "remoteInfo"])
      $(id).replaceChildren();
    for (const id of ["mtsecret", "mtid", "pin", "rcode"]) $(id).value = "";
    $("codeLabel").hidden = $("cloudHost").hidden = $("buyPanel").hidden = true;
    $("loginInfo").textContent = "Sign in to manage jobs across devices.";
    $("login").textContent = "Sign in with Solana";
  }
  function show(msg) {
    $("remoteInfo").textContent = msg;
    if (location.hash === "#jobs" && msg) $("walletNote").textContent = msg;
  }
  function wrap(fn) {
    return async () => {
      if (busy) return;
      busy = true;
      show("Working…");
      const sec = $("providers");
      sec.setAttribute("aria-busy", "true");
      try {
        await fn();
        if ($("remoteInfo").textContent === "Working…") show("");
      } catch (e) {
        if (e.message.includes("expired")) clear();
        show(e.message);
        $(
          location.hash === "#jobs" ? "walletHistory" : "remoteInfo",
        ).scrollIntoView({ block: "center" });
      } finally {
        busy = false;
        sec.removeAttribute("aria-busy");
      }
    };
  }
  async function post(path, p) {
    const old = session;
    const r = await fetch("/api/" + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + session,
      },
      body: JSON.stringify(p),
    });
    if (old !== session) throw Error("Wallet changed. Sign in again.");
    const obj = await r.json().catch(() => ({
      error:
        "Request timed out. Refresh jobs and check the provider before retrying.",
    }));
    if (!r.ok || obj.error) throw Error(obj.error || "Request failed");
    return obj;
  }
  const api = (action, p = {}) => post("exchange", { action, ...p });
  function check() {
    if (!session || account()?.address !== owner)
      throw Error("Connect your wallet and sign in first.");
  }
  function params() {
    const seed = +$("rseed").value;
    if (!Number.isInteger(seed) || seed < 0 || seed > 2147483647)
      throw Error("Choose an integer seed between 0 and 2147483647.");
    return {
      seed,
      op: $("rop").value,
      n: +$("rn").value,
      steps: +$("rsteps").value,
    };
  }
  function quote() {
    const n = +$("rn").value,
      steps = +$("rsteps").value;
    const amount = Math.ceil(
      (2 *
        n ** 3 *
        steps *
        ($("rop").value === "mm" ? 1 : 2) *
        (job?.rate || 0)) /
        1e12,
    );
    $("rquote").textContent = "Job total · " + price(amount);
    return amount;
  }
  for (const id of ["rn", "rsteps", "rop"]) $(id).onchange = quote;
  function saveFile(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
  function render(j) {
    job = j;
    const summary = $("walletSummary");
    summary.replaceChildren();
    if (j) {
      const link = document.createElement("a");
      link.textContent = "Open remote job →";
      link.href = "#providers";
      link.dataset.jump = "remoteJobs";
      summary.append(
        j.status +
          " · " +
          (owner === j.provider ? "Provider" : "Buyer") +
          (j.n
            ? " · " + j.op + " · " + j.n + "² · " + price(j.amount)
            : " · " + price(j.rate) + " / TFLOP"),
        link,
      );
    }
    const box = $("orderInfo");
    box.replaceChildren();
    $("cloudHost").hidden = $("buyPanel").hidden = true;
    if (!j) return;
    const host = owner === j.provider;
    function line(s) {
      const p = document.createElement("p");
      p.textContent = s;
      box.append(p);
    }
    function button(s, fn) {
      const b = document.createElement("button");
      b.textContent = s;
      b.onclick = wrap(fn);
      box.append(b);
    }
    line(
      j.status +
        " · " +
        (host ? "Provider" : "Buyer") +
        " · " +
        price(j.rate) +
        " / TFLOP",
    );
    line("Provider · " + j.provider);
    if (j.buyer) line("Buyer · " + j.buyer);
    if (j.n)
      line(
        j.op +
          " · " +
          j.n +
          "² × " +
          j.steps +
          " · seed " +
          j.seed +
          " · " +
          price(j.amount),
      );
    if (["Open", "Requested", "Paired"].includes(j.status)) {
      line("Execution deadline · " + new Date(j.expires).toLocaleString());
      button("Cancel job", async () =>
        render(await api("cancel", { id: j.id })),
      );
    }
    if (!host && j.status === "Paired") {
      $("buyPanel").hidden = false;
      quote();
      button("Choose workload", () => $("task").scrollIntoView());
    }
    if (host && j.status === "Requested") {
      button("Run on browser GPU", () => work(j, false));
      $("cloudHost").hidden = false;
      button("Use Modal instead", () => $("cloudSetup").scrollIntoView());
    }
    if (j.result) {
      const c = j.receipt;
      if (
        !nacl.sign.detached.verify(
          new TextEncoder().encode(c.payload),
          bs58.decode(c.signature),
          bs58.decode(c.signer),
        ) ||
        JSON.parse(c.payload).result.sha256 !== j.result.sha256
      )
        throw Error("Invalid receipt");
      line(
        "CPU check passed · Max error " + j.result.maxError.toExponential(2),
      );
      line("Output SHA-256 · " + j.result.sha256);
      button("Signed receipt", () =>
        saveFile(new Blob([JSON.stringify(c)]), "deflop-" + j.id + ".json"),
      );
    }
    if (!host && j.status === "Review")
      button("Pay " + price(j.amount), () => pay(j));
    const sig = j.pending?.sig || j.tx?.pay || j.previous;
    if (sig) {
      const a = document.createElement("a");
      a.href = "https://explorer.solana.com/tx/" + sig;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = "View transaction ↗";
      box.append(a);
    }
    if (j.pending) button("Check confirmation", () => sync(j.id));
    if (!host && j.status === "Paid")
      button("Download tensor", async () => {
        const b = decode((await api("download", { id: j.id })).output);
        if ((await hash(b)) !== j.result.sha256)
          throw Error("Output hash mismatch");
        saveFile(new Blob([b]), j.id + ".f32");
      });
  }
  async function sync(select) {
    check();
    const rows = (await api("list")).ids;
    if (select && !rows.includes(select)) rows.unshift(select);
    $("orders").replaceChildren(
      ...rows.map(
        (id) =>
          new Option(
            new Date(9999999999999 - Number(id.slice(0, 13))).toLocaleString() +
              " · " +
              id.slice(-8),
            id,
          ),
      ),
    );
    if (select) $("orders").value = select;
    $("walletSelect").replaceChildren(
      ...Array.from($("orders").options, (o) => new Option(o.text, o.value)),
    );
    $("walletSelect").hidden = !rows.length;
    $("walletSelect").value = $("orders").value;
    $("jobsLogin").textContent = "Refresh wallet jobs";
    $("walletNote").textContent = rows.length
      ? rows.length +
        " recent records · " +
        owner.slice(0, 5) +
        "…" +
        owner.slice(-5)
      : "No requests for this wallet yet.";
    render(null);
    if ($("orders").value)
      render(await api("status", { id: $("orders").value }));
  }
  $("login").onclick = wrap(async () => {
    if (!account()) {
      connect();
      show("Connect a wallet, then sign in.");
      return;
    }
    const w = account();
    const c = await api("challenge", { wallet: w.address });
    const [s] = await wallet().features["solana:signMessage"].signMessage({
      account: w,
      message: new TextEncoder().encode(c.message),
    });
    const r = await api("login", {
      challenge: c.challenge,
      signature: bs58.encode(s.signature),
    });
    if (account()?.address !== w.address) throw Error("Wallet changed.");
    owner = w.address;
    session = r.session;
    $("loginInfo").textContent = "Signed in · " + owner;
    $("login").textContent = "Renew session";
    await sync();
  });
  $("walletSelect").onchange = wrap(() => sync($("walletSelect").value));
  $("jobsLogin").onclick = () => {
    if (!account()) {
      connect();
      $("walletNote").textContent =
        "After connecting, sign in to load wallet jobs.";
      return;
    }
    if (
      session &&
      owner === account().address &&
      $("jobsLogin").textContent.startsWith("Refresh")
    )
      $("sync").click();
    else $("login").click();
  };
  $("offer").onclick = wrap(async () => {
    check();
    const j = await api("offer", { rate: Math.round(+$("rrate").value * 1e6) });
    $("codeLabel").hidden = false;
    $("rcode").value = j.code;
    await sync(j.id);
    $("rcode").select();
    show("Copy the invitation and send it privately to one buyer.");
  });
  $("redeem").onclick = wrap(async () => {
    check();
    const [id, pin] = $("pin").value.trim().split(".");
    const j = await api("pair", { id, pin });
    $("pin").value = "";
    await sync(j.id);
    $("remoteJobs").scrollIntoView();
  });
  $("request").onclick = wrap(async () => {
    check();
    render(
      await api("request", {
        id: job.id,
        ...params(),
        cap: Math.round(+$("rcap").value * 1e6),
        amount: quote(),
      }),
    );
    $("remoteJobs").scrollIntoView();
  });
  $("orders").onchange = $("sync").onclick = wrap(() =>
    sync($("orders").value),
  );
  async function work(j, modal) {
    check();
    const q = {
      n: j.n,
      op: j.op,
      seed: j.seed,
      steps: j.steps,
      alias: "webgl",
    };
    const { compute, verifyResult } = await import("./compute.js");
    let bytes, us, maxError;
    if (modal) {
      const tokenId = $("mtid").value.trim(),
        secret = $("mtsecret").value.trim();
      if (!tokenId || !secret)
        throw Error("Provide a short-lived Modal token for this run.");
      if (
        !confirm(
          "Start a paid Modal T4 sandbox for " +
            (j.id ? "buyer job " + j.id.slice(-8) : "your workload") +
            "? Modal bills your account even if the buyer never pays.",
        )
      )
        return;
      $("mtsecret").value = "";
      $("modalState").textContent = "Provisioning a T4. Keep this tab open…";
      try {
        const res = await post("gpu", {
          ...q,
          tokenId,
          secret,
          approved: true,
        });
        bytes = decode(res.output);
        us = res.us;
        maxError = await verifyResult(q, new Float32Array(bytes.buffer));
        $("modalState").textContent = "Completed and checked against your CPU.";
      } catch (e) {
        $("modalState").textContent = "Check Modal activity before retrying.";
        throw e;
      }
    } else {
      const result = await compute(q, null);
      bytes = new Uint8Array(
        result.result.buffer,
        result.result.byteOffset,
        result.result.byteLength,
      );
      us = result.us;
      maxError = result.maxError;
    }
    check();
    if (j.id) {
      render(await api("complete", { id: j.id, output: encode(bytes), us }));
      $("remoteJobs").scrollIntoView();
    } else {
      const id = await record(
        {
          ...q,
          label: "Modal T4",
          alias: "modal",
          flops: 2 * q.n ** 3 * q.steps * (q.op === "mm" ? 1 : 2),
          amount: 0,
        },
        bytes,
        us,
        maxError,
      );
      await refresh(id);
      location.hash = "jobs";
    }
  }
  $("cloudHost").onclick = wrap(() => work(job, true));
  $("cloudJob").onclick = wrap(() => work(params(), true));
  async function pay(j) {
    check();
    if (
      !confirm(
        "Send " +
          price(j.amount) +
          " on Solana mainnet to " +
          j.provider +
          "? Network fees and any associated account rent are paid in SOL.",
      )
    )
      return;
    const { wire } = await api("prepare", { id: j.id });
    check();
    const [tx] = await wallet().features[
      "solana:signTransaction"
    ].signTransaction({
      account: account(),
      chain: "solana:mainnet",
      transaction: decode(wire),
    });
    check();
    render(
      await api("submit", { id: j.id, wire: encode(tx.signedTransaction) }),
    );
    for (let i = 0; i < 12 && job?.pending; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      check();
      render(await api("status", { id: j.id }));
    }
  }
  return clear;
}
