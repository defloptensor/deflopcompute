import fs from "node:fs";
import { build } from "esbuild";
const root = "hosted/deflop-market/",
  outdir = root + "public/";
fs.mkdirSync(outdir, { recursive: true });
fs.mkdirSync(root + "api", { recursive: true });
const copy = (from, to) => fs.copyFileSync(from, outdir + to);
for (const file of [
  "style.css",
  "deflop.svg",
  "jetbrains-mono.woff2",
  "space-grotesk.woff2",
])
  copy("public/" + file, file);
for (const file of ["jetbrains-mono-LICENSE.txt", "space-grotesk-LICENSE.txt"])
  copy(file, file);
for (const [name, img] of Object.entries({
  compute: "overview",
  validation: "opset",
  steps: "steps",
  protections: "protections",
  models: "benchmark",
  gpus: "benchmark-gpus",
  llm: "benchmark-llm",
  projection: "benchmark-projection",
}))
  copy("../docs/images/" + img + "-dark.png", "deflop-" + name + ".png");
copy("hosted/stream-client.mjs","stream-client.js");
const wasm = "node_modules/@tensorflow/tfjs-backend-wasm/dist/";
for (const f of fs.readdirSync(wasm).filter((f) => f.endsWith(".wasm")))
  copy(wasm + f, f);
fs.copyFileSync("hosted/network.cjs", root + "api/network.js");
fs.writeFileSync(root + ".vercelignore", ".env*\n.git*\n");
fs.writeFileSync(
  root + "vercel.json",
  JSON.stringify({
    outputDirectory: "public",
    headers: [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ],
  }),
);
let html = fs.readFileSync("public/index.html", "utf8"),
  js = fs.readFileSync("client.js", "utf8");
function splice(s, a, b, t) {
  let i = s.indexOf(a),
    j = s.indexOf(b, i + 1);
  if (i < 0 || j < 0) throw Error(a + b);
  return s.slice(0, i) + t + s.slice(j);
}
html = html
  .replace(
    "<b>Infrastructure</b",
    '<a href="#providers" data-jump="utility">deFLOP staking</a><b>Infrastructure</b',
  )
  .replace(
    "Run a job →</a>",
    'Run a job →</a><a href="#providers" data-jump="utility">Stake deFLOP</a>',
  )
  .replace(
    '<a href="#providers">Provider settings',
    '<a href="#network">Compute Network</a><a href="#hosting">Model Hosting</a><a href="#speculative">Speculative Execution</a><a href="#pipeline">Tensor Pipeline</a><a href="#recovery">GPU Fault Recovery</a><a href="#streaming">Tensor Streaming</a><a href="#swarm">Compute Swarm</a><a href="#autopilot">Autopilot</a><a href="#providers">Provider settings',
  )
  .replace(
    'href="#providers" data-jump="listing" class="green"',
    'href="#network" class="green"',
  )
  .replace("List your GPU →", "Open Compute Network →")
  .replace(
    "A permissionless GPU marketplace where you pay for tensor operations instead of machine hours. Share idle GPU power, verify results and settle in USDC on Solana.",
    "Classify images or run tensor jobs on a shared GPU. Offer your browser GPU and earn USDC on Solana when a buyer pays.",
  )
  .replace("Local compute market", "Compute marketplace")
  .replace("Provider settings", "Remote jobs")
  .replace("List your GPU →", "Share your GPU →")
  .replace('data-jump="device"', 'data-jump="listing"')
  .replace("Provider settings →", "Remote jobs →")
  .replace("files are saved locally.", "files stay in this tab.");
