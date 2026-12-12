import { spawn } from "node:child_process";
import fs from "node:fs";
import { resolve } from "node:path";
const config = resolve("private/modal.toml");
export const cloudEnv = { ...process.env, MODAL_CONFIG_PATH: config };
for (const name of Object.keys(cloudEnv))
  if (name.startsWith("MODAL_") && name !== "MODAL_CONFIG_PATH")
    delete cloudEnv[name];
let login,
  challenge = {},
  error = "";
export function connection() {
  return {
    linked: fs.existsSync(config),
    waiting: !!login,
    ...challenge,
    error,
  };
}
export function connect() {
  if (login || fs.existsSync(config)) return connection();
  error = "";
  const child = spawn("../.venv/bin/python", ["connect.py", "login"], {
    env: cloudEnv,
    timeout: 240000,
    stdio: ["ignore", "pipe", "ignore"],
  });
  login = child;
  let line = "";
  child.stdout.on("data", (b) => {
    if (login !== child || challenge.url) return;
    line += b.toString();
    if (line.includes("\n")) {
      try {
        const { url, code } = JSON.parse(line.split("\n")[0]);
        if (new URL(url).origin === "https://modal.com")
          challenge = { url, code };
      } catch {}
    }
  });
  child.once("close", (code) => {
    if (login !== child) return;
    login = null;
    challenge = {};
    if (code !== 0)
      error = "Connection expired or failed. Try connecting again.";
  });
  return connection();
}
export function disconnect() {
  if (login) login.kill("SIGKILL");
  login = null;
  challenge = {};
  error = "";
  fs.rmSync(config, { force: true });
}
export function pair(code) {
  if (typeof code !== "string" || !/^reflop1-[a-z2-7]{16,8000}$/i.test(code))
    throw Error("Paste a valid invitation from a trusted host.");
  return new Promise((ok, fail) => {
    const child = spawn("../.venv/bin/python", ["connect.py", "pair"], {
      timeout: 30000,
      stdio: ["pipe", "ignore", "ignore"],
    });
    child.stdin.on("error", () => {});
    child.stdin.end(code);
    child.once("error", fail);
    child.once("close", (n) =>
      n === 0
        ? ok()
        : fail(
            Error(
              "Unable to pair. Check the TLS invitation, expiry and host availability.",
            ),
          ),
    );
  });
}
