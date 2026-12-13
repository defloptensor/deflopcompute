export const treasury = "DebXYMH8qdcLXpjAAx9Gna2pbTGDNAaEB9mg8UbxgnDy",
  mint = "krBNmCgWwbp679ppanisgdbnDTLWZLJ68uEoB2ifLop",
  usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  program = "CjkVGbzXLDfNdNiXKmf5fJapVY27Db2T6j2NWmLHUkfR",
  seed = "deflop-buyback-v1";
export function split(total) {
  if (!Number.isSafeInteger(total) || total < 1) throw Error("Invalid amount");
  const fee = Math.floor(total / 20),
    reserve = Math.floor(fee / 2);
  return { fee, reserve, net: total - fee };
}
export const reserve = "29bgGqjm7srQqQyJ3em8n9mqeorVYzneDGDJDXtBEzFB";
export const tiers = [
  [5000000, "Enterprise"],
  [1000000, "Gold"],
  [500000, "Silver"],
  [100000, "Bronze"],
  [0, "Standard"],
];
