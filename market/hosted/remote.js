import { treasury, split } from "./constants.mjs";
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
    resetStake();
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
    $("rquote").textContent =
      "Job total · " +
      price(amount) +
      (amount && job?.protocol === 1
        ? " including " + price(split(amount).fee) + " fee"
        : "");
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
    if (j.protocol === 1) line("Provider tier at invitation · " + j.tier);
    if (j.shares)
      line(
        "Provider receives " +
          price(j.shares.net) +
          " · Fee " +
          price(j.shares.fee),
      );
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
    if (!host && j.status === "Review") {
      button("Pay " + price(j.amount), () => pay(j));
      button("Pay with deFLOP", () => pay(j, true));
      line(
        "Jupiter swaps deFLOP to USDC and pays the job in one transaction. Any excess USDC stays in your wallet. Quotes expire before switching currency.",
      );
    }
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
    await position();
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
  const units = (x) =>
    (Number(x) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 });
  let timer;
  function resetStake() {
    clearInterval(timer);
    for (const id of ["stake", "exit", "withdraw", "buyback"])
      $(id).hidden = true;
    $("tier").textContent = "Sign in to see your stake";
    for (const id of ["cooldown", "holdings", "utilityTx"])
      $(id).textContent = "";
    $("stakeUnits").value = "";
  }
  function reserveInfo(s) {
    $("reserveAmount").textContent = price(Number(s.reserve)) + " reserved";
  }
  api("reserve")
    .then(reserveInfo)
    .catch(
      () =>
        ($("reserveAmount").textContent =
          "Reserve unavailable. Refresh after sign-in."),
    );
  async function position() {
    check();
    const s = await api("utility");
    check();
    reserveInfo(s);
    clearInterval(timer);
    $("tier").textContent = s.tier + " · " + units(s.stake) + " deFLOP locked";
    $("holdings").textContent =
      units(s.balance) + " deFLOP available in your associated account";
    $("buyback").hidden = owner !== treasury;
    $("buyback").disabled = !Number(s.reserve);
    $("stake").hidden = !s.live || !!s.unlock;
    $("exit").hidden = !s.live || !!s.unlock || !Number(s.stake);
    const tick = () => {
      const t = s.unlock - Math.floor(Date.now() / 1000);
      $("withdraw").hidden = !s.live || !s.unlock || t > 0;
      $("cooldown").textContent = !s.live
        ? "Mainnet program unavailable"
        : !s.unlock
          ? ""
          : t <= 0
            ? "Ready to withdraw"
            : Math.floor(t / 86400) +
              "d " +
              Math.floor((t % 86400) / 3600) +
              "h " +
              Math.floor((t % 3600) / 60) +
              "m " +
              (t % 60) +
              "s remaining · " +
              new Date(s.unlock * 1000).toLocaleString();
    };
    tick();
    if (s.unlock) timer = setInterval(tick, 1000);
  }
  $("loadStake").onclick = wrap(async () => {
    if (!session) throw Error("Sign in with Solana above first.");
    await position();
  });
  for (const action of ["stake", "exit", "withdraw", "buyback"])
    $(action).onclick = wrap(async () => {
      check();
      let amount;
      if (action === "stake") {
        const raw = $("stakeUnits").value.trim();
        if (!/^\d{1,9}(\.\d{1,6})?$/.test(raw) || !Number(raw))
          throw Error("Enter a positive amount with up to six decimals.");
        amount = String(Math.round(Number(raw) * 1e6));
      }
      const r = await api(action, { amount });
      check();
      const title = {
        stake:
          "Lock " +
          units(r.units) +
          " deFLOP. A seven-day cooldown begins only when you request unstaking. This program is unaudited.",
        exit:
          "Start seven-day cooldown for all " +
          units(r.units) +
          " deFLOP? You cannot add stake during cooldown.",
        withdraw: "Withdraw " + units(r.units) + " deFLOP to your wallet?",
        buyback:
          "Use " +
          price(Number(r.input)) +
          " from the treasury reserve. Burn " +
          units(r.min) +
          " deFLOP. Any output above that amount remains in the treasury.",
      };
      if (
        !confirm(
          "Solana mainnet · " +
            title[action] +
            "\nEstimated SOL debit including fees and rent: " +
            r.solDebit / 1e9,
        )
      )
        return;
      const [tx] = await wallet().features[
        "solana:signTransaction"
      ].signTransaction({
        account: account(),
        chain: "solana:mainnet",
        transaction: decode(r.wire),
      });
      check();
      const sig = bs58.encode(tx.signedTransaction.slice(1, 65));
      const link = document.createElement("a");
      link.href = "https://explorer.solana.com/tx/" + sig;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "Check transaction on Explorer ↗";
      $("utilityTx").replaceChildren(link);
      $("utilityTx").scrollIntoView({ block: "center" });
      await api("utilitySubmit", {
        wire: encode(tx.signedTransaction),
        permit: r.permit,
      });
      for (let i = 0; i < 16; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        check();
        const { state } = await api("utilityStatus", { sig });
        link.textContent = state + " · View on Explorer ↗";
        if (state === "Failed" || state === "finalized") {
          await position();
          return;
        }
      }
      show("Confirmation pending. Check Explorer before retrying.");
    });
  async function pay(j, payToken = false) {
    check();
    const { wire, input, min, solDebit } = await api("prepare", {
      id: j.id,
      payToken,
    });
    check();
    const fee = j.shares?.fee || 0;
    if (
      !confirm(
        (payToken
          ? "Swap " +
            units(input) +
            " deFLOP on Jupiter for at least " +
            price(Number(min)) +
            ". Estimated SOL debit " +
            solDebit / 1e9 +
            " including rent.\n"
          : "") +
          "Pay " +
          price(j.amount) +
          " on Solana mainnet? Provider " +
          j.provider +
          " receives " +
          price(j.amount - fee) +
          ". Marketplace fee " +
          price(fee) +
          ". Your wallet pays SOL network fees and account rent.",
      )
    )
      return;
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
