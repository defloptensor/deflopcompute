export async function* events(url, body, { key, signal } = {}) {
  const response = await fetch(url, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      ...(key ? { Authorization: "Bearer " + key } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok)
    throw Error((await response.json()).error || "Stream rejected");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let end;
      while ((end = buf.indexOf("\n")) >= 0) {
        const event = JSON.parse(buf.slice(0, end));
        buf = buf.slice(end + 1);
        if (event.type === "error") throw Error(event.error);
        yield event;
      }
    }
    if (buf) throw Error("Incomplete frame");
  } finally {
    await reader.cancel();
  }
}

export async function* verifiedRows(url, data, signal) {
  const { inputs, weights, bias } = data;
  let count = 0,
    started = false,
    complete = false;
  for await (const e of events(
    url,
    { ...data, action: "denseStream" },
    { signal },
  )) {
    if (complete) throw Error("Unexpected trailing data");
    if (
      !started &&
      e.type === "start" &&
      e.shape[0] === inputs.length &&
      e.shape[1] === bias.length
    ) {
      started = true;
      continue;
    }
    if (
      started &&
      e.type === "done" &&
      count === inputs.length &&
      e.rows === count
    ) {
      complete = true;
      continue;
    }
    if (
      !started ||
      e.type !== "row" ||
      e.index !== count ||
      !Array.isArray(e.values) ||
      e.values.length !== bias.length ||
      !inputs[count] ||
      !e.values.every(
        (v, c) =>
          v ===
          Math.max(
            0,
            inputs[count].reduce(
              (sum, x, k) => sum + x * weights[k][c],
              bias[c],
            ),
          ),
      )
    )
      throw Error("Verification failed at row " + count);
    count++;
    yield e;
  }
  if (!complete) throw Error("Incomplete tensor");
}

// Run on a trusted server. Reuse the same ordered images and batch ID on retry.
export async function* hostedBatch(url, key, batchId, images, signal) {
  if (
    !/^[a-zA-Z0-9_-]{8,60}$/.test(batchId) ||
    !Array.isArray(images) ||
    !images.length ||
    images.length > 100
  )
    throw Error("Invalid batch");
  let total = 0;
  const seen = new Set();
  for (const [index, image] of images.entries()) {
    let paid = false;
    for await (const e of events(
      url,
      { action: "stream", requestId: batchId + "_" + index, image },
      { key, signal },
    )) {
      if (e.type === "output") {
        if (
          e.state !== "Paid" ||
          !e.transaction ||
          seen.has(e.job) ||
          !Number.isSafeInteger(e.settledMicroUSDC) ||
          e.settledMicroUSDC !== e.microUSDC
        )
          throw Error("Invalid settlement");
        seen.add(e.job);
        total += e.settledMicroUSDC;
        paid = true;
      }
      yield { ...e, index, batchMicroUSDC: total };
      if (e.resume) return;
    }
    if (!paid) throw Error("Interrupted before settlement");
  }
}
