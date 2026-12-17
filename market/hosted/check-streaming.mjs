import assert from "node:assert/strict";
import { verifiedRows, hostedBatch } from "./stream-client.mjs";
import { tensorStream } from "./streaming.mjs";
import { once } from "node:events";
import { createServer } from "node:http";
const data = {
  inputs: [
    [1, 2],
    [3, 4],
  ],
  weights: [
    [2, 1],
    [1, -2],
  ],
  bias: [0, 1],
};
const server = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const p = JSON.parse(raw);
  if (req.url === "/paid") {
    const index = +p.requestId.split("_").at(-1);
    return res.end(
      JSON.stringify(
        index === 2
          ? { type: "status", resume: true, state: "Review" }
          : {
              type: "output",
              job: String(index),
              state: "Paid",
              transaction: "test" + index,
              microUSDC: 1000,
              settledMicroUSDC: 1000,
            },
      ) + "\n",
    );
  }
  if (req.url === "/bad" || req.url === "/short") {
    res.write('{"type":"start","shape":[2,2]}\n');
    if (req.url === "/bad")
      res.write('{"type":"row","index":0,"values":[4,9]}\n');
    return res.end();
  }
  try {
    await tensorStream(p, res, (ok, msg) => {
      if (!ok) throw Error(msg);
    });
  } catch (e) {
    res.writeHead(400);
    res.end(JSON.stringify({ error: e.message }));
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const url = "http://127.0.0.1:" + server.address().port;
try {
  assert.deepEqual(await Array.fromAsync(verifiedRows(url, data)), [
    { index: 0, type: "row", values: [4, 0] },
    { index: 1, type: "row", values: [10, 0] },
  ]);
  await assert.rejects(
    Array.fromAsync(verifiedRows(url + "/bad", data)),
    /Verification failed/,
  );
  await assert.rejects(
    Array.fromAsync(verifiedRows(url + "/short", data)),
    /Incomplete/,
  );
  for (const weights of [
    [],
    [[1], [1]],
    [
      [1, 2],
      [3, 128],
    ],
  ])
    await assert.rejects(
      Array.fromAsync(verifiedRows(url, { ...data, weights })),
      /Expected compatible/,
    );
  const rows = await Array.fromAsync(
    hostedBatch(url + "/paid", "test", "batch_001", ["a", "b", "c", "d"]),
  );
  assert.deepEqual(
    rows.map((e) => e.batchMicroUSDC),
    [1000, 2000, 2000],
  );
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(Array.fromAsync(verifiedRows(url, data, abort.signal)), {
    name: "AbortError",
  });
  console.log(
    "Streaming, verification, truncation, validation, abort and batch accounting passed",
  );
} finally {
  server.close();
}
