import {disclosure,inspect} from './proofs.mjs';
import { paymentShape } from "./payment-message.mjs";
import {
  aiIndex,
  aiRoot,
  offers,
  offerPath,
  takeDown,
  accountPaid,
  totals,
  parseImage,
  classifyResult,
} from "./network.mjs";
import { readUtility, plan } from "./utility.mjs";
import { treasury, split } from "./constants.mjs";
import { get, put, list, head } from "@vercel/blob";
import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { prepare, rpc, hash } from "../chain.mjs";
const site = "https://deflop-market.vercel.app";
const hex = () => randomBytes(24).toString("hex");
class Invalid extends Error {}
class Conflict extends Invalid {}
function check(x, msg = "Invalid request") {
  if (!x) throw new Invalid(msg);
}
const secret = () => {
  const s = process.env.DEFLOP_SECRET;
  check(s?.length >= 48, "Service configuration missing");
  return s;
};
const sign = (x) => createHmac("sha256", secret()).update(x).digest("hex");
const token = (data) => {
  const body = Buffer.from(JSON.stringify(data)).toString("base64url");
  return body + "." + sign(body);
};
function parse(t, type) {
  check(typeof t === "string" && t.length < 1500, "Sign in with your wallet.");
  const [body, sig] = t.split(".");
  check(
    /^[a-f0-9]{64}$/.test(sig) &&
      timingSafeEqual(Buffer.from(sig), Buffer.from(sign(body))),
    "Invalid session",
  );
  const o = JSON.parse(Buffer.from(body, "base64url"));
  check(
    o.type === type && o.exp > Date.now(),
    "Session expired. Sign in again.",
  );
  return o;
}
const message = (c) =>
  [
    site,
    "Sign in to deFLOP remote compute. No payment or transfer.",
    c.wallet,
    c.nonce,
    new Date(c.exp).toISOString(),
  ].join("\n");
