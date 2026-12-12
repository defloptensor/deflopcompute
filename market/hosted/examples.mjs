import { chromium } from "playwright";
import fs from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage();
  await p.goto("https://deflop-market.vercel.app/");
  await p.waitForSelector("#devices button");
  for (const op of ["mm", "mlp", "attention"]) {
    await p.selectOption("#alias", "cpu");
    await p.selectOption("#n", "128");
    await p.selectOption("#op", op);
    await p.waitForTimeout(300);
    await p.click("#submit");
    await p.waitForSelector("#receipt");
    assert.match(await p.innerText("#detail"), /signature verified/);
    const [r] = await Promise.all([
      p.waitForEvent("download"),
      p.click("#receipt"),
    ]);
    const receipt = JSON.parse(fs.readFileSync(await r.path()));
    const j = JSON.parse(receipt.payload);
    assert.equal(j.op, op);
    assert.equal(j.inputHash, null);
    const [f] = await Promise.all([
      p.waitForEvent("download"),
      p.click("#detail a"),
    ]);
    const blob = fs.readFileSync(await f.path());
    assert.equal(
      createHash("sha256").update(blob).digest("hex"),
      j.result.sha256,
    );
    fs.writeFileSync("hosted/examples/" + op + ".f32", blob);
    fs.writeFileSync(
      "hosted/examples/" + op + ".json",
      JSON.stringify(receipt),
    );
    console.log(op, j.result.us, Object.keys(j));
    await p.click(".brand");
  }
} finally {
  await b.close();
}
