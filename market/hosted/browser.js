import { get, set, update, values, createStore } from "idb-keyval";
import nacl from "tweetnacl";
import bs58 from "bs58";
const jobs = createStore("deflop-jobs", "jobs");
const sha = async (x) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", x)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
const devices = [{ alias: "cpu", label: "Browser CPU", kind: "WebAssembly" }];
const gl = document
  .createElement("canvas")
  .getContext("webgl2", { failIfMajorPerformanceCaveat: true });
if (gl?.getExtension("EXT_color_buffer_float"))
  devices.unshift({ alias: "webgl", label: "Browser GPU", kind: "WebGL 2" });
gl?.getExtension("WEBGL_lose_context")?.loseContext();
const key = update("receiptKey", (old) => old || nacl.sign.keyPair()).then(() =>
  get("receiptKey"),
);
let input = null;
export async function upload(file) {
  const bytes = await file.arrayBuffer();
  for (const v of new Float32Array(bytes))
    if (!(Math.abs(v) <= 100))
      throw Error("Matrix values must be finite and within ±100.");
  input = {
    bytes,
    inputHash: await sha(bytes),
    n: Math.sqrt(bytes.byteLength / 4),
  };
  return { n: input.n, inputHash: input.inputHash };
}
export async function download(id, digest) {
  const blob = digest
    ? await (await fetch("/" + id + ".f32")).blob()
    : await get("output:" + id);
  if (digest && (await sha(await blob.arrayBuffer())) !== digest)
    throw Error("Benchmark output hash mismatch");
  if (!blob) throw Error("Output missing in this browser");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = id + ".f32";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 8000);
}
export async function browserApi(path, p) {
  if (path === "network") {
    const r = await fetch("/api/network");
    if (!r.ok) throw Error();
    return r.json();
  }
  if (path === "refresh" || path === "cloud") return {};
  const kp = await key,
    signer = bs58.encode(kp.publicKey);
  if (path === "list")
    return {
      devices,
      signer,
      jobs: (await values(jobs)).sort((a, b) => b.created - a.created),
    };
  if (!["quote", "run"].includes(path))
    throw Error("This action requires the local workspace.");
  const d = devices.find((x) => x.alias === p.alias);
  if (!d || !Number.isInteger(p.seed) || p.seed < 0 || p.seed > 2147483647)
    throw Error("Select a valid device and seed.");
  if (p.inputHash && (p.inputHash !== input?.inputHash || input.n !== p.n))
    throw Error("Input size mismatch.");
  const q = {
    ...p,
    label: d.label,
    flops: 2 * p.n ** 3 * p.steps * (p.op === "mm" ? 1 : 2),
    amount: 0,
    provider: null,
  };
  if (path === "quote") return q;
  delete q.wallet;
  delete q.buyer;
  const { compute } = await import("./compute.js");
  const { result, us, maxError } = await compute(
    q,
    p.inputHash ? input.bytes : null,
  );
  const id = await record(q, result, us, maxError);
  return get(id, jobs);
}
export async function record(q, result, us, maxError) {
  const kp = await key,
    signer = bs58.encode(kp.publicKey);
  const id = await sha(crypto.getRandomValues(new Uint8Array(32)));
  const j = {
    ...q,
    id,
    created: Date.now(),
    status: "Complete",
    tx: {},
    result: { us, maxError, sha256: await sha(result), matmulFlops: q.flops },
  };
  const payload = JSON.stringify(j);
  j.receipt = {
    payload,
    signer,
    signature: bs58.encode(
      nacl.sign.detached(new TextEncoder().encode(payload), kp.secretKey),
    ),
  };
  await set("output:" + id, new Blob([result]));
  await set(id, j, jobs);
  return id;
}
