import jpeg from "jpeg-js";
import { classifyPixels } from "./mobilenet.mjs";
import weights from "./mobilenet.bin";

// Compare every prediction by class. Very close scores may change order on WebGL.
export async function verifyImage(dataURL, predictions) {
  if (
    !Array.isArray(predictions) ||
    predictions.length !== 5 ||
    new Set(predictions.map((p) => p.label)).size !== 5
  )
    return false;
  let pixels;
  try {
    pixels = jpeg.decode(Buffer.from(dataURL.split(",")[1], "base64"), {
      maxResolutionInMP: 0.06,
      maxMemoryUsageInMB: 12,
      formatAsRGBA: false,
      useTArray: true,
      tolerantDecoding: false,
    });
  } catch {
    return false;
  }
  if (
    pixels.width !== 224 ||
    pixels.height !== 224 ||
    pixels.data.length !== 224 * 224 * 3
  )
    return false;
  const reference = await classifyPixels(pixels.data, weights);
  return predictions.every(({ label, score }) => {
    const match = reference.find((p) => p.label === label);
    return (
      match &&
      Number.isFinite(score) &&
      Math.abs(score - match.score) <= 0.0001 + 0.01 * match.score
    );
  });
}
