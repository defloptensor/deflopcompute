import nacl from "tweetnacl";
import bs58 from "bs58";
export function inspect(envelope, serviceKey) {
  const { payload, signer, signature } = envelope;
  if (
    typeof payload !== "string" ||
    payload.length > 16384 ||
    typeof signer !== "string" ||
    signer.length > 44 ||
    typeof signature !== "string" ||
    signature.length > 88 ||
    !nacl.sign.detached.verify(
      new TextEncoder().encode(payload),
      bs58.decode(signature),
      bs58.decode(signer),
    )
  )
    throw Error("Invalid receipt signature");
  const j = JSON.parse(payload);
  const paid = j.schema === "deflop-public/1";
  if (
    paid &&
    (!serviceKey ||
      signer !== serviceKey ||
      j.status !== "Paid" ||
      !/^\d{13}[a-f0-9]{48}$/.test(j.id) ||
      !j.tx?.pay ||
      bs58.decode(j.tx.pay).length !== 64)
  )
    throw Error("Untrusted settlement");
  if (!paid && (j.status !== "Complete" || !/^([a-f0-9]{64})$/.test(j.id)))
    throw Error("Invalid browser record");
  if (
    !Number.isFinite(j.result?.us) ||
    j.result.us < 0 ||
    !/^[a-f0-9]{64}$/.test(j.result.sha256)
  )
    throw Error("Invalid result");
  return { j, paid, envelope };
}
export function disclosure(j) {
  if (
    j.status !== "Paid" ||
    !j.tx?.pay ||
    !j.consent?.buyer ||
    !j.consent?.provider ||
    j.buyer === j.provider ||
    !j.receipt
  )
    throw Error("Not public");
  const model = j.kind === "classification";
  return {
    schema: "deflop-public/1",
    id: j.id,
    status: "Paid",
    op: model ? "mobilenet" : j.op,
    ...(model ? {} : { n: j.n, steps: j.steps }),
    created: j.verifiedAt || Date.now(),
    amount: j.amount,
    result: {
      sha256: j.result.sha256,
      us: j.result.us,
      ...(model
        ? { verified: j.result.verified }
        : { maxError: j.result.maxError }),
    },
    tx: { pay: j.tx.pay },
  };
}
