import { split } from "./constants.mjs";
import { get, set, del } from "idb-keyval";
const key = (buyer) => "deflop:pipeline:v1:" + (buyer || "browser");
export const readCheckpoint = (buyer) => get(key(buyer));
export const removeCheckpoint = (buyer) => del(key(buyer));
export async function checkpoint(run, hash) {
  const copy = structuredClone(run);
  const metadata = { ...copy, input: undefined, done: [...copy.done.keys()] };
  const seal = await hash(new TextEncoder().encode(JSON.stringify(metadata)));
  return { copy, seal };
}
export async function storeCheckpoint(run, hash) {
  const value = await checkpoint(run, hash);
  await set(key(run.buyer), value);
}
export function stageInput(r, t) {
  const [a, b] = t.parents.map((i) => r.done.get(i));
  return b ? a.map((x, i) => (x + b[i]) / 2) : a || r.input;
}
export async function restoreCheckpoint(saved, buyer, hash, verify) {
  if (!saved) throw Error("No checkpoint for this profile.");
  const { copy: r, seal } = saved;
  const fail = () => {
    throw Error("Checkpoint validation failed. No work submitted.");
  };
  if (
    r.version !== 1 ||
    r.buyer !== buyer ||
    ![128, 256].includes(r.n) ||
    !Array.isArray(r.stages) ||
    !r.stages.length ||
    r.stages.length > 8 ||
    !(r.done instanceof Map) ||
    (await checkpoint(r, hash)).seal !== seal
  )
    fail();
  async function tensor(x, expected) {
    if (
      !(x instanceof Float32Array) ||
      x.length !== r.n * r.n ||
      !x.every(Number.isFinite) ||
      (await hash(x)) !== expected
    )
      fail();
  }
  await tensor(r.input, r.inputHash);
  const seen = new Set(),
    jobs = new Set();
  for (const t of r.stages) {
    if (
      !Number.isInteger(t.id) ||
      t.id < 1 ||
      t.id > 8 ||
      seen.has(t.id) ||
      !["mm", "mlp", "attention"].includes(t.op) ||
      t.parents.length > 2 ||
      t.parents.some((id) => !seen.has(id)) ||
      t.seed !== (r.seed + t.id) % 2147483648
    )
      fail();
    seen.add(t.id);
    if (t.provider) {
      if (
        !buyer ||
        jobs.has(t.device) ||
        !/^\d{13}[a-f0-9]{48}$/.test(t.device) ||
        !Number.isSafeInteger(t.rate) ||
        t.rate < 1 ||
        t.rate > 1e7 ||
        t.amount !==
          Math.ceil((2 * r.n ** 3 * (t.op === "mm" ? 1 : 2) * t.rate) / 1e12)
      )
        fail();
      const shares = split(t.amount);
      if (
        t.net !== shares.net ||
        t.fee !== shares.fee ||
        t.reserve !== shares.reserve
      )
        fail();
      jobs.add(t.device);
    } else if (
      !["cpu", "webgl"].includes(t.device) ||
      t.amount !== 0 ||
      t.tx ||
      t.net ||
      t.fee ||
      t.reserve
    )
      fail();
    if (!r.done.has(t.id)) {
      if (t.status === "Verified") fail();
      continue;
    }
    if (t.status !== "Verified" || !t.parents.every((id) => r.done.has(id)))
      fail();
    const input = stageInput(r, t),
      out = r.done.get(t.id);
    await tensor(input, t.inputHash);
    await tensor(out, t.outputHash);
    await verify(t, input, out, r.n);
  }
  if ([...r.done.keys()].some((id) => !seen.has(id))) fail();
  return r;
}
