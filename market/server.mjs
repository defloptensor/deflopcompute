import { cloudEnv, connection, connect, disconnect, pair } from "./managed.mjs";
import http from "node:http";
import fs from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes } from "node:crypto";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { network, hash, prepare, rpc } from "./chain.mjs";
import { isOffCurveAddress, address } from "@solana/kit";
process.umask(0o077);
fs.mkdirSync("private", { recursive: true });
const run = promisify(execFile),
  port = Number(process.env.PORT || 8842),
  origin = "http://127.0.0.1:" + port;
const rand = () => randomBytes(32).toString("hex");
const check = (x, msg = "Invalid request") => {
  if (!x) throw Error(msg);
};
const state = "private/state.json";
const db = fs.existsSync(state)
  ? JSON.parse(fs.readFileSync(state))
  : { jobs: {}, offers: {} };
const save = () => {
  fs.writeFileSync(state + ".tmp", JSON.stringify(db), { flush: true });
  fs.renameSync(state + ".tmp", state);
};
if (!fs.existsSync("private/receipt.seed"))
  fs.writeFileSync("private/receipt.seed", randomBytes(32), { flag: "wx" });
const key = nacl.sign.keyPair.fromSeed(fs.readFileSync("private/receipt.seed"));
async function python(arg) {
  try {
    return JSON.parse(
      (
        await run("../.venv/bin/python", ["worker.py", arg], {
          env: cloudEnv,
          timeout: arg.includes('"alias":"modal"') ? 600000 : 120000,
          killSignal: "SIGKILL",
        })
      ).stdout,
    );
  } catch (e) {
    console.error(e.stderr);
    throw Error(
      e.killed
        ? "Worker timeout"
        : "Execution failed. Check device connectivity and server log.",
    );
  }
}
let devices = await python("devices"),
  busy = false;
const challenges = new Map();
const job = (id) => {
  check(Object.hasOwn(db.jobs, id), "Job not found");
  return db.jobs[id];
};
const device = (alias) => {
  let d = devices.find((x) => x.alias === alias);
  check(d, "Unknown device");
  return d;
};
const offer = (d) =>
  db.offers[d.alias]?.fingerprint === d.fingerprint
    ? db.offers[d.alias]
    : undefined;
function terms(p) {
  const d = device(p.alias);
  check(
    ["mm", "mlp", "attention"].includes(p.op) &&
      [128, 256, 512, 1024].includes(p.n) &&
      [1, 10, 50, 100].includes(p.steps) &&
      Number.isInteger(p.seed) &&
      p.seed >= 0 &&
      p.seed < 2147483648,
  );
  const inputHash = p.inputHash || null;
  if (inputHash)
    check(
      typeof inputHash === "string" &&
        /^[a-f0-9]{64}$/.test(inputHash) &&
        fs.existsSync("private/" + inputHash + ".input") &&
        fs.statSync("private/" + inputHash + ".input").size === 4 * p.n * p.n,
      "Input does not match matrix size.",
    );
  const o = offer(d),
    flops = 2 * p.n ** 3 * p.steps * (p.op === "mm" ? 1 : 2);
  const amount = o ? Math.ceil((flops * o.rate) / 1e12) : 0;
  return {
    alias: d.alias,
    inputHash,
    label: d.label,
    op: p.op,
    n: p.n,
    steps: p.steps,
    seed: p.seed,
    provider: o?.wallet || null,
    amount,
    rate: o?.rate || 0,
    flops,
  };
}
function verify(p) {
  const c = challenges.get(p.nonce);
  challenges.delete(p.nonce);
  check(
    c &&
      Date.now() < c.until &&
      c.wallet === p.wallet &&
      nacl.sign.detached.verify(
        Buffer.from(c.message),
        bs58.decode(p.signature),
        bs58.decode(c.wallet),
      ),
    "Invalid or expired signature",
  );
  return c;
}
async function execute(j) {
  check(!busy, "Worker busy. Retry in a moment.");
  busy = true;
  j.status = "Running";
  save();
  try {
    j.result = await python(JSON.stringify(j));
    j.completed = Date.now();
    j.status = j.amount ? "Review" : "Complete";
    const payload = JSON.stringify(
      Object.fromEntries(
        Object.entries(j).filter(
          ([k]) => !["status", "pending", "tx"].includes(k),
        ),
      ),
    );
    j.receipt = {
      payload,
      signer: bs58.encode(key.publicKey),
      signature: bs58.encode(
        nacl.sign.detached(Buffer.from(payload), key.secretKey),
      ),
    };
  } catch (e) {
    j.error = e.message;
    j.status = "Failed";
  } finally {
    busy = false;
    save();
  }
  return j;
}
for (const j of Object.values(db.jobs))
  if (j.status === "Running") {
    j.status = "Failed";
    j.error = "Interrupted";
  }
