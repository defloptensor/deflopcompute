// One deployment per owner. The inference key cannot authorize wallet actions.
import { timingSafeEqual } from "node:crypto";
export async function hosting(
  p,
  auth,
  {
    check,
    parse,
    read,
    save,
    offers,
    sign,
    hex,
    slot,
    digest,
    parseImage,
    run,
  },
) {
  const management = p.action === "modelManage";
  const owner = management ? parse(auth, "session").wallet : null;
  const id = management ? sign("model/" + owner) : p.endpoint;
  check(
    typeof id === "string" && /^[0-9a-f]{64}$/.test(id),
    "Invalid endpoint.",
  );
  const path = "v1/models/" + id + ".json";
  const view = (d) => ({
    endpoint: id,
    active: !!d.key && d.expires > Date.now(),
    expires: d.expires,
    cap: d.cap,
    provider: d.provider,
    count: d.count,
    last: d.last?.id,
  });
  if (management && p.command === "create") {
    check(
      Number.isSafeInteger(p.cap) && p.cap >= 1000 && p.cap <= 10000000,
      "Use a price cap of 0.001 to 10 USDC.",
    );
    check(
      !p.provider ||
        (typeof p.provider === "string" &&
          /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p.provider) &&
          p.provider !== owner),
      "Invalid provider.",
    );
    const key = "df_" + hex(),
      d = {
        owner,
        key: sign(key),
        expires: Date.now() + 30 * 86400000,
        cap: p.cap,
        provider: p.provider || null,
        count: 0,
      };
    await save(path, d);
    return { ...view(d), key };
  }
  if (!management)
    check(
      typeof auth === "string" && /^df_[0-9a-f]{48}$/.test(auth),
      "Inference key required.",
    );
  const [d, etag] = await read(path);
  check(!!etag, "Missing version.");
  if (management) {
    check(owner === d.owner);
    if (p.command === "get") return view(d);
    check(["rotate", "disable"].includes(p.command));
    const key = p.command === "rotate" ? "df_" + hex() : null;
    if (key) {
      check(
        Number.isSafeInteger(p.cap) && p.cap >= 1000 && p.cap <= 10000000,
        "Invalid price cap.",
      );
      check(
        !p.provider ||
          (typeof p.provider === "string" &&
            /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p.provider) &&
            p.provider !== owner),
        "Invalid provider.",
      );
      Object.assign(d, {
        cap: p.cap,
        provider: p.provider || null,
        expires: Date.now() + 30 * 86400000,
        count: 0,
      });
    }
    if (key) d.jobs = {};
    d.key = key ? sign(key) : null;
    await save(path, d, etag);
    return { ...view(d), key };
  }
  check(
    d.key &&
      d.expires > Date.now() &&
      timingSafeEqual(Buffer.from(d.key), Buffer.from(sign(auth))),
    "Invalid or expired inference key.",
  );
  const inspect = async (job) => {
    check(
      typeof job === "string" && /^\d{13}[a-f0-9]{48}$/.test(job),
      "Invalid job.",
    );
    const [j] = await read(slot(job));
    check(
      j.endpoint === id && j.buyer === d.owner && j.kind === "classification",
      "Job outside this endpoint.",
    );
    if (j.status === "Pending") {
      await run({ action: "status", id: job }, d.owner, id);
      Object.assign(j, (await read(slot(job)))[0]);
    }
    const state =
      j.status === "Requested" && j.expires < Date.now() ? "Expired" : j.status;
    return {
      job,
      state,
      model: "mobilenet",
      provider: j.provider,
      microUSDC: j.amount,
      expires: j.expires,
      inputHash: j.inputHash,
      ...(state === "Paid"
        ? { predictions: j.labels, receipt: j.receipt, transaction: j.tx?.pay }
        : {}),
    };
  };
  if (p.action === "modelResult") return inspect(p.job);
  check(
    p.action === "modelPredict" &&
      typeof p.requestId === "string" &&
      /^[a-zA-Z0-9_-]{8,80}$/.test(p.requestId),
    "Supply a unique requestId (8 to 80 letters, numbers, _ or -).",
  );
  const hash = digest(parseImage(p.image, check));
  const old = d.jobs?.[p.requestId];
  if (Object.hasOwn(d.jobs || {}, p.requestId)) {
    check(old.hash === hash, "Request ID reused with a different image.");
    return inspect(old.id);
  }
  if (d.last) {
    const last = await inspect(d.last.id);
    check(
      ["Expired", "Cancelled", "Paid"].includes(last.state),
      "Finish the previous job before submitting another image.",
    );
  }
  check(d.count < 100, "Rotate the key to start a new 100-job allowance.");
  const offer = (await offers()).find(
    (o) =>
      o.provider !== d.owner &&
      o.amount <= d.cap &&
      (!d.provider || d.provider === o.provider),
  );
  check(offer, "No available GPU provider within your price cap. Try later.");
  const previous = d.last;
  d.last = { id: offer.id, hash };
  d.jobs = { ...d.jobs, [p.requestId]: d.last };
  d.count++;
  await save(path, d, etag);
  try {
    await run(
      {
        action: "aiRequest",
        id: offer.id,
        image: p.image,
        amount: offer.amount,
      },
      d.owner,
      id,
    );
  } catch (e) {
    // Release this reservation only if no matching job was committed.
    const [live, version] = await read(path);
    const [j] = await read(slot(offer.id));
    if (j.endpoint !== id && live.jobs?.[p.requestId]?.id === offer.id) {
      delete live.jobs[p.requestId];
      live.last = previous;
      live.count = Math.max(0, live.count - 1);
      await save(path, live, version);
      throw e;
    }
  }
  return inspect(offer.id);
}
