import { advance } from "./spec-engine.mjs";
import models from "./spec-model.json" with { type: "json" };
self.onmessage = ({ data: { id, input, start, end, score } }) =>
  self.postMessage(advance(models[id], input, start, end, score));
