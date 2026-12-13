import {
  PublicKey as P,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
  TransactionInstruction,
  ComputeBudgetProgram as budget,
  AddressLookupTableAccount,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction as create,
  getAssociatedTokenAddressSync as ata,
  createTransferCheckedInstruction as send,
  createBurnCheckedInstruction as burn,
  TOKEN_PROGRAM_ID as token,
  NATIVE_MINT,
} from "@solana/spl-token";
import { treasury, mint, program, usdc, reserve, tiers } from "./constants.mjs";
import { rpc, build, hash } from "../chain.mjs";
const pid = new P(program),
  coin = new P(mint),
  usd = new P(usdc),
  pot = new P(reserve),
  treas = new P(treasury);
const assert = (v, msg = "Invalid mainnet account") => {
  if (!v) throw Error(msg);
};
const stateOf = (w) =>
  P.findProgramAddressSync([Buffer.from("provider"), w.toBuffer()], pid)[0];
const data = (a) => Buffer.from(a.data[0], "base64");
async function accounts(list) {
  return (
    await rpc("getMultipleAccounts", list.map(String), {
      encoding: "base64",
      commitment: "confirmed",
    })
  ).value;
}
function balance(a, m, owner) {
  if (!a) return 0n;
  const d = data(a);
  assert(
    a.owner === token.toString() &&
      d.length === 165 &&
      d.subarray(0, 32).equals(m.toBuffer()) &&
      d.subarray(32, 64).equals(owner.toBuffer()) &&
      d[108] === 1,
  );
  return d.readBigUInt64LE(64);
}
export async function readUtility(wallet) {
  const w = new P(wallet),
    state = stateOf(w);
  const [a, b, c, d, e, f, g] = await accounts([
    state,
    ata(coin, state, true),
    ata(coin, w),
    pot,
    pid,
    ata(usd, treas),
    w,
  ]);
  if (a && a.data[0]) assert(a.owner === program && data(a).length === 16);
  const stake = a?.data[0] ? data(a).readBigUInt64LE() : 0n,
    unlock = a?.data[0] ? Number(data(a).readBigInt64LE(8)) : 0;
  assert(balance(b, coin, state) >= stake);
  return {
    stake: String(stake),
    unlock,
    tier: unlock
      ? "Cooling down"
      : tiers.find(([n]) => stake >= BigInt(n) * 1000000n)[1],
    balance: String(balance(c, coin, w)),
    reserve: String(balance(d, usd, treas)),
    live: !!e?.executable,
    ready: !!d && !!f,
    sol: g?.lamports || 0,
    state: String(state),
  };
}
export function lockIxs(w, op, n) {
  const state = stateOf(w),
    vault = ata(coin, state, true),
    user = ata(coin, w),
    buf = Buffer.alloc(9);
  buf[0] = op;
  buf.writeBigUInt64LE(n, 1);
  return [
    create(w, user, w, coin),
    create(w, vault, state, coin),
    new TransactionInstruction({
      programId: pid,
      keys: [w, state, vault, user, token, SystemProgram.programId].map(
        (pubkey, i) => ({ pubkey, isSigner: i === 0, isWritable: i < 4 }),
      ),
      data: buf,
    }),
  ];
}
const base = "https://api.jup.ag/swap/v1/";
async function jup(path, body) {
  const r = await fetch(base + path, {
    headers: {
      "Content-Type": "application/json",
      ...(process.env.JUP_API_KEY
        ? { "x-api-key": process.env.JUP_API_KEY }
        : {}),
    },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(8500),
  });
  if (!r.ok) throw Error("No Jupiter quote available. Refresh and retry.");
  return r.json();
}
async function quote(inputMint, outputMint, amount) {
  const q = await jup(
    "quote?" +
      new URLSearchParams({
        inputMint,
        outputMint,
        amount: String(amount),
        slippageBps: 100,
        restrictIntermediateTokens: true,
        maxAccounts: 54,
        asLegacyTransaction: false,
      }),
  );
  assert(
    q.inputMint === inputMint &&
      q.outputMint === outputMint &&
      q.inAmount === String(amount) &&
      q.swapMode === "ExactIn" &&
      q.slippageBps === 100 &&
      BigInt(q.otherAmountThreshold) > 0n &&
      Number(q.priceImpactPct) < 0.05,
    "Route unavailable or price impact over 5%",
  );
  return q;
}
export async function buyQuote(amount) {
  const a = BigInt(amount);
  let n = 100000000n;
  for (let i = 0; i < 4; i++) {
    const q = await quote(mint, usdc, n),
      min = BigInt(q.otherAmountThreshold);
    if (i && min >= a) return q;
    n = (n * a * 102n + min * 100n - 1n) / (min * 100n);
  }
  throw Error("Could not cover the job price");
}
async function swap(w, q) {
  const r = await jup("swap-instructions", {
    quoteResponse: q,
    userPublicKey: String(w),
    wrapAndUnwrapSol: false,
    useSharedAccounts: false,
  });
  const i = r.swapInstruction,
    input = new P(q.inputMint),
    output = new P(q.outputMint);
  assert(
    i?.programId === "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4" &&
      !r.cleanupInstruction,
    "Unsupported Jupiter route",
  );
  const buf = Buffer.from(i.data, "base64"),
    keys = i.accounts;
  assert(
    buf.subarray(0, 8).toString("hex") === "e517cb977ae3ad2a" &&
      buf.readBigUInt64LE(buf.length - 19) === BigInt(q.inAmount) &&
      buf.readBigUInt64LE(buf.length - 11) === BigInt(q.outAmount) &&
      buf.readUInt16LE(buf.length - 3) === 100 &&
      buf.at(-1) === 0 &&
      keys[1].pubkey === String(w) &&
      keys[2].pubkey === String(ata(input, w)) &&
      keys[3].pubkey === String(ata(output, w)) &&
      keys.every((k) => !k.isSigner || k.pubkey === String(w)),
    "Unexpected Jupiter instruction",
  );
  const tables = r.addressLookupTableAddresses || [],
    raw = tables.length ? await accounts(tables) : [];
  const ixs = [NATIVE_MINT, output].map((m) => create(w, ata(m, w), w, m));
  ixs.push(
    new TransactionInstruction({
      programId: new P(i.programId),
      data: buf,
      keys: keys.map((k) => ({ ...k, pubkey: new P(k.pubkey) })),
    }),
  );
  return {
    ixs,
    tables: raw.map(
      (a, i) =>
        new AddressLookupTableAccount({
          key: new P(tables[i]),
          state: AddressLookupTableAccount.deserialize(data(a)),
        }),
    ),
  };
}
export async function plan(wallet, action, amount, j, simulate = true) {
  const w = new P(wallet),
    s = await readUtility(wallet);
  let ixs = [],
    tables = [],
    details = {};
  const life = (await rpc("getLatestBlockhash", { commitment: "confirmed" }))
    .value;
  if (action === "stake" || action === "exit" || action === "withdraw") {
    assert(s.live, "Staking program unavailable");
    const n = action === "stake" ? BigInt(amount) : 0n;
    if (action === "stake")
      assert(
        n > 0n && n <= BigInt(s.balance) && !s.unlock,
        "Check token balance or pending cooldown",
      );
    if (action === "exit")
      assert(!s.unlock && BigInt(s.stake) > 0n, "No active stake");
    if (action === "withdraw")
      assert(
        s.unlock && s.unlock <= Date.now() / 1000,
        "Seven-day cooldown is still active",
      );
    ixs = lockIxs(w, ["stake", "exit", "withdraw"].indexOf(action), n);
    details = { units: action === "stake" ? String(n) : s.stake };
  } else {
    const buy = action === "buyback";
    assert(
      buy
        ? wallet === treasury
        : action === "tokenPay" && j?.buyer === wallet && j.status === "Review",
    );
    if (buy) assert(BigInt(s.reserve) > 0n, "No USDC reserved yet");
    const q = buy
      ? await quote(usdc, mint, s.reserve)
      : await buyQuote(j.amount);
    const route = await swap(w, q);
    tables = route.tables;
    ixs = [budget.setComputeUnitLimit({ units: 1100000 })];
    if (buy) ixs.push(send(pot, usd, ata(usd, w), w, BigInt(s.reserve), 6));
    ixs.push(...route.ixs);
    if (buy)
      ixs.push(burn(ata(coin, w), coin, w, BigInt(q.otherAmountThreshold), 6));
    else
      ixs.push(
        ...TransactionMessage.decompile(
          VersionedTransaction.deserialize(
            Buffer.from(await build(j, "pay", life), "base64"),
          ).message,
        ).instructions.slice(0, -1),
        new TransactionInstruction({
          programId: new P("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
          keys: [],
          data: Buffer.from(hash(j.id).toString("base64url").slice(0, 22)),
        }),
      );
    details = {
      input: q.inAmount,
      min: q.otherAmountThreshold,
      expected: q.outAmount,
    };
  }
  const msg = new TransactionMessage({
    payerKey: w,
    recentBlockhash: life.blockhash,
    instructions: ixs,
  }).compileToV0Message(tables);
  const wire = Buffer.from(new VersionedTransaction(msg).serialize());
  assert(wire.length <= 1232, "Route too large. Refresh the quote.");
  const result = {
    ...details,
    action,
    wire: wire.toString("base64"),
    height: life.lastValidBlockHeight,
  };
  if (simulate) {
    const sim = (
      await rpc("simulateTransaction", result.wire, {
        encoding: "base64",
        commitment: "confirmed",
        accounts: { encoding: "base64", addresses: [wallet] },
      })
    ).value;
    assert(
      !sim.err && sim.accounts?.[0],
      "Simulation failed. Check SOL for rent, token balances and route liquidity.",
    );
    result.solDebit = s.sol - sim.accounts[0].lamports;
  }
  return result;
}
