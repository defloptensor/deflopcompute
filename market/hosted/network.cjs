module.exports = async function (req, res) {
  try {
    const rpc = async (method) => {
      const response = await fetch("https://api.mainnet-beta.solana.com", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }),
        signal: AbortSignal.timeout(6000),
      });
      return (await response.json()).result;
    };
    const [genesis, slot] = await Promise.all([
      rpc("getGenesisHash"),
      rpc("getSlot"),
    ]);
    if (
      genesis !== "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" ||
      !Number.isSafeInteger(slot)
    )
      throw Error();
    res.setHeader(
      "Cache-Control",
      "public,s-maxage=30,stale-while-revalidate=60",
    );
    res.json({ slot, escrow: false });
  } catch {
    res.status(503).json({ error: "Mainnet unavailable" });
  }
};
