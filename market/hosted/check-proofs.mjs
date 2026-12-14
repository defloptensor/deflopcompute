import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { inspect } from "./proofs.mjs";
import bs58 from "bs58";
for (const name of ["cpu", "webgl", "relu"]) {
  const envelope = JSON.parse(
    fs.readFileSync("hosted/proofs/" + name + ".json"),
  );
  const { j } = inspect(envelope);
  assert.equal(
    createHash("sha256")
      .update(fs.readFileSync("hosted/proofs/" + name + ".f32"))
      .digest("hex"),
    j.result.sha256,
  );
  assert.throws(() =>
    inspect({ ...envelope, payload: envelope.payload + " " }),
  );
}
const store = new Map();
const fake = {
  get: async (path) =>
    store.has(path)
      ? {
          statusCode: 200,
          blob: { etag: "one" },
          stream: JSON.stringify(store.get(path)),
        }
      : null,
  put: async (path, data) => store.set(path, JSON.parse(data)),
  list: async ({ prefix }) => ({
    blobs: [...store.keys()]
      .filter((k) => k.startsWith(prefix))
      .map((pathname) => ({ pathname })),
  }),
};
const code = await build({
  entryPoints: ["hosted/exchange.mjs"],
  platform: "node",
  target: "node22",
  format: "cjs",
  bundle: true,
  external: ["@vercel/blob"],
  ignoreAnnotations: true,
  loader: { ".bin": "binary" },
  write: false,
});
const mod = { exports: {} };
const req = createRequire(import.meta.url);
new Function("require", "module", "exports", code.outputFiles[0].text)(
  (k) => (k === "@vercel/blob" ? fake : req(k)),
  mod,
  mod.exports,
);
process.env.DEFLOP_SECRET = randomBytes(32).toString("hex");
const id = "1234567890123" + randomBytes(24).toString("hex"),
  path = "v1/pair/" + id + ".json";
const job = {
  id,
  provider: "alice",
  buyer: "bob",
  status: "Review",
  op: "mm",
  amount: 1500,
  seed: 200,
  labels: ["private"],
  receipt: {},
  tx: { pay: bs58.encode(randomBytes(64)) },
  result: { sha256: "a".repeat(64), us: 500, maxError: 0 },
};
store.set(path, job);
async function call(wallet, action = "publishProof", params = { id }) {
  const body = Buffer.from(
    JSON.stringify({ wallet, type: "session", exp: Date.now() + 60000 }),
  ).toString("base64url");
  const auth =
    body +
    "." +
    createHmac("sha256", process.env.DEFLOP_SECRET).update(body).digest("hex");
  let data;
  await mod.exports.default(
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + auth,
      },
      body: { action, ...params },
    },
    {
      setHeader() {},
      status() {
        return this;
      },
      json(o) {
        data = o;
      },
    },
  );
  return data;
}
assert.ok((await call("bob")).error);
job.status = "Paid";
assert.ok((await call("stranger")).error);
assert.ok((await call("bob")).waiting);
assert.equal((await call(null, "proofs", {})).records.length, 0);
assert.ok((await call("alice")).published);
const { records, signer } = await call(null, "proofs", {});
assert.equal(records.length, 1);
const rec = inspect(records[0], signer);
assert.equal(rec.j.tx.pay, job.tx.pay);
for (const key of ["seed", "labels", "buyer", "provider", "receipt"])
  assert.ok(!(key in rec.j));
assert.throws(() => inspect(records[0], "untrusted"));
console.log(
  "Three receipts, file hashes, tampering, consent, privacy and settlement checks passed.",
);
