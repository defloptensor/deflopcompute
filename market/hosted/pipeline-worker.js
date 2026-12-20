import { compute, verifyResult } from "./compute.js";
self.onmessage = async ({ data: { q, input, output } }) => {
  try {
    const result = output
      ? { maxError: await verifyResult(q, output, input.buffer) }
      : await compute(q, input.buffer);
    self.postMessage(result);
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
