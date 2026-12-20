import { build } from "esbuild";
import nacl from "tweetnacl";
import bs58 from "bs58";
import jpeg from "jpeg-js";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Offline integration check. All wallets and the image are ephemeral.
// Bundle the production handler with in-memory Blob storage. Block every
// network request except the simulated payment RPC responses below.
process.env.DEFLOP_SECRET = randomBytes(32).toString("hex");
process.env.SOLANA_RPC = "https://rpc.invalid";
const here = dirname(fileURLToPath(import.meta.url));
globalThis.fetch = async () => {
  throw Error("Unexpected network request");
};
const mock = `
const db=new Map()
export async function list({prefix}){return {blobs:[...db.keys()].filter(k=>k.startsWith(prefix)).map(pathname=>({pathname}))}}
export async function head(path){return {etag:db.get(path).etag}}
export async function get(path,options){
 if(options.headers?.["Accept-Encoding"]!=="identity")throw Error("Compressed GET")
 const row=db.get(path);if(row)return {statusCode:200,stream:row.v,blob:{etag:globalThis.weakRead?"W/"+row.etag:globalThis.stale?"changed":row.etag}}}
export async function put(path,v,opt){
if(globalThis.rejectWrites)throw Error("precondition");
if(globalThis.oneConflict){globalThis.oneConflict=false;throw Error("precondition")}
const old=db.get(path); if((!opt.allowOverwrite&&old)||(opt.ifMatch&&old?.etag!==opt.ifMatch))throw Error('precondition');
db.set(path,{v,etag:String(Number(old?.etag||0)+1)})}
export async function del(path){db.delete(path)}
`;
const dir = fs.mkdtempSync(join(tmpdir(), "deflop-check-"));
const file = join(dir, "check.cjs");
async function load() {
  try {
    await build({
      stdin: {
        contents:
          'import handler from "./exchange.mjs"; import {classifyPixels} from "./mobilenet.mjs"; import weights from "./mobilenet.bin"; module.exports={handler,predict:rgb=>classifyPixels(rgb,weights)}',
        resolveDir: here,
      },
      bundle: true,
      target: "node22",
      ignoreAnnotations: true,
      platform: "node",
      format: "cjs",
      outfile: file,
      loader: { ".bin": "binary" },
      plugins: [
        {
          name: "testing",
          setup(b) {
            b.onResolve({ filter: /^@vercel\/blob$/ }, (a) => ({
              path: a.path,
              namespace: "mock",
            }));
            b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
              contents: mock,
            }));
            b.onLoad({ filter: /utility\.mjs$/ }, () => ({
              contents:
                'export function readUtility(){return {ready:true,tier:"Standard"}}; export function plan(){throw Error("no")};',
            }));
          },
        },
      ],
    });
    return createRequire(import.meta.url)(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const { handler, predict } = await load();
async function streamResult(endpoint,job){
 const frames=[];
 await handler({method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+sessions[3]},query:{model:endpoint},body:{action:"stream",job}},{
 setHeader(){},write(line){frames.push(JSON.parse(line));return true},end(){},status(){return this},json(data){frames.push(data)}
 });
 assert.equal(frames.length,1);
 return frames[0];
}
const wallets = [0, 1, 2].map(() => nacl.sign.keyPair());
const sessions = [];
const addr = (i) => bs58.encode(wallets[i].publicKey);
const sign = (i, m) =>
  bs58.encode(nacl.sign.detached(Buffer.from(m), wallets[i].secretKey));
