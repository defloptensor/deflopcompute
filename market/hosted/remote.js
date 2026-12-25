import {setupSpec} from "./spec-ui.mjs";
import { setupPipeline } from "./pipeline.js";
import {setupStream} from "./stream-ui.js";
import {setupHosting} from "./hosting.js";
import {setupSwarm} from "./swarm.js";
import {setupPilot} from "./autopilot.js";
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
    resetHosting();
    swarm.reset();
    resetPilot();
    resetPipeline();
    resetStake();
    resetImage();
    earned(null);
    $("walletSelect").replaceChildren();
    $("walletSelect").hidden = true;
    $("walletSummary").replaceChildren();
    $("walletNote").textContent =
      "Sign in to see private requests and payments.";
    $("jobsLogin").textContent = "Sign in with Solana";
    session = owner = "";
    populate();
    job = null;
    for (const id of ["orders", "orderInfo", "remoteInfo"])
      $(id).replaceChildren();
    for (const id of ["mtsecret", "mtid", "pin", "rcode"]) $(id).value = "";
    $("codeLabel").hidden = $("cloudHost").hidden = $("buyPanel").hidden = true;
    $("loginInfo").textContent = "Sign in to manage jobs across devices.";
    $("login").textContent = "Sign in with Solana";
    $("aiLoginJump").hidden = false;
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
        if (e.message.startsWith("Session expired")) clear();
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
  let listings = [],
    image = "",
    epoch = 0;
  const modelPath = "/inference.js";
  function resetImage() {
    image = "";
    $("aiImage").value = "";
    $("aiPreview").hidden = true;
    $("aiPreview").removeAttribute("src");
  }
  function pick() {
    const available = listings.filter(
      (o) => o.provider !== owner && o.expires > Date.now(),
    );
    return $("aiProvider").value === "auto"
      ? available[0]
      : available.find((o) => o.id === $("aiProvider").value);
  }
  function showQuote() {
    const o = pick();
    $("aiRequest").disabled = !o || !image;
    $("aiQuote").textContent = o
      ? o.provider +
        " · " +
        price(o.amount) +
        " including " +
        price(split(o.amount).fee) +
        " fee · expires " +
        new Date(o.expires).toLocaleTimeString()
      : "No available offers from other wallets. Refresh later or offer your GPU.";
  }
  function populate() {
    const select = $("aiProvider"),
      previous = select.value;
    const offers = listings.filter(
      (o) => o.provider !== owner && o.expires > Date.now(),
    );
    select.replaceChildren(
      new Option("Auto-match · lowest price", "auto"),
      ...offers.map(
        (o) =>
          new Option(
            o.provider.slice(0, 5) +
              "…" +
              o.provider.slice(-5) +
              " · " +
              o.tier +
              " · " +
              price(o.amount),
            o.id,
          ),
      ),
    );
    if (offers.some((o) => o.id === previous)) select.value = previous;
    select.disabled = !offers.length;
    showQuote();
  }
  async function network() {
    const n = ++epoch;
    try {
      const { offers, stats } = await api("network");
      if (n !== epoch) return;
      listings = offers.sort((a, b) => a.amount - b.amount);
      $("aiCount").textContent = listings.length;
      $("aiPaid").textContent = stats.paid;
      $("aiGross").textContent = units(stats.gross);
      $("aiNet").textContent = units(stats.net);
      populate();
    } catch {
      if (n !== epoch) return;
      listings = [];
      populate();
      for (const id of ["aiCount", "aiPaid", "aiGross", "aiNet"])
        $(id).textContent = "—";
      $("aiQuote").textContent =
        "Could not load offers. Refresh the network to retry.";
    }
  }
  function earned(e) {
    $("aiEarnings").textContent = e
      ? price(e.net) + " earned · " + e.paid + " paid classifications"
      : "Sign in to see earnings from paid classifications.";
  }
  $("aiProvider").onchange = showQuote;
  $("aiRefresh").onclick = wrap(async () => {
    await network();
    if (session) await sync($("orders").value);
  });
  $("aiImage").onchange = wrap(async () => {
    const file = $("aiImage").files[0];
    image = "";
    $("aiPreview").hidden = true;
    showQuote();
    if (!file) return;
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size > 10000000
    )
      throw Error("Choose a JPEG, PNG or WebP up to 10 MB.");
    const bitmap = await createImageBitmap(file);
    try {
      if ($("aiImage").files[0] !== file) return;
      const canvas = document.createElement("canvas"),
        side = Math.min(bitmap.width, bitmap.height);
      canvas.width = canvas.height = 224;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, 224, 224);
      ctx.drawImage(
        bitmap,
        (bitmap.width - side) / 2,
        (bitmap.height - side) / 2,
        side,
        side,
        0,
        0,
        224,
        224,
      );
      image = canvas.toDataURL("image/jpeg", 0.9);
      $("aiPreview").src = image;
      $("aiPreview").hidden = false;
      showQuote();
    } finally {
      bitmap.close();
    }
  });
  function offerPrice() {
    const el = $("aiPrice");
    const amount = Math.round(Number(el.value) * 1e6);
    return el.validity.valid && amount >= 1000 && amount <= 10000000
      ? amount
      : 0;
  }
  $("aiPrice").oninput = () => {
    const n = offerPrice();
    $("aiPriceNet").textContent = n
      ? "You receive " + price(split(n).net) + " after the 5% fee."
      : "Enter 0.001 to 10 USDC with up to six decimals.";
  };
  $("aiPrice").oninput();
  async function openJob(j) {
    render(j);
    $("remoteJobs").scrollIntoView();
    await sync(j.id);
    await network();
  }
  $("aiOffer").onclick = wrap(async () => {
    check();
    const amount = offerPrice();
    if (!amount) throw Error("Check your classification price.");
    show("Testing MobileNet on your browser GPU…");
    try {
      const { validateProviderGPU } = await import(modelPath);
      await validateProviderGPU();
      check();
      if (amount !== offerPrice())
        throw Error("Price changed. Review it and publish again.");
      show("Working…");
      await openJob(await api("aiOffer", { amount }));
    } catch (e) {
      show("");
      throw e;
    }
  });
  $("aiRequest").onclick = wrap(async () => {
    check();
    const o = pick();
    if (!o || !image)
      throw Error("Refresh the network and select an image and provider.");
    if (
      !confirm(
        "Share the image crop with deFLOP and provider " +
          o.provider +
          "?\n\n" +
          price(o.amount) +
          " to unlock predictions after processing. No payment is made now.",
      )
    )
      return;
    const j = await api("aiRequest", { id: o.id, amount: o.amount, image });
    resetImage();
    await openJob(j);
  });
  const signedLabels = (j, labels, us) =>
    new TextEncoder().encode(
      JSON.stringify([
        "deFLOP classification v1",
        j.id,
        j.inputHash,
        labels.map(({ label, score }) => [label, score]),
        us,
      ]),
    );
  async function infer(j) {
    check();
    if (!j.image || (await hash(decode(j.image.split(",")[1]))) !== j.inputHash)
      throw Error("Image checksum mismatch. Refresh the job.");
    show("Running MobileNet on the provider GPU…");
    const { classify } = await import(modelPath);
    const start = performance.now();
    const labels = (await classify(j.image)).map(({ label, score }) => ({
      label,
      score,
    }));
    const us = Math.max(1, Math.round((performance.now() - start) * 1e3));
    check();
    if (owner !== j.provider || job?.id !== j.id)
      throw Error("Job changed. Refresh and retry.");
    show("Sign the predictions with your provider wallet.");
    const [s] = await wallet().features["solana:signMessage"].signMessage({
      account: account(),
      message: signedLabels(j, labels, us),
    });
    check();
    show("Verifying predictions…");
    render(
      await api("aiComplete", {
        id: j.id,
        labels,
        us,
        signature: bs58.encode(s.signature),
      }),
    );
    show("");
    $("remoteJobs").scrollIntoView();
  }
  async function verifiedOutput(j) {
    const { output } = await api("download", { id: j.id });
    const raw = JSON.stringify(output);
    if (
      (await hash(new TextEncoder().encode(raw))) !== j.result.sha256 ||
      !nacl.sign.detached.verify(
        signedLabels(j, output, j.result.us),
        bs58.decode(j.result.signature),
        bs58.decode(j.provider),
      )
    )
      throw Error("Predictions do not match the provider receipt.");
    check();
    return output;
  }
  async function results(j) {
    const output = await verifiedOutput(j);
    if (job?.id !== j.id) return;
    const list = document.createElement("ol");
    list.id = "aiResult";
    for (const { label, score } of output) {
      const item = document.createElement("li"),
        bar = document.createElement("progress");
      bar.max = 1;
      bar.value = score;
      item.append(label + " · " + (100 * score).toFixed(2) + "%", bar);
      list.append(item);
    }
    $("aiResult")?.remove();
    $("orderInfo").append(list);
    list.scrollIntoView({ block: "center" });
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
          (j.kind === "classification"
            ? " · MobileNet · " + price(j.amount)
            : j.n
              ? " · " + j.op + " · " + j.n + "² · " + price(j.amount)
              : " · " + price(j.rate) + " / TFLOP"),
        link,
      );
    }
    const box = $("orderInfo");
    box.replaceChildren();
    $("cloudHost").hidden = $("buyPanel").hidden = true;
    if (!j) return;
    const host = owner === j.provider,
      ai = j.kind === "classification";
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
      return b;
    }
    line(
      j.status +
        " · " +
        (host ? "Provider" : "Buyer") +
        " · " +
        (ai
          ? "MobileNet · " + price(j.amount) + " / image"
          : price(j.rate) + " / TFLOP"),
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
      button("Cancel job", async () => {
        render(await api("cancel", { id: j.id }));
        if (ai) await network();
      });
      if (ai)
        line(
          j.expires < Date.now()
            ? "Expired. Start a new classification."
            : j.status === "Open"
              ? "Waiting for a buyer. Use Refresh jobs to check for a request."
              : host
                ? "Run MobileNet, then sign the result. You can decline by cancelling."
                : "Waiting for the provider. Use Refresh jobs to check for a result.",
        );
    }
    if (!host && j.status === "Paired") {
      $("buyPanel").hidden = false;
      quote();
      button("Choose workload", () => $("task").scrollIntoView());
    }
    if (ai && host && j.status === "Requested" && j.expires > Date.now()) {
      button("Classify on GPU", () => infer(j)).id = "aiRun";
    }
    if (!ai && host && j.status === "Requested") {
      button("Run on browser GPU", () => work(j, false));
      $("cloudHost").hidden = !!j.pipeline;
      if(!j.pipeline)
      button("Use Modal instead", () => $("cloudSetup").scrollIntoView());
    }
    if(j.pipeline) line("Tensor Pipeline · supplied input SHA-256 "+j.inputHash);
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
      if (ai) {
        if (!j.result.verified) throw Error("Unverified classification");
        line(
          "Model check passed · Provider runtime " +
            (j.result.us / 1e6).toFixed(2) +
            " s",
        );
        if (j.status === "Review")
          line(
            host
              ? "Result submitted. Earnings count only after the buyer pays."
              : "Payment unlocks five predictions. Model verification does not guarantee accurate predictions.",
          );
      } else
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
    if(j.status==="Paid"&&j.tx?.pay&&j.receipt){
      const agreed=j.consent?.[host?"provider":"buyer"];
      line("Optional public receipt · Both parties must agree. The Solana transaction reveals wallet addresses.");
      button(agreed?"Check publication":"Share public proof",async()=>{
        if(!agreed&&!confirm("Permanently consent to publishing the job ID, workload type and dimensions, timing, result hash, verification metrics, price and transaction link once both parties agree? Wallets can be identified from the payment."))return;
        const r=await api("publishProof",{id:j.id});
        if(r.waiting)return line("Consent saved. Awaiting the other party.");
        const a=document.createElement("a");a.href="/proofs.html#"+j.id;a.textContent="View published receipt";box.append(a);
      });
    }
    if (ai && j.status === "Paid") network();
    if (ai && !host && j.status === "Paid")
      button("View verified predictions", () => results(j));
    if (!ai && !host && j.status === "Paid")
      button("Download tensor", async () => {
        const b = decode((await api("download", { id: j.id })).output);
        if ((await hash(b)) !== j.result.sha256)
          throw Error("Output hash mismatch");
        saveFile(new Blob([b]), j.id + ".f32");
      });
  }
  async function sync(select) {
    check();
    const [regular, classifier] = await Promise.all([
      api("list"),
      api("aiList"),
    ]);
    const rows = [...regular.ids, ...classifier.ids].sort();
    earned(classifier.earnings);
    if (select && !rows.includes(select)) rows.unshift(select);
    $("orders").replaceChildren(
      ...rows.map(
        (id) =>
          new Option(
            new Date(9999999999999 - Number(id.slice(0, 13))).toLocaleString() +
              " · " +
              id.slice(-8) +
              (classifier.ids.includes(id) ? " · MobileNet" : ""),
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
    if ($("orders").value) {
      const current = await api("status", { id: $("orders").value });
      render(current);
      if (
        current.kind === "classification" &&
        current.status === "Paid" &&
        current.provider === owner
      )
        earned((await api("aiList")).earnings);
    }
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
    resetHosting();
    $("mhLogin").hidden=true;
    swarm.restore();
    $("loginInfo").textContent = "Signed in · " + owner;
    $("login").textContent = "Renew session";
    $("aiLoginJump").hidden = true;
    await Promise.all([sync(), network()]);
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
    if(modal && j.pipeline) throw Error("Use the browser GPU for pipeline requests.");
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
      const input=j.pipeline?decode((await api("stageInput",{id:j.id})).input):null;
      if(input && await hash(input)!==j.inputHash) throw Error("Stage input integrity check failed.");
      const result = await compute(q, input?.buffer);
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
    const { wire, input, min, solDebit, paymentPermit } = await api("prepare", {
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
      await api("submit", {
        id: j.id,
        paymentPermit,
        wire: encode(tx.signedTransaction),
      }),
    );
    for (let i = 0; i < 12 && job?.pending; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      check();
      render(await api("status", { id: j.id }));
    }
  }
  setupSpec();
  const resetPipeline=setupPipeline({api,check,user:()=>owner,price,hash,decode,encode,sync});
  setupStream();
  const resetHosting=setupHosting({api,check,user:()=>owner,openJob});
  const swarm=setupSwarm({api,check,user:()=>owner,price,openJob,wrap,hash,decode,modelPath,verifiedOutput});
  const resetPilot=setupPilot({api,check,user:()=>owner,price,openJob,wrap,hash,decode,modelPath});
  network();
  return clear;
}