save();
async function reconcile(j) {
  const p = j.pending;
  if (!p) return j;
  const s = (
    await rpc("getSignatureStatuses", [p.sig], {
      searchTransactionHistory: true,
    })
  ).value[0];
  if (j.pending !== p) return j;
  if (s?.err) {
    delete j.pending;
    save();
    throw Error("Transaction failed on chain");
  }
  if (s?.confirmationStatus === "finalized") {
    j.tx[p.action] = p.sig;
    delete j.pending;
    j.status = {
      pay: "Paid",
      fund: "Funded",
      release: "Paid",
      refund: "Refunded",
    }[p.action];
    if (p.action === "fund")
      j.expiry =
        ((await rpc("getBlockTime", s.slot).catch(() => null)) ||
          Math.floor(Date.now() / 1000)) + 1800;
    save();
  } else if (
    !s &&
    (await rpc("getBlockHeight", { commitment: "finalized" })) >
      p.height + 20 &&
    j.pending === p
  ) {
    delete j.pending;
    save();
    throw Error(
      "Signature absent past expiry. Check Explorer before retrying.",
    );
  }
  return j;
}
async function api(path, p) {
  for (const [nonce, c] of challenges)
    if (c.until < Date.now()) challenges.delete(nonce);
  if (path === "cloud") return connection();
  if (path === "connect") return connect();
  if (path === "disconnect") {
    check(!busy, "Wait for the active job to finish.");
    disconnect();
    devices = await python("devices");
    return {};
  }
  if (path === "pair") {
    await pair(p.code);
    devices = await python("devices");
    return {};
  }
  if (path === "network") return network();
  if (path === "list")
    return {
      devices: devices.map((d) => ({ ...d, offer: offer(d) })),
      jobs: Object.values(db.jobs).reverse(),
      busy,
      signer: bs58.encode(key.publicKey),
    };
  if (path === "refresh") {
    devices = await python("devices");
    return {};
  }
  if (path === "quote") return terms(p);
  if (path === "authorize") {
    const t = terms(p),
      wallet = address(p.wallet),
      nonce = rand(),
      until = Date.now() + 120000;
    check(
      t.amount > 0 && wallet !== t.provider && !isOffCurveAddress(wallet),
      "Use a separate buyer wallet.",
    );
    check(
      t.amount === p.amount && t.provider === p.provider,
      "Price changed. Refresh devices.",
    );
    check(["direct", "escrow"].includes(p.mode));
    if (p.mode === "escrow")
      check((await network()).escrow, "Escrow unavailable");
    const spec = JSON.stringify({ ...t, mode: p.mode });
    const message = [
      origin,
      "Request compute. This signature does not transfer funds.",
      spec,
      wallet,
      nonce,
      until,
    ].join("\n");
    challenges.set(nonce, { wallet, message, until, spec });
    return { nonce, message };
  }
  if (path === "challenge") {
    const { wallet, alias, rate } = p,
      d = device(alias);
    check(!isOffCurveAddress(address(wallet)));
    check(Number.isInteger(rate) && rate >= 0 && rate <= 10000000);
    check(
      !offer(d) || offer(d).wallet === wallet,
      "Only the current provider can change this listing.",
    );
    const nonce = rand(),
      until = Date.now() + 120000;
    const message = [
      origin,
      "Publish local deFLOP listing",
      JSON.stringify({
        wallet,
        alias,
        rateMicroUSDCPerTFLOP: rate,
        nonce,
        until,
      }),
    ].join("\n");
    challenges.set(nonce, {
      wallet,
      message,
      until,
      rate,
      alias,
      fingerprint: d.fingerprint,
    });
    return { message, nonce };
  }
  if (path === "offer") {
    const c = verify(p),
      d = device(c.alias);
    check(!c.spec);
    check(
      d.fingerprint === c.fingerprint &&
        (!offer(d) || offer(d).wallet === c.wallet),
    );
    if (c.rate)
      db.offers[c.alias] = {
        wallet: c.wallet,
        rate: c.rate,
        fingerprint: c.fingerprint,
      };
    else delete db.offers[c.alias];
    save();
    return {};
  }
  if (path === "run") {
    const t = terms(p);
    check(
      t.amount === p.amount && t.provider === p.provider,
      "Quote changed. Refresh.",
    );
    if (t.alias === "modal")
      check(
        connection().linked && p.cloudApproved === true,
        "Confirm cloud billing to run.",
      );
    if (t.amount)
      check(
        Number.isSafeInteger(p.cap) && p.cap >= t.amount,
        "Job exceeds your USDC limit.",
      );
    const mode = p.mode || "direct";
    check(["direct", "escrow"].includes(mode));
    if (t.amount)
      check(
        verify(p).spec === JSON.stringify({ ...t, mode }) &&
          p.wallet === p.buyer,
        "Request signature mismatch",
      );
    else check(mode === "direct");
    const data = {
      ...t,
      buyer: t.amount ? p.buyer : null,
      mode,
      created: Date.now(),
      nonce: rand(),
    };
    const id = hash(JSON.stringify(data)).toString("hex");
    check(!busy, "Worker busy");
    const j = (db.jobs[id] = { ...data, id, status: "Quoted", tx: {} });
    save();
    return mode === "escrow" ? j : execute(j);
  }
  const j = job(p.id);
  if (path === "status") return reconcile(j);
  if (path === "execute") {
    check(
      j.status === "Funded" && !j.pending && Date.now() / 1000 + 130 < j.expiry,
      "Too close to expiry. Refund after timeout.",
    );
    return execute(j);
  }
  if (path === "prepare") {
    const { action } = p;
    check(!j.pending && p.wallet === j.buyer && j.amount > 0);
    check(
      action === "pay"
        ? j.mode === "direct" && j.status === "Review"
        : j.mode === "escrow" &&
            ((action === "fund" && j.status === "Quoted") ||
              (action === "release" && j.status === "Review") ||
              (action === "refund" &&
                ["Failed", "Review", "Funded"].includes(j.status))),
    );
    const old = j.intent;
    const intent = await prepare(j, action);
    check(j.intent === old && !j.pending);
    j.intent = intent;
    save();
    return intent;
  }
  if (path === "submit") {
    const raw = Buffer.from(p.wire, "base64"),
      intent = j.intent;
    check(
      intent &&
        !j.pending &&
        raw[0] === 1 &&
        raw
          .subarray(65)
          .equals(Buffer.from(intent.wire, "base64").subarray(65)) &&
        nacl.sign.detached.verify(
          raw.subarray(65),
          raw.subarray(1, 65),
          bs58.decode(j.buyer),
        ),
      "Wrong signed payment",
    );
    j.pending = {
      sig: bs58.encode(raw.subarray(1, 65)),
      action: intent.action,
      height: intent.height,
    };
    delete j.intent;
    save();
    await rpc("sendTransaction", p.wire, {
      encoding: "base64",
      preflightCommitment: "confirmed",
      maxRetries: 4,
    }).catch((e) => console.error(e.message));
    return j;
  }
  throw Error("Unknown operation");
}
http
  .createServer(async (req, res) => {
    res.setHeader("cache-control", "no-store");
    res.setHeader(
      "content-security-policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    );
    res.setHeader("x-content-type-options", "nosniff");
    try {
      check(req.headers.host === "127.0.0.1:" + port);
      const path = req.url;
      if (path === "/favicon.ico") {
        res.statusCode = 204;
        return res.end();
      }
      if (req.method === "GET") {
        const diagram = {
          "/deflop-compute.png": "overview",
          "/deflop-validation.png": "opset",
          "/deflop-steps.png": "steps",
          "/deflop-protections.png": "protections",
          "/deflop-models.png": "benchmark",
          "/deflop-gpus.png": "benchmark-gpus",
          "/deflop-llm.png": "benchmark-llm",
          "/deflop-projection.png": "benchmark-projection",
        };
        if (Object.hasOwn(diagram, path)) {
          res.setHeader("content-type", "image/png");
          return res.end(
            fs.readFileSync("../docs/images/" + diagram[path] + "-dark.png"),
          );
        }
        const types = {
          "/": "text/html",
          "/app.js": "text/javascript",
          "/style.css": "text/css",
          "/deflop.svg": "image/svg+xml",
          "/jetbrains-mono.woff2": "font/woff2",
          "/space-grotesk.woff2": "font/woff2",
        };
        if (Object.hasOwn(types, path)) {
          res.setHeader("content-type", types[path] + "; charset=utf-8");
          return res.end(
            fs.readFileSync("public" + (path === "/" ? "/index.html" : path)),
          );
        }
        if (/^\/result\/[a-f0-9]{64}$/.test(path)) {
          const j = job(path.slice(8));
          check(
            j.result && ["Paid", "Complete"].includes(j.status),
            "Payment required",
          );
          res.setHeader("content-type", "application/octet-stream");
          res.setHeader(
            "content-disposition",
            'attachment; filename="' + j.id + '.f32"',
          );
          return res.end(fs.readFileSync("private/" + j.id + ".f32"));
        }
      }
      if (
        path === "/upload" &&
        req.method === "POST" &&
        req.headers.origin === origin &&
        req.headers["content-type"] === "application/octet-stream"
      ) {
        const size = Number(req.headers["content-length"]);
        check(
          [128, 256, 512, 1024].some((n) => n * n * 4 === size),
          "Choose a square float32 matrix of size 128, 256, 512 or 1024.",
        );
        const chunks = [];
        let len = 0;
        for await (const chunk of req) {
          len += chunk.length;
          check(len <= size);
          chunks.push(chunk);
        }
        const bytes = Buffer.concat(chunks);
        check(bytes.length === size);
        for (let i = 0; i < size; i += 4)
          check(
            Math.abs(bytes.readFloatLE(i)) <= 100,
            "Values must be finite and between −100 and 100.",
          );
        const inputHash = hash(bytes).toString("hex"),
          file = "private/" + inputHash + ".input";
        if (!fs.existsSync(file)) fs.writeFileSync(file, bytes, { flag: "wx" });
        res.setHeader("content-type", "application/json");
        return res.end(JSON.stringify({ inputHash, n: Math.sqrt(size / 4) }));
      }
      check(
        req.method === "POST" &&
          req.headers.origin === origin &&
          req.headers["content-type"] === "application/json",
      );
      let body = "";
      for await (const b of req) {
        body += b;
        check(body.length < 16000);
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(await api(path.slice(1), JSON.parse(body))));
    } catch (e) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: e.message }));
    }
  })
  .listen(port, "127.0.0.1", () => console.log(origin));