html = splice(
  html,
  '<a id="cloudStart"',
  "</a",
  '<a href="#providers" data-jump="cloudSetup">Run on Modal →',
);
html = splice(
  html,
  "<h1>Provider settings",
  "<h2>Host protections",
  fs.readFileSync("hosted/remote.html", "utf8").replace("<!--pilot-->",fs.readFileSync("hosted/hosting.html","utf8")+fs.readFileSync("hosted/spec.html","utf8")+fs.readFileSync("hosted/pipeline.html","utf8")+fs.readFileSync("hosted/streaming.html","utf8")+fs.readFileSync("hosted/swarm.html","utf8")+fs.readFileSync("hosted/autopilot.html","utf8")) + "<article>",
);
html = splice(
  html,
  "Remote jobs send both",
  "<h3>Mainnet settlement",
  "The Compute Network matches a photo with one browser provider. A 224 × 224 JPEG goes to the service and provider. Use only non-sensitive images. The service checks MobileNet predictions against a CPU run. Model predictions can be wrong. The check does not prove which device ran the job.</p><p>Market jobs run in your browser. Private tensor jobs use seeded inputs and require a separate wallet for the buyer and provider. Invitations and execution expire after one hour. The provider must accept each job. Use Refresh jobs to see updates.</p>",
);
html = splice(
  html,
  "Direct payment transfers",
  '<pre id="key">',
  'The provider runs the job first. The service checks the output against a CPU calculation. A finalized Solana USDC transfer unlocks the verified tensor for the buyer. The buyer covers SOL fees and any account rent. A buyer can decline payment. Modal bills the account that starts the sandbox.</p><p id="escrow"></p><h3>Receipt trust</h3><p>Remote receipts are signed by the service. Free jobs and personal Modal jobs use a browser signing key. The checks verify numerical results, not the hardware or iteration count.</p>',
);
html = html.replace("On a paired host,", "On a paired browser host,");
html = html
  .replace("</head>", "</head>")
  .replace(
    "<header>",
    "<style>#remoteInfo:not(:empty){position:sticky;top:62px;background:#271a11;padding:12px;z-index:2}#providers[aria-busy=true] button{pointer-events:none;opacity:.55}#providers .pad{overflow-wrap:anywhere}#loginCloud,#orderInfo a{display:block}#orderInfo p{margin:6px 0}#orderInfo button{margin:6px 0}#providers input,#orders{max-width:100%}</style><header>",
  );
for (const [, id] of html.matchAll(/data-jump="([^"]+)"/g))
  if (!html.includes('id="' + id + '"')) throw Error("Missing " + id);
html = html.replace(
  '<script src="/app.js"',
  '<script type="module" src="/app.js"',
);
js = js
  .replace(
    'const id = ["jobs"',
    'const id = ["#network","#autopilot","#swarm","#hosting","#pipeline","#speculative","#recovery","#streaming"].includes(location.hash) ? "providers" : ["jobs"',
  )
  .replace(
    "  scrollTo(0, 0);",
    'if(["#network","#autopilot","#swarm","#hosting","#pipeline","#speculative","#recovery","#streaming"].includes(location.hash)) $(location.hash.slice(1)).scrollIntoView(); else scrollTo(0,0);',
  );
js = splice(
  js,
  "async function api(",
  "function alertBox",
  'import {browserApi as api,upload,download} from "./hosted/browser.js";\n',
);
js = splice(js, '$("publish").onclick', "function route()", "");
js = splice(js, "const linked = data.devices", '$("total").textContent', "");
js = splice(js, '$("earnings").textContent', "renderJobs();", "");
js = splice(
  js,
  'const r = await fetch("/upload"',
  "inputHash = f.inputHash",
  "const f=await upload(file);",
);
js = splice(js, '$("pair").onclick', "const categories", "");
js = js
  .replace('["alias", "device"]', '["alias"]')
  .replace('["metal", "cpu", "cuda"]', '["webgl","cpu"]')
  .replace(
    'if (j.receipt)\n    $("receipt")',
    'if($("detail").querySelector("a"))$("detail").querySelector("a").onclick=safe(async e=>{e.preventDefault();await download(j.id)}); if (j.receipt)\n    $("receipt")',
  );
js = js
  .replace("Saved locally", "Loaded in this tab")
  .replace("CPU max error", "WASM reference error");
js = js
  .replace('href="/result/', 'href="#result/')
  .replace(
    "Escrow program unavailable on mainnet. Direct settlement only.",
    "Browser jobs are free.",
  );
js = js
  .replace("function reset() {", "function reset() { clearRemote();")
  .replace(
    "Browser jobs are free.",
    "Direct payment only. No escrow or automatic refunds.",
  );
js=js.replace('a.hash === "#" + id','a.hash === (["#network","#autopilot","#swarm","#hosting","#pipeline","#speculative","#recovery","#streaming"].includes(location.hash) ? location.hash : "#" + id)');
js +=
  '\nimport {setupRemote} from "./hosted/remote.js"; const clearRemote=setupRemote({wallet:()=>wallet,account:()=>account,connect:()=>$("wallet").click(),refresh:async id=>{selected=id;await load()}});';
