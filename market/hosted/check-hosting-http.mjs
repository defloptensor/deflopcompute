import nacl from "tweetnacl";
import bs58 from "bs58";
import jpeg from "jpeg-js";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { events } from "./stream-client.mjs";
const site = "http://127.0.0.1:"+(process.env.DEFLOP_LOCAL_PORT||8936),
  base = site + "/api/exchange";
async function call(data, auth = "", url = base) {
  const r = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + auth,
    },
    body: JSON.stringify(data),
  });
  const x = await r.json();
  if (!r.ok) throw Error(x.error);
  return x;
}
async function login() {
  const kp = nacl.sign.keyPair(),
    wallet = bs58.encode(kp.publicKey),
    sign = (m) => bs58.encode(nacl.sign.detached(Buffer.from(m), kp.secretKey));
  const c = await call({ action: "challenge", wallet });
  const { session } = await call({
    action: "login",
    challenge: c.challenge,
    signature: sign(c.message),
  });
  return {
    wallet,
    sign,
    send: (action, d = {}) => call({ action, ...d }, session),
  };
}
const buyer = await login(),
  host = await login();
const { key, endpoint } = await buyer.send("modelManage", {
  command: "create",
  cap: 10000,
  provider: host.wallet,
});
const url = base + "?model=" + endpoint;
let slot;
try {
  const image =
    "data:image/jpeg;base64," +
    jpeg
      .encode(
        { width: 224, height: 224, data: Buffer.alloc(224 * 224 * 4, 100) },
        88,
      )
      .data.toString("base64");
  const request = { action: "predict", requestId: "http_test_1", image };
  await assert.rejects(call(request, key, url), /No available GPU/);
  slot = await host.send("aiOffer", { amount: 10000 });
  const j = await call(request, key, url);
  assert.equal(j.job, slot.id);
  const work = await host.send("status", { id: j.job });
  const b = await chromium.launch({ channel: "chrome" });
  let labels, us;
  try {
    const p = await b.newPage();
    await p.goto(site + "/#hosting");
    const start = performance.now();
    labels = await p.evaluate(
      async (image) => (await import("/inference.js")).classify(image),
      work.image,
    );
    us = Math.round((performance.now() - start) * 1000);
  } finally {
    await b.close();
  }
  const signature = host.sign(
    JSON.stringify([
      "deFLOP classification v1",
      j.job,
      work.inputHash,
      labels.map(({ label, score }) => [label, score]),
      us,
    ]),
  );
  await host.send("aiComplete", { id: j.job, labels, signature, us });
  const review = await call({ action: "result", job: j.job }, key, url);
  assert.equal(review.state, "Review");
  assert(!review.predictions);
  const [status] = await Array.fromAsync(events(url,{action:"stream",job:j.job},{key}));
  assert.equal(status.state,"Review");
  assert.equal(status.settledMicroUSDC,0);
  assert(!status.predictions);
  await assert.rejects(Array.fromAsync(events(url,{action:"stream",job:j.job},{key:"bad"})),/key/);
  console.log(
    "HTTP signed GPU inference verified, predictions withheld, no payment",
  );
} finally {
  await buyer.send("modelManage", { command: "disable" });
  if (slot) await host.send("cancel", { id: slot.id }).catch(() => {});
}
