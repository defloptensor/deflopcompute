import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";
import nacl from "tweetnacl";
export async function testSwarm({ api, addr, sign, handler, wallets }) {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage();
    p.setDefaultTimeout(14000);
    p.on("dialog", (d) => d.accept());
    p.on("pageerror", (e) => console.error(e.message));
    let parallel = 0,
      peak = 0;
    await p.route("**/*", async (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      if (path === "/api/exchange") {
        const body = req.postDataJSON();
        if (body.action === "aiRequest") {
          peak = Math.max(peak, ++parallel);
          await new Promise((r) => setTimeout(r, 250));
          parallel--;
        }
        let json;
        await handler(
          { method: "POST", headers: req.headers(), body },
          {
            setHeader() {},
            status() {
              return this;
            },
            json(x) {
              json = x;
            },
          },
        );
        return route.fulfill({ json });
      }
      if (!/^\/[\w.-]*$/.test(path)) return route.abort();
      return route.fulfill({
        path:
          "hosted/deflop-market/public" + (path === "/" ? "/index.html" : path),
      });
    });
    await p.exposeFunction("testSign", (bytes) =>
      Array.from(
        nacl.sign.detached(Uint8Array.from(bytes), wallets[1].secretKey),
      ),
    );
    await p.addInitScript((address) => {
      const account = { address, chains: ["solana:mainnet"] };
      window.addEventListener("wallet-standard:app-ready", ({ detail }) =>
        detail.register({
          name: "Test",
          chains: account.chains,
          features: {
            "standard:connect": {
              connect: async () => ({ accounts: [account] }),
            },
            "solana:signTransaction": {},
            "solana:signMessage": {
              signMessage: async ({ message }) => [
                {
                  signature: Uint8Array.from(
                    await window.testSign(Array.from(message)),
                  ),
                },
              ],
            },
          },
        }),
      );
    }, addr(1));
    const login = async () => {
      await p.goto("http://localhost:8924/#swarm");
      await p.click("#wallet");
      await p.click("#options button");
      await p.click("#swLogin");
      await p.waitForSelector("#swLogin", { state: "hidden" });
    };
    if(process.argv.includes("--hosting-ui")){
      await p.goto("http://localhost:8924/#hosting");
      await p.waitForSelector("#hosting")
      await p.click("#wallet");await p.click("#options button");await p.click("#mhLogin")
      await p.waitForSelector("#mhLogin",{state:"hidden"})
      if(process.argv.includes("--hosting")){await p.click("#mhLoad");await p.waitForSelector("#mhUrl");await p.click("#mhRotate");await p.waitForSelector("#mhKey")}else await p.click("#mhCreate")
      await p.waitForSelector("#mhUrl")
      assert.match(await p.innerText("#mhUrl"),/model=[0-9a-f]{64}/)
      const key=await p.inputValue("#mhKey")
      assert(key.startsWith("df_"))
      await p.click("#mhRotate")
      await p.waitForFunction(k=>document.querySelector("#mhKey").value!==k,key)
      await p.click("#mhDisable")
      await p.waitForSelector("#mhDisable",{state:"hidden"})
      assert.equal(await p.inputValue("#mhKey"),"")
      await p.locator("#modelDesk summary").last().click()
      await p.setInputFiles("#mhFile","hosted/deflop-market/public/deflop-compute.png")
      await p.waitForFunction(()=>document.querySelector("#mhLabels").textContent.includes("%"),null,{timeout:30000})
      console.log('Browser GPU preview',await p.innerText('#mhLabels'))
      await p.setViewportSize({width:390,height:844})
      assert(await p.evaluate(()=>document.querySelector("#modelDesk").getBoundingClientRect().right<=390))
      console.log("Hosting UI passed");return
    }
    await login();
    const offers = await Promise.all(
      [0, 2].map((i) => api(i, "aiOffer", { amount: 10000 + i * 5000 })),
    );
    const inputs = ["gpus", "models"].map(
      (k) => "hosted/deflop-market/public/deflop-" + k + ".png",
    );
    await p.setInputFiles("#swFiles", inputs);
    await p.fill("#swCap", "0.01");
    await p.click("#swPlan");
    await p.waitForFunction(() =>
      document.querySelector("#swMessage").textContent.includes("above"),
    );
    assert(await p.isDisabled("#swSend"));
    await p.fill("#swCap", "0.03");
    await p.click("#swPlan");
    await p.click("#swSend");
    await p.waitForFunction(() =>
      document.querySelector("#swMessage").textContent.startsWith("2 / 2"),
    );
    assert.equal(peak, 2);
    const jobs = await Promise.all(
      offers.map((o, i) => api(i * 2, "status", { id: o.id })),
    );
    const pages = await Promise.all(
      jobs.map(async (j) => {
        const q = await b.newPage();
        await q.route("**/*", (r) =>
          new URL(r.request().url()).pathname === "/"
            ? r.fulfill({ contentType: "text/html", body: "<html></html>" })
            : r.fulfill({
                path:
                  "hosted/deflop-market/public" +
                  (new URL(r.request().url()).pathname === "/"
                    ? "/index.html"
                    : new URL(r.request().url()).pathname),
              }),
        );
        await q.goto("http://localhost:8924/", { waitUntil: "commit" });
        return q;
      }),
    );
    const results = await Promise.all(
      pages.map((q, i) =>
        q.evaluate(
          async (img) => (await import("/inference.js")).classify(img),
          jobs[i].image,
        ),
      ),
    );
    for (const i of [1, 0]) {
      const j = jobs[i],
        id = j.id,
        labels = results[i],
        us = 10000;
      await api(i * 2, "aiComplete", {
        id,
        labels,
        us,
        signature: sign(
          i * 2,
          JSON.stringify([
            "deFLOP classification v1",
            id,
            j.inputHash,
            labels.map((x) => [x.label, x.score]),
            us,
          ]),
        ),
      });
      await p.click("#swSync");
      await p.waitForFunction(
        (n) =>
          document.querySelector("#swStats").innerText.includes(n + " / 2"),
        2 - i,
      );
      assert.equal(await p.isDisabled("#swExport"), i === 1);
      const { wire, paymentPermit } = await api(1, "prepare", { id });
      const buf = Buffer.from(wire, "base64");
      buf.set(nacl.sign.detached(buf.subarray(65), wallets[1].secretKey), 1);
      await api(1, "submit", {
        id,
        paymentPermit,
        wire: buf.toString("base64"),
      });
    }
    await p.reload();
    await login();
    await p.waitForSelector("#swExport:enabled");
    const [download] = await Promise.all([
      p.waitForEvent("download"),
      p.click("#swExport"),
    ]);
    const items = JSON.parse(fs.readFileSync(await download.path())).items;
    assert.deepEqual(
      items.map((x) => x.output),
      results,
    );
    assert.deepEqual(
      items.map((x) => x.netPaidMicroUSDC),
      [9500, 19000],
    );
    assert.match(await p.innerText("#swStats"), /0.028500 USDC/);
    console.log(
      "Concurrent dispatch, two browser workers, CPU checks, reverse completion, simulated payments, restore and ordered export passed.",
    );
    await p.click("#swClear");
    const fresh = await Promise.all(
      [0, 2].map((i) => api(i, "aiOffer", { amount: 10000 + i * 5000 })),
    );
    await p.setInputFiles("#swFiles", inputs);
    await p.click("#swPlan");
    await p.waitForSelector("#swSend:enabled");
    await api(2, "cancel", { id: fresh[1].id });
    await p.click("#swSend");
    await p.waitForFunction(() =>
      document.querySelector("#swMessage").textContent.startsWith("1 / 2"),
    );
    assert(await p.isDisabled("#swSend"));
    assert.equal(
      (await api(0, "status", { id: fresh[0].id })).status,
      "Requested",
    );
    console.log("Partial reservation preserved, duplicate dispatch blocked.");
  } finally {
    await b.close();
  }
}
