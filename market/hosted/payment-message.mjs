import { VersionedMessage, ComputeBudgetProgram } from "@solana/web3.js";
import { createHash } from "node:crypto";

const budget = ComputeBudgetProgram.programId.toBase58();
// Only for direct USDC quotes. Resolve account indices before comparing
// instructions so wallet recompilation cannot change account privileges.
export function paymentShape(bytes) {
  const m = VersionedMessage.deserialize(bytes);
  if (
    m.version !== 0 ||
    m.addressTableLookups.length ||
    m.header.numRequiredSignatures !== 1 ||
    m.header.numReadonlySignedAccounts !== 0 ||
    !bytes.equals(Buffer.from(m.serialize()))
  )
    throw Error();
  const keys = m.staticAccountKeys.map((k) => k.toBase58());
  if (
    new Set(keys).size !== keys.length ||
    m.header.numReadonlyUnsignedAccounts >= keys.length
  )
    throw Error();
  const key = (i) => {
    if (!keys[i]) throw Error();
    return keys[i];
  };
  const accounts = keys
    .map((k, i) => [k, m.isAccountWritable(i)])
    .filter(([k, w]) => k !== budget || w)
    .sort();
  let limit, price;
  const calls = [];
  for (const ix of m.compiledInstructions) {
    const pid = key(ix.programIdIndex),
      data = Buffer.from(ix.data);
    if (pid !== budget) {
      calls.push([pid, ix.accountKeyIndexes.map(key), data.toString("hex")]);
      continue;
    }
    if (ix.accountKeyIndexes.length || m.isAccountWritable(ix.programIdIndex))
      throw Error();
    if (data[0] === 2 && data.length === 5 && limit === undefined)
      limit = data.readUInt32LE(1);
    else if (data[0] === 3 && data.length === 9 && price === undefined)
      price = data.readBigUInt64LE(1);
    else throw Error();
  }
  const units = limit ?? 1400000;
  if (!units || units > 1400000) throw Error();
  const fee = ((price ?? 0n) * BigInt(units) + 999999n) / 1000000n;
  return {
    blockhash: m.recentBlockhash,
    core: createHash("sha256")
      .update(JSON.stringify([keys[0], accounts, calls]))
      .digest("hex"),
    limit,
    price: price?.toString(),
    fee: fee.toString(),
  };
}