async function api(i, action, params = {}, fail = false) {
  let response;
  await handler(
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + sessions[i],
      },
      body: { action, ...params },
    },
    {
      setHeader() {},
      status() {
        return this;
      },
      json(obj) {
        response = obj;
      },
    },
  );
  if (fail !== null)
    assert.equal(!!response.error, fail, action + " " + response.error);
  return response;
}
for (let i = 0; i < 3; i++) {
  const c = await api(i, "challenge", { wallet: addr(i) });
  sessions[i] = (
    await api(i, "login", {
      challenge: c.challenge,
      signature: sign(i, c.message),
    })
  ).session;
}
const amount = 10000;
const { id } = await api(0, "aiOffer", { amount });
assert.equal((await api(-1, "network")).offers.length, 1);
const buf = jpeg.encode(
  { width: 224, height: 224, data: Buffer.alloc(224 * 224 * 4, 100) },
  88,
).data;
const image = "data:image/jpeg;base64," + buf.toString("base64");
await api(0, "aiRequest", { id, image, amount }, true);
await api(1, "aiRequest", { id, image, amount: 1 }, true);
await api(1, "aiRequest", { id, image: "invalid", amount }, true);
let endpoint
if(process.argv.includes("--hosting")){
 const deploy=await api(1,"modelManage",{command:"create",cap:amount-1})
 endpoint=deploy.endpoint
 sessions[3]=deploy.key
 const payload={endpoint,requestId:"request_001",image}
 await api(3,"modelPredict",payload,true)
 await api(3,"aiList",{},true)
 const settings=await api(1,"modelManage",{command:"rotate",cap:amount,provider:addr(0)})
 await api(3,"modelPredict",payload,true)
 sessions[3]=settings.key
 await api(3,"modelPredict",{...payload,image:"invalid"},true)
 const a=await api(3,"modelPredict",payload)
 assert.equal(a.job,id)
 assert.equal((await api(3,"modelPredict",payload)).job,id)
 await api(3,"modelPredict",{...payload,requestId:"request_002"},true)
 assert(!a.image&&!a.buyer&&!a.predictions)
 await api(3,"modelResult",{endpoint,job:"0".repeat(61)},true)
}
const j = process.argv.includes("--hosting")?await api(1,"status",{id}):await api(1, "aiRequest", { id, image, amount });
assert(!j.image && !j.imagePath);
await api(2, "aiRequest", { id, image, amount }, true);
await api(2, "status", { id }, true);
assert.equal((await api(0, "status", { id })).image, image);
assert.equal((await api(-1, "network")).offers.length, 0);
const labels = await predict(
  jpeg.decode(buf, { formatAsRGBA: false, useTArray: true }).data,
);
const us = 1,
  body = (labels, i) => ({
    id,
    labels,
    us,
    signature: sign(
      i,
      JSON.stringify([
        "deFLOP classification v1",
        id,
        j.inputHash,
        labels.map(({ label, score }) => [label, score]),
        us,
      ]),
    ),
  });
await api(0, "aiComplete", body(labels, 1), true);
await api(
  0,
  "aiComplete",
  body(
    labels.map((x) => ({ ...x, label: x.label + "bad" })),
    0,
  ),
  true,
);
const review = await api(0, "aiComplete", body(labels, 0));
assert(review.result.verified);
if(endpoint){
 const frame=await streamResult(endpoint,id);
 assert.equal(frame.state,"Review");
 assert.equal(frame.settledMicroUSDC,0);
 assert(!frame.predictions&&!frame.receipt);
}
assert(!JSON.stringify(review).includes(labels[0].label));
await api(1, "download", { id }, true);
let finalized = false,
  broadcasts = 0,
  height = 400;
