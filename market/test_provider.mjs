import nacl from "tweetnacl";
import bs58 from "bs58";
import assert from "node:assert/strict";
import { mkdtempSync, symlinkSync, mkdirSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
const root = mkdtempSync("/tmp/rf-test-");
mkdirSync(root + "/market/private", { recursive: true });
symlinkSync(resolve("../.venv"), root + "/.venv");
symlinkSync(resolve("worker.py"), root + "/market/worker.py");
const proc = spawn(process.execPath, [resolve("server.mjs")], {
  cwd: root + "/market",
  env: { ...process.env, PORT: 18842 },
});
const origin = "http://127.0.0.1:18842";
async function api(path, p = {}) {
  const r = await fetch(origin + "/" + path, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(p),
  });
  const v = await r.json();
  if (!r.ok) throw Error(v.error);
  return v;
}
try {
  await Promise.race([
    once(proc.stdout, "data"),
    once(proc, "exit").then(() => {
      throw Error("Test server failed");
    }),
  ]);
  const kp = nacl.sign.keyPair(),
    wallet = bs58.encode(kp.publicKey),
    bk = nacl.sign.keyPair(),
    buyer = bs58.encode(bk.publicKey);
  const c = await api("challenge", { alias: "cpu", wallet, rate: 10000 });
  const signed = {
    nonce: c.nonce,
    wallet,
    signature: bs58.encode(
      nacl.sign.detached(Buffer.from(c.message), kp.secretKey),
    ),
  };
  await api("offer", signed);
  await assert.rejects(api("offer", signed));
  await assert.rejects(
    api("challenge", { alias: "cpu", wallet: buyer, rate: 0 }),
  );
  const q = await api("quote", {
    alias: "cpu",
    n: 512,
    seed: 2,
    steps: 10,
    op: "mm",
  });
  assert.equal(q.amount, 27);
  await assert.rejects(api("run", { ...q, buyer, amount: 0 }));
  const request = { ...q, cap: 1000, buyer, wallet: buyer, mode: "direct" };
  const ch = await api("authorize", request);
  const j = await api("run", {
    ...request,
    nonce: ch.nonce,
    signature: bs58.encode(
      nacl.sign.detached(Buffer.from(ch.message), bk.secretKey),
    ),
  });
  assert.equal(j.status, "Review");
  assert.equal((await fetch(origin + "/result/" + j.id)).status, 400);
  await assert.rejects(
    api("prepare", { id: j.id, wallet: buyer, action: "pay" }),
    /Simulation failed/,
  );
  console.log(
    "Listing, replay rejection, pricing, output lock and unfunded mainnet simulation passed.",
  );
} finally {
  proc.kill();
  rmSync(root, { recursive: true, force: true });
}
