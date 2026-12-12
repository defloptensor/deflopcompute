import nacl from "tweetnacl";
import bs58 from "bs58";
import assert from "node:assert/strict";
const url = "https://deflop-market.vercel.app/api/exchange";
async function call(session, action, p = {}) {
  const r = await fetch(url, {
    method: "POST",
    headers: {
      authorization: "Bearer " + session,
      "content-type": "application/json",
    },
    body: JSON.stringify({ action, ...p }),
  });
  const text = await r.text();
  if (!r.ok) throw Error(action + " " + r.status + " " + text.slice(0, 170));
  return JSON.parse(text);
}
async function login() {
  const kp = nacl.sign.keyPair(),
    wallet = bs58.encode(kp.publicKey);
  const { message, challenge } = await call("", "challenge", { wallet });
  const sig = bs58.encode(
    nacl.sign.detached(Buffer.from(message), kp.secretKey),
  );
  const { session } = await call("", "login", { challenge, signature: sig });
  return (a, p) => call(session, a, p);
}
const [host, buyer] = await Promise.all([login(), login()]);
const { id, code } = await host("offer", { rate: 10000 });
console.log("offer ok");
await assert.rejects(buyer("status", { id }), /Access denied/);
await buyer("pair", { id, pin: code.split(".")[1] });
console.log("pair ok");
const q = { id, n: 128, op: "mm", seed: 42, steps: 1, amount: 1, cap: 1 };
await assert.rejects(buyer("request", { ...q, cap: 0 }), /limit/);
await buyer("request", q);
const raw = Buffer.alloc(128 * 128 * 4);
await assert.rejects(
  host("complete", { id, output: raw.toString("base64"), us: 10 }),
  /CPU verification/,
);
let s = 43;
const make = () =>
  Float32Array.from({ length: 128 ** 2 }, () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s / 2147483648 - 1) * Math.sqrt(3 / 128);
  });
const x = make(),
  w = make();
for (let i = 0; i < 128; i++)
  for (let k = 0; k < 128; k++) {
    let v = 0;
    for (let l = 0; l < 128; l++) v += x[i * 128 + l] * w[l * 128 + k];
    raw.writeFloatLE(v, (i * 128 + k) * 4);
  }
const j = await host("complete", {
  id,
  output: raw.toString("base64"),
  us: 1000,
});
console.log("CPU check", j.status, j.result.maxError);
await assert.rejects(buyer("download", { id }), /Payment required/);
assert.ok((await buyer("list")).ids.includes(id));
await assert.rejects(buyer("prepare", { id }), /Simulation failed/);
console.log(
  "Unfunded mainnet simulation correctly blocked, unpaid output protected",
);
