import fs from "node:fs";
import { build } from "esbuild";
const dir = "hosted/deflop-market/";
await build({
  entryPoints: ["hosted/exchange.mjs"],
  bundle: true,
  ignoreAnnotations: true,
  loader: { ".bin": "binary" },
  platform: "node",
  target: "node22",
  format: "cjs",
  outfile: dir + "api/exchange.js",
  footer: { js: "module.exports=module.exports.default;" },
  minify: true,
});
fs.copyFileSync("hosted/gpu.py", dir + "api/gpu.py");
fs.writeFileSync(dir + "requirements.txt", "modal==1.7.0\n");
const config = JSON.parse(fs.readFileSync(dir + "vercel.json"));
config.functions = {
  "api/gpu.py": { maxDuration: 300 },
  "api/exchange.js": { maxDuration: 60 },
};
fs.writeFileSync(dir + "vercel.json", JSON.stringify(config));
