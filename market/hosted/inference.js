import "@tensorflow/tfjs-backend-webgl";
import { classifyPixels } from "./mobilenet.mjs";
import jpeg from "jpeg-js/lib/decoder";

// TensorFlow's active backend is global. A short-lived worker keeps inference
// separate from the browser tensor benchmark and clears GPU state on completion.
function perform(dataURL) {
  return new Promise((resolve, reject) => {
    const worker = new Worker("/inference.js", { type: "module" });
    const timer = setTimeout(
      () => finish(null, "Image classification timed out."),
      90000,
    );
    function finish(value, error) {
      clearTimeout(timer);
      worker.terminate();
      if (error) reject(Error(error));
      else resolve(value);
    }
    worker.onerror = () =>
      finish(
        null,
        "Cannot start WebGL inference. Try desktop Chrome with GPU acceleration enabled.",
      );
    worker.onmessage = (e) => finish(e.data.value, e.data.error);
    worker.postMessage(dataURL);
  });
}

export async function classify(dataURL) {
  if (
    typeof dataURL !== "string" ||
    !dataURL.startsWith("data:image/jpeg;base64,") ||
    dataURL.length > 500000
  )
    throw Error("Expected a 224 × 224 JPEG");
  return perform(dataURL);
}
export async function validateProviderGPU() {
  await perform(null);
  return true;
}

if (
  typeof WorkerGlobalScope !== "undefined" &&
  self instanceof WorkerGlobalScope
) {
  self.onmessage = async ({ data }) => {
    try {
      const gl = new OffscreenCanvas(1, 1).getContext("webgl2");
      if (!gl) throw Error("WebGL 2 is required for image classification.");
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      if (
        info &&
        /swiftshader|llvmpipe|software rasterizer/i.test(
          gl.getParameter(info.UNMASKED_RENDERER_WEBGL),
        )
      )
        throw Error(
          "WebGL is using software rendering. Enable GPU acceleration.",
        );
      let rgb = new Uint8Array(224 * 224 * 3);
      if (data !== null) {
        const raw = Uint8Array.from(atob(data.slice(23)), (c) =>
          c.charCodeAt(0),
        );
        const img = jpeg(raw, {
          useTArray: true,
          formatAsRGBA: false,
          maxResolutionInMP: 0.06,
          maxMemoryUsageInMB: 16,
          tolerantDecoding: false,
        });
        if (img.width !== 224 || img.height !== 224)
          throw Error("Expected a 224 × 224 JPEG");
        rgb = img.data;
      }
      const r = await fetch("/mobilenet.bin", {
        integrity: "sha256-Kt+Pgnh47XkRMXuX1p5Tsi7YpqX92Rrq2rE3cFGwTGU=",
      });
      if (!r.ok) throw Error("Failed to download MobileNet");
      const weights = new Uint8Array(await r.arrayBuffer());
      const value = await classifyPixels(rgb, weights, "webgl");
      self.postMessage({ value });
    } catch (e) {
      self.postMessage({ error: e.message });
    }
  };
}
