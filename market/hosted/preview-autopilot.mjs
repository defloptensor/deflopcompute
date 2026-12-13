import http from "node:http";
import fs from "node:fs/promises";
const base = "http://127.0.0.1:8924";
http
  .createServer(async (req, res) => {
    try {
      if (req.headers.host !== "127.0.0.1:8924") throw Error();
      const path = req.url.split("?")[0];
      if (/^\/api\/(exchange|network|gpu)$/.test(path)) {
        if (req.method === "POST" && req.headers.origin !== base) throw Error();
        const r = await fetch("https://deflop.live" + req.url, {
          method: req.method,
          headers: {
            "content-type": "application/json",
            authorization: req.headers.authorization || "",
            origin: "https://deflop.live",
          },
          ...(req.method === "POST" ? { body: req, duplex: "half" } : {}),
        });
        res.writeHead(r.status, { "Content-Type": "application/json" });
        return res.end(Buffer.from(await r.arrayBuffer()));
      }
      if (!/^\/[a-zA-Z0-9_.-]*$/.test(path)) throw Error();
      const file = path === "/" ? "index.html" : path.slice(1);
      const data = await fs.readFile(
        new URL("./deflop-market/public/" + file, import.meta.url),
      );
      res.writeHead(200, {
        "Content-Type":
          {
            html: "text/html; charset=utf-8",
            js: "application/javascript",
            css: "text/css",
            svg: "image/svg+xml",
            wasm: "application/wasm",
            woff2: "font/woff2",
            png: "image/png",
          }[file.split(".").pop()] || "application/octet-stream",
        "X-Frame-Options": "DENY",
      });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end("{}");
    }
  })
  .listen(8924, "127.0.0.1");