globalThis.fetch = async (url, options) => {
  assert.equal(url, "https://rpc.invalid");
  const { method, params } = JSON.parse(options.body);
  if (method === "simulateTransaction") {
    assert(
      Buffer.from(params[0], "base64").subarray(1, 65).equals(Buffer.alloc(64)),
    );
    if (globalThis.failSim)
      return Response.json({ result: { value: { err: "assertion failed" } } });
  }
  const data = {
    getBlockHeight: height,
    getGenesisHash: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
    getAccountInfo: { context: { slot: 1 } },
    getLatestBlockhash: {
      value: { blockhash: addr(0), lastValidBlockHeight: 500 },
    },
    simulateTransaction: { value: { err: null } },
    getSignatureStatuses: {
      value: [
        {
          confirmationStatus: finalized ? "finalized" : "confirmed",
          err: null,
        },
      ],
    },
  };
  if (method === "sendTransaction")
    (broadcasts++,
      (data.sendTransaction = bs58.encode(
        Buffer.from(params[0], "base64").subarray(1, 65),
      )));
  assert(Object.hasOwn(data, method), method);
  return Response.json({ result: data[method] });
};
globalThis.rejectWrites = true;
const { wire, paymentPermit } = await api(1, "prepare", { id });
assert.ok(paymentPermit);
globalThis.rejectWrites = false;
const b = Buffer.from(wire, "base64");
b.set(nacl.sign.detached(b.subarray(65), wallets[1].secretKey), 1);
const pay = { id, paymentPermit, wire: b.toString("base64") };
globalThis.stale = true;
assert.match((await api(1, "submit", pay, true)).error, /JOB_VERSION/);
globalThis.stale = false;
globalThis.weakRead = true;
await api(2, "submit", pay, true);
await api(1, "submit", { ...pay, paymentPermit: paymentPermit + "a" }, true);
const tampered = Buffer.from(b);
tampered[2] ^= 1;
await api(1, "submit", { ...pay, wire: tampered.toString("base64") }, true);
tampered[70] ^= 1;
tampered.set(
  nacl.sign.detached(tampered.subarray(65), wallets[1].secretKey),
  1,
);
assert.match(
  (await api(1, "submit", { ...pay, wire: tampered.toString("base64") }, true))
    .error,
  /MESSAGE_DIGEST/,
);
const {
  VersionedTransaction,
  TransactionMessage,
  ComputeBudgetProgram: budget,
  PublicKey,
} = await import("@solana/web3.js");
function walletEdit(edit) {
  const decoded = TransactionMessage.decompile(
    VersionedTransaction.deserialize(b).message,
  );
  decoded.instructions.unshift(
    budget.setComputeUnitLimit({ units: 200000 }),
    budget.setComputeUnitPrice({ microLamports: 5000 }),
  );
  edit?.(decoded);
  const tx = new VersionedTransaction(decoded.compileToV0Message());
  tx.sign([
    { publicKey: new PublicKey(addr(1)), secretKey: wallets[1].secretKey },
  ]);
  return { ...pay, wire: Buffer.from(tx.serialize()).toString("base64") };
}
for (const [edit, reason] of [
  [(m) => (m.recentBlockhash = addr(2)), /BLOCKHASH/],
  [
    (m) =>
      (m.instructions[1] = budget.setComputeUnitPrice({
        microLamports: 500001,
      })),
    /PRIORITY_FEE/,
  ],
  [(m) => m.instructions.push(m.instructions[0]), /MESSAGE_DIGEST/],
  [(m) => m.instructions.push(m.instructions[3]), /MESSAGE_DIGEST/],
  [(m) => (m.instructions[3].data[1] ^= 1), /MESSAGE_DIGEST/],
  [
    (m) => (m.instructions[3].keys[2].pubkey = new PublicKey(addr(2))),
    /MESSAGE_DIGEST/,
  ],
  [(m) => (m.instructions.at(-1).data[1] ^= 1), /MESSAGE_DIGEST/],
])
  assert.match((await api(1, "submit", walletEdit(edit), true)).error, reason);
