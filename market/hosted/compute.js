import * as tf from "@tensorflow/tfjs-core";
import "@tensorflow/tfjs-backend-webgl";
import { setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
setWasmPaths("/");
async function evaluate(backend, q, x, w, steps) {
  if (!(await tf.setBackend(backend)))
    throw Error("Device unavailable. Select CPU.");
  await tf.ready();
  const shape = [q.n, q.n];
  const a = tf.tensor2d(x, shape),
    b = tf.tensor2d(w, shape);
  async function run() {
    const out = tf.tidy(() => {
      const y = tf.matMul(a, b);
      if (q.op === "attention") return tf.matMul(tf.softmax(y), a);
      if (q.op === "mlp") return tf.matMul(tf.relu(y), b);
      return y;
    });
    try {
      return await out.data();
    } finally {
      out.dispose();
    }
  }
  try {
    await run();
    let result,
      start = performance.now();
    for (let i = 0; i < steps; i++) result = await run();
    return { result, us: Math.round(1000 * (performance.now() - start)) };
  } finally {
    a.dispose();
    b.dispose();
  }
}
function inputs(q, bytes) {
  let state = q.seed + 1;
  const make = () =>
    Float32Array.from({ length: q.n * q.n }, () => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return (state / 2147483648 - 1) * Math.sqrt(3 / q.n);
    });
  const x = bytes ? new Float32Array(bytes) : make(),
    w = make();
  return { x, w };
}
export async function compute(q, bytes) {
  const { x, w } = inputs(q, bytes);
  const { result, us } = await evaluate(
    q.alias === "cpu" ? "wasm" : "webgl",
    q,
    x,
    w,
    q.steps,
  );
  const maxError = await verifyResult(q, result, bytes);
  return { result, us, maxError };
}
export async function verifyResult(q, result, bytes) {
  if (result.length !== q.n * q.n) throw Error("Unexpected tensor size");
  const { x, w } = inputs(q, bytes);
  const ref = await evaluate("wasm", q, x, w, 1);
  let maxError = 0;
  for (let i = 0; i < result.length; i++) {
    const delta = Math.abs(result[i] - ref.result[i]);
    if (!(delta <= 0.0001 + Math.abs(ref.result[i]) * 0.001))
      throw Error("CPU comparison failed. Try the CPU device.");
    maxError = Math.max(delta, maxError);
  }
  return maxError;
}
