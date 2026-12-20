import network from "./network.cjs";
import { build } from "esbuild";
import fs from "node:fs";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { resolve, extname } from "node:path";
process.umask(0o077);
const port = Number(process.env.DEFLOP_LOCAL_PORT || 8936), host = "127.0.0.1:"+port,
  site = "http://" + host;
fs.mkdirSync("private", { recursive: true, mode: 0o700 });
const file = "private/model-hosting.secret";
if (!fs.existsSync(file))
  fs.writeFileSync(file, randomBytes(48).toString("hex"), { flag: "wx" });
process.env.DEFLOP_SECRET = fs.readFileSync(file, "utf8");
await build({
  entryPoints: ["hosted/exchange.mjs"],
  bundle: true,
  target: "node22",
  ignoreAnnotations: true,
  platform: "node",
  format: "cjs",
  loader: { ".bin": "binary" },
  alias: { "@vercel/blob": resolve("hosted/local-store.mjs") },
  outfile: "private/model-hosting.cjs",
  plugins: [
    {
      name: "localLogin",
      setup(b) {
        b.onLoad({ filter: /exchange\.mjs$/ }, ({ path }) => ({
          contents: fs
            .readFileSync(path, "utf8")
            .replace("https://deflop-market.vercel.app", site),
        }));
      },
    },
  ],
});
const handler = (await import("../private/model-hosting.cjs")).default.default;
createServer(async (req, res) => {
  try {
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== site)
    )
      return res.writeHead(403).end();
    const u = new URL(req.url, site);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Frame-Options", "DENY");
    if (req.method === "GET" && u.pathname === "/api/network"){
      res.status=(code)=>{res.statusCode=code;return res}
      res.json=(data)=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify(data))}
      return await network(req,res)
    }
    if (req.method === "POST" && u.pathname === "/api/exchange") {
      let b = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        b += chunk;
        if (b.length > 1500000) return res.writeHead(413).end();
      }
      req.body = JSON.parse(b);
      req.query = Object.fromEntries(u.searchParams);
      res.status = (n) => {
        res.statusCode = n;
        return res;
      };
      res.json = (o) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(o));
      };
      return await handler(req, res);
    }
    if (req.method !== "GET" || !/^\/[\w.-]*$/.test(u.pathname))
      return res.writeHead(404).end();
    const name = u.pathname === "/" ? "/index.html" : u.pathname,
      path = "hosted/deflop-market/public" + name;
    if (!fs.existsSync(path) || !fs.statSync(path).isFile())
      return res.writeHead(404).end();
    res.setHeader(
      "Content-Type",
      {
        ".js": "text/javascript",
        ".css": "text/css",
        ".html": "text/html; charset=utf-8",
        ".svg": "image/svg+xml",
        ".woff2": "font/woff2",
        ".png": "image/png",
        ".wasm": "application/wasm",
      }[extname(name)] || "application/octet-stream",
    );
    res.end(fs.readFileSync(path));
  } catch {
    res.writeHead(400).end();
  }
}).listen(port, "127.0.0.1");
