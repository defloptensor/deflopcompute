import { del, list, put } from "@vercel/blob";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { split } from "./constants.mjs";
import { verifyImage } from "./verify-image.mjs";

const open = "v1/ai/offers/";
const settled = "v1/ai/finalized/";
const duration = 30 * 60 * 1000;
export const aiRoot = (key) => "v1/ai/history/" + key + "/";
export const aiIndex = (key, id) => aiRoot(key) + id + ".json";
const created = (id) => 9999999999999 - Number(id.slice(0, 13));
export const offerPath = (j) =>
  open +
  [j.id, j.provider, j.amount, j.tier].map(encodeURIComponent).join("_") +
  ".json";

// This is only a discovery index. The conditional job write decides who
// actually owns the reservation, even if two clients saw the same listing.
export async function offers() {
  const { blobs } = await list({ prefix: open, limit: 500 });
  const out = [];
  for (const b of blobs) {
    const [id, provider, amount, tier] = b.pathname
      .slice(open.length, -5)
      .split("_")
      .map(decodeURIComponent);
    const expires = created(id) + duration;
    if (expires > Date.now())
      out.push({ id, provider, tier, amount: Number(amount), expires });
  }
  return out.sort((a, b) => a.amount - b.amount || a.expires - b.expires);
}

export async function takeDown(j) {
  await del(offerPath(j)).catch(() => console.warn("Listing cleanup delayed"));
}

// One deterministic marker per finalized job, including retries. Markers
// contain no customer data. All monetary amounts are integer micro-USDC.
export async function accountPaid(j, key) {
  const path = settled + key + "/" + j.id + "_" + j.amount + ".json";
  await put(path, JSON.stringify({ signature: j.tx.pay }), {
    access: "private",
    contentType: "application/json",
    allowOverwrite: true,
    addRandomSuffix: false,
  });
}
export async function totals(key) {
  const total = { paid: 0, gross: 0, net: 0, fee: 0 };
  let cursor;
  do {
    const page = await list({
      prefix: key ? settled + key + "/" : settled,
      limit: 1000,
      cursor,
    });
    for (const row of page.blobs) {
      const amount = Number(
        row.pathname.slice(row.pathname.lastIndexOf("_") + 1, -5),
      );
      const shares = split(amount);
      total.paid++;
      total.gross += amount;
      total.net += shares.net;
      total.fee += shares.fee;
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return total;
}

export function parseImage(image, check) {
  const invalid = "Send a 224 × 224 JPEG up to 120 KB.";
  check(
    typeof image === "string" &&
      image.length <= 160023 &&
      /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image),
    invalid,
  );
  const body = image.slice(23);
  const b = Buffer.from(body, "base64");
  check(
    b.length >= 16 &&
      b.length <= 120000 &&
      b.toString("base64") === body &&
      b.readUInt16BE(0) === 0xffd8 &&
      b.readUInt16BE(b.length - 2) === 0xffd9,
    invalid,
  );
  let found = false;
  for (let i = 2; i + 4 <= b.length;) {
    check(b[i] === 255, invalid);
    const type = b[i + 1],
      len = b.readUInt16BE(i + 2);
    check(len >= 2 && i + 2 + len <= b.length, invalid);
    if (type === 0xda) {
      check(found, invalid);
      return b;
    }
    if (type === 0xc0 || type === 0xc2) {
      check(
        !found &&
          len >= 8 &&
          b[i + 4] === 8 &&
          b.readUInt16BE(i + 5) === 224 &&
          b.readUInt16BE(i + 7) === 224,
        invalid,
      );
      found = true;
    } else
      check(
        type === 0xc4 ||
          type === 0xdb ||
          type === 0xdd ||
          type === 0xfe ||
          (type >= 0xe0 && type <= 0xef),
        invalid,
      );
    i += 2 + len;
  }
  check(false, invalid);
}

export async function classifyResult(j, p, image, check, digest) {
  check(
    Array.isArray(p.labels) &&
      p.labels.length === 5 &&
      Number.isSafeInteger(p.us) &&
      p.us >= 0,
    "Expected five predictions and a runtime.",
  );
  const labels = p.labels.map((x, i) => {
    check(
      x &&
        typeof x.label === "string" &&
        x.label.trim().length > 0 &&
        x.label.length <= 240 &&
        !/[<>\x00-\x1f]/.test(x.label) &&
        Number.isFinite(x.score) &&
        x.score >= 0 &&
        x.score <= 1 &&
        (!i || p.labels[i - 1].score >= x.score),
      "Invalid prediction.",
    );
    return { label: x.label, score: x.score };
  });
  check(
    new Set(labels.map((x) => x.label)).size === 5,
    "Duplicate prediction.",
  );
  const message = JSON.stringify([
    "deFLOP classification v1",
    j.id,
    j.inputHash,
    labels.map(({ label, score }) => [label, score]),
    p.us,
  ]);
  check(
    typeof p.signature === "string" &&
      /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(p.signature),
    "Provider signature required.",
  );
  const signature = bs58.decode(p.signature);
  check(
    signature.length === 64 &&
      nacl.sign.detached.verify(
        Buffer.from(message),
        signature,
        bs58.decode(j.provider),
      ),
    "Invalid provider signature.",
  );
  check(
    digest(parseImage(image, check)) === j.inputHash,
    "Image checksum mismatch.",
  );
  check(
    await verifyImage(image, labels),
    "Predictions failed model verification.",
  );
  j.labels = labels;
  j.result = {
    sha256: digest(JSON.stringify(labels)),
    us: p.us,
    signature: p.signature,
    verified: true,
  };
}