const examples = ["mm", "mlp", "attention"].map((op) => {
  const receipt = JSON.parse(
    fs.readFileSync("hosted/examples/" + op + ".json"),
  );
  const j = JSON.parse(receipt.payload);
  if (j.inputHash || j.provider || j.op !== op)
    throw Error("Unexpected benchmark");
  copy("hosted/examples/" + op + ".f32", j.id + ".f32");
  return { ...j, receipt, example: true };
});
html = html
  .replace(
    '<div class="panel" id="history"></div>',
    `<div><h3>This browser</h3><div class="panel" id="history"></div>
<a class="runLink" href="#market" data-jump="form">Run a new job →</a>
<h3>Local run archive (15)</h3><div class="panel" id="archive"></div><h3>Public benchmarks</h3><div class="panel" id="examples"></div></div>`,
  )
  .replace(
    '<div class="layout">',
    `<div class="panel pad" id="walletHistory">
<strong>Wallet jobs</strong><small id="walletNote">Sign in to see private requests and payments.</small>
<button id="jobsLogin">Sign in with Solana</button>
<select hidden id="walletSelect" aria-label="Remote history"></select>
<div id="walletSummary"></div>
</div><div class="layout">`,
  )
  .replace(
    "<style>",
    `<style>#walletHistory{margin:18px 0}#walletHistory small{display:block}#walletHistory button{width:auto;margin:10px 0 0}#walletSummary{overflow-wrap:anywhere}#walletSummary a,.runLink{color:#ff874d;display:block;margin-top:10px}#jobs .row{flex-wrap:wrap}#jobs #history:empty{display:none}#jobs #detail{margin-top:18px}`,
  );
js =
  "const archive=" +
  fs.readFileSync("hosted/archive.json", "utf8") +
  ";const examples=" +
  JSON.stringify(examples) +
  ";" +
  js;
js = js
  .replace(
    "selected ??= data.jobs[0]?.id;",
    'selected ??= data.jobs[0]?.id ?? archive[0].id; rows("archive",archive); rows("examples",examples);',
  )
  .replace(
    "const j = data.jobs.find((x) => x.id === selected);",
    "const j = [...data.jobs,...archive,...examples].find((x) => x.id === selected);",
  )
  .replace(
    "c.signer === data.signer",
    "c.signer === (j.example ? examples[0].receipt.signer : data.signer)",
  )
  .replace(
    '"<h3>Job " + short(j.id)',
    '(j.example?"<h3>Benchmark ":"<h3>Job ") + short(j.id)',
  )
  .replace(
    "await download(j.id)",
    "await download(j.id,j.example?j.result.sha256:null)",
  )
  .replace(
    "Run a job to see its receipt here.",
    "No jobs saved in this browser yet.",
  )
  .replace(
    'if (!j) {\n    $("detail").textContent',
    `if (j?.archive) {
    $("detail").innerHTML="<h3>Local run #"+j.id.slice(-2)+"</h3><div class=pad>"+
    line("Status",j.status)+line("Operation",j.op)+line("Device",j.label)+line("Size",j.n+"² × "+j.steps)+
    line("Elapsed",(j.elapsed/1000).toFixed(3)+" ms")+line("Matrix GFLOP",(j.flops/1e9).toFixed(4))+
    "<p>Archived run. Receipts and tensors remain on the original device.</p></div>";
    return;
  }
  if (!j) {
    $("detail").textContent`,
  )
  .replace(
    '$("count").textContent = data.jobs.length;',
    '$("count").textContent = data.jobs.length + archive.length;',
  )
  .replace(
    "new Date(j.created).toLocaleString()",
    "j.archive ? new Date(j.created).toISOString().slice(0,10) : new Date(j.created).toLocaleString()".replace(
      /^(.+)$/,
      "($1)",
    ),
  );
html=html.replace('<a href="#jobs">Job explorer','<a href="/proofs.html">Proof of Compute</a><a href="#jobs">Job explorer').replace('<h1>Job explorer</h1>','<h1>Job explorer</h1><p><a href="/proofs.html">Open public Proof of Compute Explorer</a></p>');
fs.writeFileSync(outdir + "index.html", html);
fs.cpSync("hosted/proofs",outdir+"proofs",{recursive:true});
copy("hosted/proofs.html","proofs.html");
await build({entryPoints:["hosted/explorer.js"],bundle:true,format:"esm",outfile:outdir+"explorer.js",minify:true});
await build({
  stdin: { contents: js, resolveDir: process.cwd() },
  bundle: true,
  format: "esm",
  splitting: true,
  outdir,
  entryNames: "app",
  chunkNames: "[name]",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
});

copy("hosted/mobilenet.bin", "mobilenet.bin");
copy("hosted/model-notices.txt", "model-notices.txt");
await build({
  entryPoints: ["hosted/inference.js"],
  bundle: true,
  format: "esm",
  outfile: outdir + "inference.js",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
});

await build({entryPoints:["hosted/pipeline-worker.js"],bundle:true,format:"esm",outfile:outdir+"pipeline-worker.js",minify:true,define:{"process.env.NODE_ENV":'"production"'}});

await build({entryPoints:["hosted/spec-worker.mjs"],bundle:true,format:"esm",outfile:outdir+"spec-worker.js",minify:true});