const guard = new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");
function phantom(m) {
  m.instructions[1] = budget.setComputeUnitPrice({ microLamports: 375000 });
  m.instructions.push(
    {
      programId: guard,
      keys: [],
      data: Buffer.from("0f00001ea3b01c0000000005", "hex"),
    },
    {
      programId: guard,
      keys: [m.instructions[3].keys[0]],
      data: Buffer.from("090002000000000000000000", "hex"),
    },
  );
}
for (const change of [
  (m) => (m.instructions.at(-1).data[0] = 0),
  (m) => (m.instructions.at(-1).data[0] = 1),
  (m) => (m.instructions.at(-1).programId = new PublicKey(addr(2))),
  (m) => m.instructions.at(-1).keys.push(m.instructions[3].keys[1]),
  (m) => (m.instructions[3].data[1] ^= 1),
  (m) => (m.instructions[3].keys[2].pubkey = new PublicKey(addr(2))),
  (m) =>
    (m.instructions.at(-1).keys = [
      { pubkey: new PublicKey(addr(2)), isWritable: false, isSigner: false },
    ]),
]) {
  const attempt = walletEdit((m) => {
    phantom(m);
    change(m);
  });
  assert.match((await api(1, "submit", attempt, true)).error, /MESSAGE_DIGEST/);
}
const adjusted = walletEdit(phantom);
globalThis.failSim = true;
assert.match(
  (await api(1, "submit", adjusted, true)).error,
  /PAYMENT_SIMULATION/,
);
assert.equal((await api(1, "status", { id })).status, "Review");
globalThis.failSim = false;
assert.notEqual(adjusted.wire, pay.wire);
height = 501;
for (const candidate of [
  pay,
  adjusted,
  walletEdit((m) => m.instructions.splice(0, 2)),
  walletEdit((m) => m.instructions.splice(0, 1)),
]) {
  assert.match(
    (await api(1, "submit", candidate, true)).error,
    /Quote expired/,
  );
}
height = 400;
assert.equal(broadcasts, 0);
globalThis.oneConflict = true;
await Promise.all([
  api(1, "submit", adjusted, null),
  api(1, "submit", adjusted, null),
]);
assert.equal(broadcasts, 1);
await api(1, "submit", pay, true);
assert.equal((await api(1, "status", { id })).status, "Pending");
await api(1, "download", { id }, true);
assert.equal((await api(0, "aiList")).earnings.paid, 0);
finalized = true;
assert.equal((await api(1, "status", { id })).status, "Paid");
assert.equal((await api(0, "status", { id })).status, "Paid");
await api(2, "download", { id }, true);
assert.deepEqual((await api(1, "download", { id })).output, labels);
if(endpoint){
 const result=await api(3,"modelResult",{endpoint,job:id})
 assert.deepEqual(result.predictions,labels)
 assert(result.receipt&&result.transaction)
 const output=await streamResult(endpoint,id)
 assert.deepEqual(output.predictions,labels)
 assert.equal(output.settledMicroUSDC,amount)
 assert.equal(output.transaction,result.transaction)
 assert.deepEqual(await streamResult(endpoint,id),output)
 await api(1,"modelManage",{command:"disable"})
 await api(3,"modelResult",{endpoint,job:id},true)
 assert((await streamResult(endpoint,id)).error)
 console.log("Hosting key scope, cap, replay, verification, paid result and revocation passed")
}
assert.deepEqual((await api(-1, "network")).stats, {
  gross: 10000,
  paid: 1,
  net: 9500,
  fee: 500,
});
assert.equal((await api(0, "aiList")).earnings.net, 9500);
assert.equal((await api(1, "aiList")).earnings.net, 0);
// Two buyers trying to reserve a single slot must never both succeed.
const offer = await api(0, "aiOffer", { amount });
const requests = await Promise.all(
  [1, 2].map((i) => api(i, "aiRequest", { id: offer.id, image, amount }, null)),
);
assert.equal(requests.filter((r) => r.status === "Requested").length, 1);
assert.equal(requests.filter((r) => r.error).length, 1);
console.log(
  "AI classification, authentication, privacy, state and settlement checks passed using mocked RPC & Blob",
);

if (process.argv.includes("--swarm")||process.argv.includes("--hosting-ui")) {
  await (
    await import("./check-swarm.mjs")
  ).testSwarm({ api, addr, sign, handler, wallets });
}

if (process.argv.includes("--pipeline")) {
  await (await import("./check-pipeline.mjs")).testPipeline({api,addr,handler,wallets})
}