const opts = {
  access: "private",
  addRandomSuffix: false,
  contentType: "application/json",
};
async function read(path) {
  // Compressed GET responses can carry a weak ETag that Blob rejects for If-Match.
  const r = await get(path, {
    access: "private",
    useCache: false,
    headers: { "Accept-Encoding": "identity" },
  });
  check(
    r?.statusCode === 200,
    "Record unavailable. Check the invitation or refresh.",
  );
  const value = await new Response(r.stream).json();
  let revision = r.blob.etag;
  if (revision?.startsWith("W/")) {
    const current = await head(path);
    check(
      current.etag &&
        !current.etag.startsWith("W/") &&
        revision === "W/" + current.etag,
      "Job changed while loading. Refresh to review its latest state.",
    );
    revision = current.etag;
  }
  return [value, revision];
}
async function save(path, value, etag, ttlDays) {
  try {
    await put(path, JSON.stringify(value), {
      ...opts,
      ...(etag ? { ifMatch: etag, allowOverwrite: true } : {}),
      ...(ttlDays ? { ttlDays } : {}),
    });
  } catch (e) {
    if (/precondition|already exists/i.test(e.message))
      throw new Conflict("Record changed. Refresh before retrying.");
    throw e;
  }
}
const root = (w) => "v1/" + sign(w) + "/";
const index = (w, id) => root(w) + id + ".json";
const slot = (id) => "v1/pair/" + id + ".json";
const digest = (b) => hash(b).toString("hex");
const pub = (j) => {
  const { inviteHash, intent, pipeBytes, imagePath, labels, ...rest } = j;
  return rest;
};
function receipt(j) {
  const kp = nacl.sign.keyPair.fromSeed(hash("receipt/" + secret()));
  const payload = JSON.stringify(pub(j));
  return {
    payload,
    signer: bs58.encode(kp.publicKey),
    signature: bs58.encode(
      nacl.sign.detached(Buffer.from(payload), kp.secretKey),
    ),
  };
}
function pipelineTensor(encoded,n,expected){
  check(typeof encoded==="string" && encoded.length===4*Math.ceil(n*n*4/3),"Incorrect stage input size.");
  const bytes=Buffer.from(encoded,"base64");
  check(bytes.length===n*n*4 && digest(bytes)===expected,"Stage input hash mismatch.");
  const x=new Float32Array(Uint8Array.from(bytes).buffer);
  check(x.every(Number.isFinite),"Non-finite input.");
  return x;
}
function reference(j) {
  const n = j.n,
    len = n * n;
  let state = j.seed + 1;
  const make = () =>
    Float32Array.from({ length: len }, () => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return (state / 2147483648 - 1) * Math.sqrt(3 / n);
    });
  function mul(a, b) {
    const c = new Float32Array(len);
    for (let i = 0; i < n; i++)
      for (let k = 0; k < n; k++) {
        const v = a[i * n + k];
        for (let l = 0; l < n; l++) c[i * n + l] += v * b[k * n + l];
      }
    return c;
  }
  const x = j.pipeline ? pipelineTensor(j.pipeBytes,n,j.inputHash) : make(),
    w = make(),
    y = mul(x, w);
  if (j.op === "mm") return y;
  if (j.op === "mlp")
    return mul(
      y.map((v) => Math.max(0, v)),
      w,
    );
  for (let i = 0; i < len; i += n) {
    const row = y.subarray(i, i + n),
      m = Math.max(...row);
    let sum = 0;
    for (let l = 0; l < n; l++) {
      row[l] = Math.exp(row[l] - m);
      sum += row[l];
    }
    for (let l = 0; l < n; l++) row[l] /= sum;
  }
  return mul(y, x);
}
import {hosting} from "./hosting.mjs";
async function api(p, auth, delegated) {
  const a = p.action;
  if(a==="proofs"){
    const signer=bs58.encode(nacl.sign.keyPair.fromSeed(hash("receipt/"+secret())).publicKey);
    const prefix="v1/public-proofs/";
    if(p.id){
      check(typeof p.id==="string"&&/^\d{13}[a-f0-9]{48}$/.test(p.id));
      return {signer,records:[(await read(prefix+p.id+".json"))[0]]};
    }
    check(!p.cursor || (typeof p.cursor==="string" && p.cursor.length<2048));
    const page=await list({prefix,limit:16,cursor:p.cursor||undefined});
    const records=await Promise.all(page.blobs.map(async b=>{
      check(b.pathname.startsWith(prefix));
      return (await read(b.pathname))[0];
    }));
    return {signer,records,cursor:page.hasMore?page.cursor:null};
  }
  if (a === "network") {
    const [available, stats] = await Promise.all([offers(), totals()]);
    return { offers: available, stats };
  }
  if (a === "reserve") {
    const { live, reserve, ready } = await readUtility(treasury);
    return { live, reserve, ready };
  }
  if (a === "challenge") {
    check(
      /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p.wallet) &&
        bs58.decode(p.wallet).length === 32,
    );
    const c = {
      type: a,
      wallet: p.wallet,
      nonce: hex(),
      exp: Date.now() + 120000,
    };
    return { challenge: token(c), message: message(c) };
  }
  if (a === "login") {
    const c = parse(p.challenge, "challenge");
    check(
      typeof p.signature === "string" &&
        p.signature.length < 100 &&
        nacl.sign.detached.verify(
          Buffer.from(message(c)),
          bs58.decode(p.signature),
          bs58.decode(c.wallet),
        ),
      "Invalid wallet signature",
    );
    await save("v1/login/" + c.nonce + ".json", 1, null, 1);
    return {
      session: token({
        type: "session",
        wallet: c.wallet,
        exp: Date.now() + 3600000,
      }),
    };
  }
  if(["modelManage","modelPredict","modelResult"].includes(a))return hosting(p,auth,{check,parse,read,save,offers,sign,hex,slot,digest,parseImage,run:(request,w,id)=>api(request,null,{w,id})})
  const w = delegated?.w ?? parse(auth, "session").wallet;
  if (a === "utility") return readUtility(w);
  if (a === "utilityStatus") {
    check(typeof p.sig === "string" && bs58.decode(p.sig).length === 64);
    const status = (
      await rpc("getSignatureStatuses", [p.sig], {
        searchTransactionHistory: true,
      })
    ).value[0];
    return {
      state: status?.err ? "Failed" : status?.confirmationStatus || "Pending",
    };
  }
  if (["stake", "exit", "withdraw", "buyback"].includes(a)) {
    if (a === "stake") check(/^[1-9][0-9]{0,14}$/.test(p.amount));
    if (a === "buyback") check(w === treasury, "Treasury signature required");
    const r = await plan(w, a, p.amount);
    return {
      ...r,
      permit: token({
        type: "utility",
        wallet: w,
        digest: digest(Buffer.from(r.wire, "base64").subarray(65)),
        exp: Date.now() + 85000,
      }),
    };
  }
  if (a === "utilitySubmit") {
    const permit = parse(p.permit, "utility");
    const b = Buffer.from(p.wire, "base64");
    check(
      permit.wallet === w &&
        b[0] === 1 &&
        digest(b.subarray(65)) === permit.digest &&
        nacl.sign.detached.verify(
          b.subarray(65),
          b.subarray(1, 65),
          bs58.decode(w),
        ),
      "Signed transaction differs from the reviewed transaction.",
    );
    const sig = await rpc("sendTransaction", p.wire, {
      encoding: "base64",
      preflightCommitment: "confirmed",
      maxRetries: 4,
    });
    return { sig };
  }
  if (a === "aiList") {
    const [rows, earnings] = await Promise.all([
      list({ prefix: aiRoot(sign(w)), limit: 30 }),
      totals(sign(w)),
    ]);
    return {
      wallet: w,
      ids: rows.blobs.map((b) => b.pathname.split("/").pop().split(".")[0]),
      earnings,
    };
  }
  if (a === "aiOffer") {
    check(
      Number.isSafeInteger(p.amount) &&
        p.amount >= 1000 &&
        p.amount <= 10000000,
      "Set a per-image price between 0.001 and 10 USDC.",
    );
    const [u, current] = await Promise.all([readUtility(w), offers()]);
    check(u.ready, "Fee accounts unavailable");
    check(
      !current.some((x) => x.provider === w),
      "Cancel your existing listing before opening another.",
    );
    const now = Date.now();
    const id = (9999999999999 - now).toString() + hex();
    const j = {
      id,
      kind: "classification",
      op: "mobilenet",
      protocol: 1,
      tier: u.tier,
      provider: w,
      amount: p.amount,
      shares: split(p.amount),
      status: "Open",
      expires: now + 1800000,
    };
    await save(slot(id), j);
    await save(aiIndex(sign(w), id), 1);
    await save(offerPath(j), 1, null, 1);
    return pub(j);
  }
  if (a === "list") {
    const rows = await list({ prefix: root(w), limit: 30 });
    return {
      wallet: w,
      ids: rows.blobs.map((b) => b.pathname.split("/").pop().split(".")[0]),
    };
  }
  if (a === "offer") {
    check(
      Number.isSafeInteger(p.rate) && p.rate >= 1 && p.rate <= 10000000,
      "Choose a rate between 0.000001 and 10 USDC.",
    );
    const id = (9999999999999 - Date.now()).toString() + hex(),
      pin = hex();
    const u = await readUtility(w);
    check(u.ready, "Fee accounts unavailable");
    const j = {
      protocol: 1,
      tier: u.tier,
      id,
      provider: w,
      rate: p.rate,
      inviteHash: sign(pin),
      status: "Open",
      expires: Date.now() + 3600000,
    };
    await save(slot(id), j);
    await save(index(w, id), 1);
    return { ...pub(j), code: id + "." + pin };
  }
  check(typeof p.id === "string" && /^[0-9]{13}[a-f0-9]{48}$/.test(p.id));
  const path = slot(p.id);
  const [j, etag] = await read(path);
  const host = j.provider === w,
    buyer = j.buyer === w;
  const ai = j.kind === "classification";
  const commit = async () => {
    check(etag, "Missing job version. Refresh before retrying.");
    if (ai && j.status === "Paid") await accountPaid(j, sign(j.provider));
    await save(path, j, etag);
    return pub(j);
  };
  if (a === "aiRequest") {
    check(
      ai && !host && j.status === "Open" && j.expires > Date.now(),
      "Choose another provider. This slot is unavailable.",
    );
    check(p.amount === j.amount, "Price changed. Refresh the provider list.");
    j.inputHash = digest(parseImage(p.image, check));
    if(delegated)j.endpoint=delegated.id;
    j.requestedAt = Date.now();
    j.imagePath = "v1/ai/images/" + hex() + ".json";
    await save(j.imagePath, p.image, null, 1);
    Object.assign(j, {
      buyer: w,
      status: "Requested",
      expires: Date.now() + 900000,
    });
    const out = await commit();
    await Promise.all([save(aiIndex(sign(w), j.id), 1), takeDown(j)]);
    return out;
  }
  if (a === "pair") {
    check(
      !ai &&
        !host &&
        j.status === "Open" &&
        Date.now() < j.expires &&
        typeof p.pin === "string" &&
        sign(p.pin) === j.inviteHash,
      "Invalid, expired or used invite. Choose a separate buyer wallet.",
    );
    j.buyer = w;
    j.status = "Paired";
    await save(index(w, j.id), 1);
    return commit();
  }
  check(host || buyer, "Access denied");
  if(a==="publishProof"){
    check(j.status==="Paid"&&j.tx?.pay&&j.receipt&&j.provider!==j.buyer,"Only finalized jobs qualify.");
    const role=buyer?"buyer":"provider";
    if(!j.consent?.[role]){
      j.consent={...j.consent,[role]:true};
      await save(path,j,etag);
    }
    if(!j.consent.buyer||!j.consent.provider)return {waiting:true};
    const publicReceipt=receipt(disclosure(j));
    inspect(publicReceipt,bs58.encode(nacl.sign.keyPair.fromSeed(hash("receipt/"+secret())).publicKey));
    try {await save("v1/public-proofs/"+j.id+".json",publicReceipt)}
    catch(e){if(!(e instanceof Conflict))throw e;}
    return {published:true};
  }
  if (a === "aiComplete") {
    check(
      ai && host && j.status === "Requested" && Date.now() < j.expires,
      "Job unavailable or expired.",
    );
    const [image] = await read(j.imagePath);
    await classifyResult(j, p, image, check, digest);
    j.verifiedAt = Date.now();
    j.status = "Review";
    delete j.imagePath;
    j.receipt = receipt(j);
    return commit();
  }
  if (a === "status") {
    if (ai && host && j.status === "Requested" && Date.now() < j.expires) {
      const [image] = await read(j.imagePath);
      return { ...pub(j), image };
    }
    if (j.pending) {
      const s = (
        await rpc("getSignatureStatuses", [j.pending.sig], {
          searchTransactionHistory: true,
        })
      ).value[0];
      if (s?.err) {
        j.status = "Review";
        delete j.pending;
        return commit();
      }
      if (s?.confirmationStatus === "finalized") {
        j.status = "Paid";
        j.tx = { pay: j.pending.sig };
        delete j.pending;
        return commit();
      }
      if (
        !s &&
        (await rpc("getBlockHeight", { commitment: "finalized" })) >
          j.pending.height + 32
      ) {
        const tx = await rpc("getTransaction", j.pending.sig, {
          commitment: "finalized",
          maxSupportedTransactionVersion: 0,
        });
        if (tx?.meta && tx.meta.err === null) {
          j.status = "Paid";
          j.tx = { pay: j.pending.sig };
        } else {
          j.status = "Review";
          j.previous = j.pending.sig;
        }
        delete j.pending;
        return commit();
      }
    }
    return pub(j);
  }
  if (a === "stageInput") {
    check(host && j.status==="Requested" && j.pipeline && j.expires>Date.now(),"Stage unavailable.");
    return {input:j.pipeBytes};
  }
  if (a === "cancel") {
    check(["Open", "Paired", "Requested"].includes(j.status));
    j.status = "Cancelled";
    delete j.pipeBytes;
    const out = await commit();
    if (ai) await takeDown(j);
    return out;
  }
  if (a === "request") {
    check(
      buyer && j.status === "Paired" && Date.now() < j.expires,
      "Pair expired or unavailable.",
    );
    check(
      [128, 256, 512].includes(p.n) &&
        [1, 10, 50, 100].includes(p.steps) &&
        ["mm", "attention", "mlp"].includes(p.op) &&
        Number.isInteger(p.seed) &&
        p.seed >= 0 &&
        p.seed < 2147483648,
    );
    const flops = 2 * p.n ** 3 * p.steps * (p.op === "mm" ? 1 : 2);
    const amount = Math.ceil((flops * j.rate) / 1e12);
    check(
      Number.isSafeInteger(p.cap) && amount <= p.cap && p.amount === amount,
      "Check your price and USDC limit.",
    );
    if (p.pipeline !== undefined) {
      check(p.pipeline===true && p.n<=256 && p.steps===1 && j.protocol===1);
      pipelineTensor(p.input,p.n,p.inputHash);
      Object.assign(j,{pipeline:true,inputHash:p.inputHash,pipeBytes:p.input});
    }
    if (j.protocol === 1) j.shares = split(amount);
    Object.assign(j, {
      n: p.n,
      op: p.op,
      steps: p.steps,
      seed: p.seed,
      flops,
      amount,
      status: "Requested",
    });
    return commit();
  }
  if (a === "complete") {
    check(
      !ai && host && j.status === "Requested" && Date.now() < j.expires,
      "Job unavailable or expired.",
    );
    check(
      typeof p.output === "string" &&
        p.output.length === Math.ceil((j.n * j.n * 4) / 3) * 4,
    );
    const b = Buffer.from(p.output, "base64"),
      ref = reference(j);
    check(b.length === ref.byteLength);
    let maxError = 0;
    for (let i = 0; i < ref.length; i++) {
      const delta = Math.abs(ref[i] - b.readFloatLE(i * 4));
      check(
        Number.isFinite(delta) && delta <= 0.0001 + 0.001 * Math.abs(ref[i]),
        "Output failed CPU verification.",
      );
      maxError = Math.max(maxError, delta);
    }
    check(Number.isSafeInteger(p.us) && p.us >= 0);
    const sha256 = digest(b);
    delete j.pipeBytes;
    j.result = { sha256, us: p.us, maxError };
    j.verifiedAt = Date.now();
    j.status = "Review";
    j.receipt = receipt(j);
    await save("v1/results/" + j.id + "/" + sha256 + ".json", p.output);
    return commit();
  }
  if (a === "download") {
    check(buyer && j.status === "Paid", "Payment required.");
    if (ai) return { output: j.labels };
    return {
      output: (
        await read("v1/results/" + j.id + "/" + j.result.sha256 + ".json")
      )[0],
    };
  }
  check(buyer && j.status === "Review", "Payment unavailable.");
  // Keep quote preparation read-only. Bind the exact unsigned message to
  // this revision of the authenticated buyer's verified job.
  if (a === "prepare") {
    check(etag, "Missing job version. Refresh before retrying.");
    const quote = p.payToken
      ? await plan(w, "tokenPay", 0, j)
      : await prepare(j, "pay");
    const message = Buffer.from(quote.wire, "base64");
    check(message[0] === 1 && Number.isSafeInteger(quote.height));
    return {
      ...quote,
      paymentPermit: token({
        type: "job-payment",
        id: j.id,
        buyer: w,
        version: etag,
        digest: digest(message.subarray(65)),
        direct: p.payToken ? undefined : paymentShape(message.subarray(65)),
        height: quote.height,
        exp: Date.now() + 120000,
      }),
    };
  }
  if (a === "submit") {
    const b = Buffer.from(p.wire, "base64");
    check(
      b.length > 65 && b.length <= 1232 && b[0] === 1,
      "Invalid payment transaction.",
    );
    const msg = b.subarray(65);
    let height,
      recheck = false;
    if (p.paymentPermit) {
      const permit = parse(p.paymentPermit, "job-payment");
      check(
        permit.id === j.id && permit.buyer === w,
        "This quote belongs to another job or wallet. Reopen the job.",
      );
      check(
        permit.version === etag,
        "Job revision changed after approval. Nothing submitted by this request. Refresh the job. [JOB_VERSION]",
      );
      if (permit.digest !== digest(msg)) {
        const original = permit.direct;
        let signed;
        if (original) {
          try {
            signed = paymentShape(msg);
          } catch {}
        }
        check(
          original && signed,
          "Unsupported wallet message. Request a fresh quote. [MESSAGE_DIGEST]",
        );
        recheck = true;
        const sameBlock = original.blockhash === signed.blockhash;
        const samePayment = original.core === signed.core;
        console.info(
          "payment-diff",
          JSON.stringify({
            job: j.id.slice(-8),
            sameBlock,
            samePayment,
            quoted: [original.limit, original.price],
            returned: [signed.limit, signed.price],
            assertions: signed.assertions,
            programs: signed.programs,
            maxPriorityLamports: signed.fee,
          }),
        );
        check(
          samePayment,
          "Payment instructions or accounts changed. Nothing submitted. [MESSAGE_DIGEST]",
        );
        check(
          sameBlock,
          "Wallet changed the blockhash. Review a fresh quote. [BLOCKHASH]",
        );
        check(
          BigInt(signed.fee) <= 100000n,
          "Choose a lower priority fee and review again. [PRIORITY_FEE]",
        );
      }
      height = permit.height;
    } else {
      // Accept only exact outstanding intents issued before the upgrade.
      check(
        j.intent &&
          msg.equals(Buffer.from(j.intent.wire, "base64").subarray(65)),
        "Refresh the page to load the updated payment flow.",
      );
      height = j.intent.height;
    }
    check(
      nacl.sign.detached.verify(msg, b.subarray(1, 65), bs58.decode(w)),
      "Payment signature does not match the buyer.",
    );
    check(
      Number.isSafeInteger(height) &&
        (await rpc("getBlockHeight", { commitment: "confirmed" })) < height - 2,
      "Quote expired. Review payment again.",
    );
    if (recheck) {
      // Simulate the wallet's exact message without releasing a usable signature
      // to the RPC before the conditional write.
      const unsigned = Buffer.from(b);
      unsigned.fill(0, 1, 65);
      const sim = await rpc(
        "simulateTransaction",
        unsigned.toString("base64"),
        {
          encoding: "base64",
          commitment: "confirmed",
          sigVerify: false,
        },
      );
      check(
        sim?.value?.err === null,
        "Wallet-adjusted payment failed simulation. Nothing submitted. Refresh the quote. [PAYMENT_SIMULATION]",
      );
    }
    const sig = bs58.encode(b.subarray(1, 65));
    j.pending = { sig, height };
    j.status = "Pending";
    delete j.intent;
    // Only the winner of this conditional write may broadcast.
    for (let attempt = 0; ; attempt++) {
      try {
        await commit();
        break;
      } catch (e) {
        if (!(e instanceof Conflict)) throw e;
        const [current, revision] = await read(path);
        if (current.pending?.sig === sig || current.tx?.pay === sig)
          return pub(current);
        check(
          current.status === "Review" && revision === etag && attempt < 2,
          "Payment state changed. Check the job status before retrying.",
        );
        await new Promise((resolve) =>
          setTimeout(resolve, 100 * (attempt + 1)),
        );
      }
    }
    await rpc("sendTransaction", p.wire, {
      encoding: "base64",
      preflightCommitment: "confirmed",
      maxRetries: 5,
    }).catch(() => {});
    return pub(j);
  }
  throw new Invalid("Unknown action");
}
import {tensorStream,modelStream} from "./streaming.mjs";
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  try {
    check(
      req.method === "POST" &&
        req.headers["content-type"] === "application/json",
    );
    const model=req.query?.model
    if(model===undefined && req.body.action==="denseStream")
      return await tensorStream(req.body,res,check);
    if(model!==undefined){
      if(req.body.action==="stream"){
        check(req.headers.authorization?.startsWith("Bearer "),"Inference key required.");
        return await modelStream(req.body,res,check,data=>api({...data,endpoint:model},req.headers.authorization.slice(7)));
      }
      check(["predict","result"].includes(req.body.action),"Use predict or result.")
      return res.json(await api({...req.body,endpoint:model,action:req.body.action==="predict"?"modelPredict":"modelResult"},req.headers.authorization?.slice(7)))
    }
    res.json(await api(req.body, req.headers.authorization?.slice(7)));
  } catch (e) {
    if(res.destroyed)return;
    if(res.headersSent)return res.end(JSON.stringify({type:"error",error:"Stream interrupted. Retry the same request."})+"\n");
    if (!(e instanceof Invalid))
      console.error(
        e.name,
        String(e.message)
          .replace(/https?:\/\/\S+/g, "[url]")
          .slice(0, 110),
      );
    res.status(400).json({
      error:
        e instanceof Invalid ||
        /^(Simulation failed|No USDC|Staking program|No active stake|Seven-day|Check token|Route too|No Jupiter|Unexpected Jupiter|Could not cover|Unsupported Jupiter|Route unavailable|Solana RPC HTTP)/.test(
          e.message,
        )
          ? e.message
          : "Request failed. Refresh the job before retrying.",
    });
  }
}
