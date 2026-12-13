import * as k from "@solana/kit";
import * as t from "@solana-program/token";
import { getAddMemoInstruction } from "@solana-program/memo";
import { createHash } from "node:crypto";
import bs58 from "bs58";
import { split, treasury, reserve } from "./hosted/constants.mjs";
export const program = "5Jv6GvnLTKymZNvK53g2neu4XgERwP2XpiGnTsiRYfTB";
const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  tokenProgram = t.TOKEN_PROGRAM_ADDRESS;
export const hash = (x) => createHash("sha256").update(x).digest();
export async function rpc(method, ...params) {
  const r = await fetch(
    process.env.SOLANA_RPC || "https://api.mainnet-beta.solana.com",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!r.ok) throw Error("Solana RPC HTTP " + r.status);
  const data = await r.json();
  if (data.error) throw Error(data.error.message);
  return data.result;
}
export async function network() {
  if (
    (await rpc("getGenesisHash")) !==
    "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d"
  )
    throw Error("Wrong cluster");
  const info = await rpc("getAccountInfo", program, { encoding: "base64" });
  return { slot: info.context.slot, escrow: !!info.value?.executable };
}
const ata = async (owner) =>
  (await t.findAssociatedTokenPda({ owner, mint, tokenProgram }))[0];
export async function build(j, action, lifetime) {
  const buyer = k.address(j.buyer),
    provider = k.address(j.provider);
  const payer = k.createNoopSigner(buyer),
    source = await ata(buyer),
    destination = await ata(provider);
  const amount = BigInt(j.amount),
    ix = [];
  if (["pay", "release", "refund"].includes(action)) {
    const owner = action === "refund" ? buyer : provider;
    ix.push(
      t.getCreateAssociatedTokenIdempotentInstruction({
        payer,
        ata: await ata(owner),
        owner,
        mint,
        tokenProgram,
      }),
    );
  }
  if (action === "pay") {
    const shares =
      j.protocol === 1
        ? split(j.amount)
        : { net: j.amount, fee: 0, reserve: 0 };
    for (const [to, n] of [
      [destination, shares.net],
      [await ata(treasury), shares.fee - shares.reserve],
      [reserve, shares.reserve],
    ]) {
      if (!n) continue;
      ix.push(
        t.getTransferCheckedInstruction({
          source,
          mint,
          destination: to,
          authority: payer,
          amount: BigInt(n),
          decimals: 6,
        }),
      );
    }
  } else {
    const job = Buffer.from(j.id, "hex");
    const pda = async (...seeds) =>
      (await k.getProgramDerivedAddress({ programAddress: program, seeds }))[0];
    const order = await pda(Buffer.from("order"), bs58.decode(buyer), job),
      vault = await pda(Buffer.from("vault"), bs58.decode(order));
    const fund = action === "fund",
      refund = action === "refund";
    const amt = Buffer.alloc(8);
    amt.writeBigUInt64LE(amount);
    const data = Buffer.concat([
      hash("global:" + (fund ? "fund" : "finish")).subarray(0, 8),
      ...(fund ? [job, bs58.decode(provider), amt] : [Buffer.from([+refund])]),
    ]);
    const entries = fund
      ? [
          [buyer, 3],
          [mint, 0],
          [source, 1],
          [order, 1],
          [vault, 1],
          ["11111111111111111111111111111111", 0],
          [tokenProgram, 0],
        ]
      : [
          [buyer, 3],
          [order, 1],
          [vault, 1],
          [refund ? source : destination, 1],
          [tokenProgram, 0],
        ];
    ix.push({
      programAddress: program,
      accounts: entries.map(([address, role]) => ({ address, role })),
      data,
    });
  }
  ix.push(
    getAddMemoInstruction({
      memo: "deFLOP " + action + " " + j.id + " " + (j.result?.sha256 || ""),
    }),
  );
  const msg = k.pipe(
    k.createTransactionMessage({ version: 0 }),
    (m) => k.setTransactionMessageFeePayer(buyer, m),
    (m) => k.setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
    (m) => k.appendTransactionMessageInstructions(ix, m),
  );
  return k.getBase64EncodedWireTransaction(k.compileTransaction(msg));
}
export async function prepare(j, action) {
  const net = await network();
  if (action !== "pay" && !net.escrow) throw Error("Escrow is not deployed");
  const life = (await rpc("getLatestBlockhash", { commitment: "confirmed" }))
    .value;
  const wire = await build(j, action, life);
  const sim = await rpc("simulateTransaction", wire, {
    encoding: "base64",
    commitment: "confirmed",
  });
  if (sim.value.err)
    throw Error(
      "Simulation failed. Check SOL for rent and fees and USDC in the associated account. " +
        JSON.stringify(sim.value.err),
    );
  return { wire, action, height: life.lastValidBlockHeight };
}
