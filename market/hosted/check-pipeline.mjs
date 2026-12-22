import { chromium } from "playwright";
import nacl from "tweetnacl";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
const sha = (b) => createHash("sha256").update(b).digest("hex");

export async function testPipeline({ api, addr, handler, wallets }) {
  const browser = await chromium.launch({
    channel: "chrome",
    args: ["--enable-unsafe-swiftshader"],
  });
  const errors = [];
  try {
    async function page(i) {
      const p = await browser.newPage();
      p.setDefaultTimeout(16000);
      p.on("dialog", (d) => d.accept());
      p.on("pageerror", (e) => errors.push(e.message));
      await p.route("**/*", async (route) => {
        const req = route.request(),
          path = new URL(req.url()).pathname;
        if (path === "/api/exchange") {
          let json;
          await handler(
            {
              method: "POST",
              headers: req.headers(),
              body: req.postDataJSON(),
            },
            {
              setHeader() {},
              status() {
                return this;
              },
              json(o) {
                json = o;
              },
            },
          );
          return route.fulfill({ json });
        }
        if (!/^\/[\w.-]*$/.test(path)) return route.abort();
        return route.fulfill({
          path:
            "hosted/deflop-market/public" +
            (path === "/" ? "/index.html" : path),
        });
      });
      await p.exposeFunction("testSign", (bytes) => [
        ...nacl.sign.detached(Uint8Array.from(bytes), wallets[i].secretKey),
      ]);
      await p.addInitScript((address) => {
        const account = { address, chains: ["solana:mainnet"] };
        window.addEventListener("wallet-standard:app-ready", ({ detail }) =>
          detail.register({
            name: "Ephemeral test",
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
                      await window.testSign([...message]),
                    ),
                  },
                ],
              },
            },
          }),
        );
      }, addr(i));
      await p.goto("https://deflop-market.vercel.app/#pipeline");
      await p.click("#wallet");
      await p.click("#options button");
      await p.click("#login");
      await p.waitForFunction(() =>
        document.querySelector("#loginInfo").innerText.includes("Signed in"),
      );
      await idle(p);
      return p;
    }
    async function idle(p) {
      await p.waitForFunction(
        () => !document.querySelector("#providers").hasAttribute("aria-busy"),
      );
    }
    const ids = [],
      hosts = [0, 2, 0];
    for (const i of hosts) {
      const { id, code } = await api(i, "offer", { rate: 10000000 });
      await api(1, "pair", { id, pin: code.split(".")[1] });
      ids.push(id);
    }
    const buyer = await page(1);
    await buyer.check("#tpPersist");
    await buyer.click("#tp summary");
    await buyer.click("#tpLoad");
    await buyer.waitForFunction(() =>
      document.querySelector("#tpStatus").innerText.startsWith("3 paired"),
    );
    for (const [index, id] of ids.entries()) {
      await buyer.click('[data-stage="' + (index + 1) + '"]');
      await buyer.selectOption('#tpEdit [data-field="Device"]', id);
    }
    async function run() {
      await buyer.click("#tpRun");
      await buyer.waitForSelector("#tpSave:enabled");
      console.log(await buyer.innerText("#tpResults"));
    }
    await run();
    for (let [index, id] of ids.entries()) {
      if (index === 2) {
        await run();
        // Restore a partial checkpoint before moving the unfinished third job.
        await buyer.click("#tpReset");
        await buyer.selectOption("#tpProfile", "wallet");
        await buyer.click("#tpRestore");
        await buyer.waitForSelector("#tpSave:enabled");
        assert.match(await buyer.innerText("#tpRecovery"), /Restored 2/);
        const replacement = await api(2, "offer", { rate: 10000000 });
        await api(1, "pair", {
          id: replacement.id,
          pin: replacement.code.split(".")[1],
        });
        await buyer
          .locator("#tpResults .tpEntry")
          .nth(2)
          .getByText("Find backup")
          .click();
        await buyer.selectOption("#tpBackup3", replacement.id);
        await buyer.click("#tpSwitch3");
        await buyer.waitForSelector("#tpRun:enabled");
        assert.equal((await api(1, "status", { id })).status, "Cancelled");
        id = ids[index] = replacement.id;
        hosts[index] = 2;
        await run();
        assert.equal(
          (await api(1, "status", { id: replacement.id })).status,
          "Requested",
        );
      }
      const host = hosts[index];
      const job = await api(host, "status", { id });
      assert.equal(job.status, "Requested");
      assert(!job.pipeBytes);
      await api(host ? 0 : 2, "stageInput", { id }, true);
      const { input } = await api(host, "stageInput", { id });
      assert.equal(sha(Buffer.from(input, "base64")), job.inputHash);
      await api(host, "complete", { id, output: input, us: 2 }, true);
      const provider = await page(host);
      await provider.selectOption("#orders", id);
      await idle(provider);
      await provider.getByText("Run on browser GPU", { exact: true }).click();
      await idle(provider);
      console.log((await provider.innerText("#remoteInfo")).slice(0, 160));
      assert.equal((await api(1, "status", { id })).status, "Review");
      if (index === 0) {
        await buyer
          .locator("#tpResults .tpEntry")
          .first()
          .getByText("Find backup")
          .click();
        await buyer.waitForSelector("#tpRun:enabled");
        assert.match(await buyer.innerText("#tpStatus"), /cannot be moved/);
      }
      await api(1, "download", { id }, true);
      await api(host, "stageInput", { id }, true);
      const { wire, paymentPermit } = await api(1, "prepare", { id });
      const data = Buffer.from(wire, "base64");
      data.set(nacl.sign.detached(data.subarray(65), wallets[1].secretKey), 1);
      await api(1, "submit", {
        id,
        paymentPermit,
        wire: data.toString("base64"),
      });
      assert.equal((await api(1, "status", { id })).status, "Paid");
    }
    await run();
    const [dl] = await Promise.all([
      buyer.waitForEvent("download"),
      buyer.click("#tpSave"),
    ]);
    const report = JSON.parse(fs.readFileSync(await dl.path()));
    assert(report.stages.every((t) => t.status === "Verified"));
    assert.equal(report.stages[3].inputHash, report.stages[2].outputHash);
    assert.equal(report.paid, report.total);
    assert(report.paid > 0);
    assert.deepEqual(report.reusedStages.sort(), [1, 2]);
    assert.equal(report.recoveries[0].stage, 3);
    assert.equal(report.providerEarnings[addr(0)], report.stages[0].net);
    assert.equal(
      report.providerEarnings[addr(2)],
      report.stages[1].net + report.stages[2].net,
    );
    const floats = await Promise.all(
      ids
        .slice(0, 2)
        .map(
          async (id) =>
            new Float32Array(
              Uint8Array.from(
                Buffer.from(
                  (await api(1, "download", { id })).output,
                  "base64",
                ),
              ).buffer,
            ),
        ),
    );
    assert.equal(
      sha(floats[0].map((x, i) => (x + floats[1][i]) / 2)),
      report.stages[2].inputHash,
    );
    assert.deepEqual(errors, []);
    console.log(
      "Two paired providers, mocked settlement, verified merge and downstream stage passed",
    );
  } finally {
    await browser.close();
  }
}
