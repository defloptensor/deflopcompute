<p align="center"><img src="market/public/deflop.svg" width="88" alt="deFLOP GPU logo"></p>

# deFLOP Tensor

**Decentralized floating-point operations**

Run tensor workloads in your browser or pair with another GPU owner. For paid jobs, the provider sets a price per trillion matrix operations. The buyer can review a CPU comparison and a signed receipt before approving a USDC payment on Solana mainnet.

[Compute market](https://deflop-market.vercel.app/#market) · [Job Explorer](https://deflop-market.vercel.app/#jobs) · [Remote jobs](https://deflop-market.vercel.app/#providers) · [Documentation](https://deflop-market.vercel.app/#guide) · [X](https://x.com/defloptensor)

## What this repository builds

The [marketplace](market/) implements browser compute, job pricing, wallet pairing, result checks, signed receipts and Solana payments. The hosted application uses TensorFlow.js in the browser. Its remote job API uses a JavaScript CPU reference. It does not run the upstream Go server.

The separate [local Python worker](market/worker.py) uses [reFLOP 0.8.2](https://pypi.org/project/reflop/0.8.2/) for paired PyTorch devices. The initial import included that project’s full source tree. We now install the published client as a dependency. The original import remains in Git history.

## Compute Network

[Open the public GPU marketplace](https://deflop.live/#network). The first supported AI workload is MobileNet v1 image classification. Browser providers choose a price per image. Buyers see the lowest available quote first and can choose another provider before submitting. The marketplace requires a separate buyer and provider.

1. Connect a Solana wallet and sign in. Providers open **Offer your GPU** to test WebGL and publish one 30-minute slot. Wallet, price and stake tier are public.
2. Buyers choose a non-sensitive picture and confirm the provider and price. The browser sends a 224 × 224 center crop. Both the service and provider can see the JPEG. The service requests one-day storage for the input. Providers can save copies.
3. Providers keep the tab open, refresh remote jobs, run the classification within 15 minutes and sign their predictions. The service re-runs the model on CPU and checks all five labels and scores. This checks model agreement only. It cannot establish real-world accuracy or hardware identity.
4. Buyers review the signed receipt and pay with USDC or swap deFLOP to USDC through Jupiter. The provider gets the net payment directly. After finalization, refresh the job to unlock the predictions. A buyer can decline to pay and no earnings are guaranteed.

A 0.01 USDC payment sends 0.0095 to the provider and 0.00025 each to the treasury and buyback reserve. Network and token account costs are separate. The public totals count finalized classification payments recorded by the service. No external orders or paid jobs are seeded.

From `market/`, run `node hosted/check-network.mjs` to test the production handler with synthetic inputs, ephemeral signing keys, in-memory storage and simulated Solana responses. Model attribution is in [model notices](market/hosted/model-notices.txt).

## Compute Swarm

Open **Compute Swarm** and choose 2–8 non-sensitive images. The free baseline runs the 224 × 224 crops sequentially in this browser. Sign in and select **Find providers** to review one offer per image, sorted by price and limited to distinct provider wallets. The batch limit covers job prices only. Each provider can see and keep its crop.

**Dispatch batch** requests all slots concurrently. Providers run and sign independently. Requests can expire, and a competing reservation can take a slot. Review each verified job separately before paying. The service compares all five predictions to MobileNet on CPU. After payment the browser checks each downloaded output hash and provider signature. Exported JSON preserves the input order and labels incomplete batches. This browser saves the most recent batch’s assignments and input hashes per wallet without saving the photos. Earlier jobs remain in Remote jobs.

Swarm timing spans the earliest server request to the last successful model check, including provider waits. The local baseline includes model startup. Their ratio describes this batch only. Separate wallets do not establish physical GPU independence.

Run `node hosted/build.mjs && node hosted/check-network.mjs --swarm` from `market/` with Chrome installed. The integration test uses two browser workers, temporary keys, in-memory storage and simulated Solana settlement.

## Try a free job

You can complete this walkthrough without a wallet.

1. Open **Compute market** and select Browser GPU or Browser CPU.
2. Choose **Two-layer ReLU**, a matrix size of 512, 50 iterations and seed 42.
3. Select **Run job**. In Job Explorer, inspect the elapsed time, reference error and output hash.
4. Download the signed receipt and float32 tensor. Compare the file’s SHA-256 digest with the hash in the signed payload.

Browser jobs stay in that browser profile. **Local run archive** contains historical summaries. **Public benchmarks** include downloadable example outputs. Sign in separately to see private remote jobs associated with your wallet.

## How private tensor jobs work

| Stage | Provider | Buyer |
| --- | --- | --- |
| Pair | Sign in, set a USDC rate and share a single-use invitation privately. | Sign in with a separate wallet and redeem the invitation. |
| Quote | Review the requested parameters and decide whether to run the job. | Select the workload, size, iteration count, seed and spending cap. |
| Execute | Run the fixed operation on a compatible browser GPU or a connected Modal account. | Inspect the server’s CPU comparison and signed receipt. |
| Settle | Receive USDC if the buyer approves payment. | Review the wallet transaction. Download the full result after payment verification. |

The guest selects a supported operation. The interface provides no shell or arbitrary program upload. Pairing uses invitations, so a buyer needs a provider to accept the request.

**Provider risk.** The hosted flow uses payment after execution. A buyer can decline payment. Modal charges the connected account separately, even if the buyer declines. The [escrow program source](market/escrow) is separate from this hosted flow.

## Workloads and pricing

Remote jobs support square matrices of size 128, 256 or 512 and iteration counts of 1, 10, 50 or 100. Billing counts matrix multiplication work. It excludes activation functions, softmax, data transfers and verification.

| Operation | Matrix products per iteration | Counted FLOPs per iteration |
| --- | ---: | ---: |
| Matrix multiplication | 1 | 2n³ |
| Two-layer ReLU | 2 | 4n³ |
| Attention with softmax | 2 | 4n³ |

For example, 50 iterations of two-layer ReLU at size 512 count as 26,843,545,600 FLOPs. At 0.10 USDC per trillion operations, the job quote rounds up to **0.002685 USDC**. This example excludes network fees and any token account creation costs.

## What verification covers

The [remote service](market/hosted/exchange.mjs) computes a CPU reference and checks each output element against the following tolerance.

```text
abs(output - reference) <= 0.0001 + 0.001 × abs(reference)
```

A passing result receives an Ed25519 signature over the receipt payload. The payload includes the SHA-256 digest of the output. Verify the signature against a trusted signer key and compare the downloaded bytes with that digest. Browser jobs use a browser-held signing key. Hosted remote jobs use a service signing key.

The comparison checks numerical agreement. The receipt cannot independently establish which hardware ran the job, how many iterations ran or how long execution took.

## Run locally

Use Node.js 24, Python 3.12 and uv. From the repository root, run

```sh
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r market/requirements.txt
cd market
npm ci
npm start
```

Open [localhost on port 8842](http://127.0.0.1:8842/). The local server is for a single trusted machine. Keep it on loopback and keep `market/private/` out of version control. See the [local setup and test guide](market/README.md) for worker configuration and escrow tests.

## Build the hosted application

From the repository root, run

```sh
cd market
npm ci
node hosted/verify-benchmarks.mjs
npm run build
node hosted/build.mjs
node hosted/backend.mjs
```

The build writes the static app and API functions to `market/hosted/deflop-market/`. Link this generated directory to your Vercel project. Configure a private Vercel Blob store and set the following server-side environment variables.

| Variable | Purpose |
| --- | --- |
| `BLOB_READ_WRITE_TOKEN` | Allows the API to read and persist private jobs and outputs. |
| `DEFLOP_SECRET` | Random secret of at least 48 characters for service authentication and receipt signing. Keep it stable across deployments. |

To check the deployed explorer in Chrome, run the following from `market/`. Replace the URL to test another deployment.

```sh
node hosted/check-jobs.mjs https://deflop-market.vercel.app/
```

## Source map

| Component | Implementation |
| --- | --- |
| Marketplace UI | [Layout](market/public/index.html) · [Browser client](market/client.js) |
| Browser execution | [WebGL and WebAssembly](market/hosted/compute.js) · [Local storage](market/hosted/browser.js) |
| Remote marketplace | [Wallet and pairing UI](market/hosted/remote.js) · [Job API](market/hosted/exchange.mjs) |
| Cloud compute | [Modal GPU worker](market/hosted/gpu.py) |
| Local runtime | [Server](market/server.mjs) · [Python worker](market/worker.py) |

## Attribution and license

The local integration and the eight diagrams in [docs/images](docs/images/) derive from [reFLOP 0.8.2](https://github.com/reflopai/reflop/tree/08ce9a66dcb6813c773c08b08f769e2ef31dc0d9). See the [upstream README](https://github.com/reflopai/reflop/blob/08ce9a66dcb6813c773c08b08f769e2ef31dc0d9/README.md), [Apache 2.0 license](LICENSE) and [notices](NOTICE).

### Model Hosting

Run the hosted build locally from `market` with Node 24 after installing dependencies.

```sh
node hosted/build.mjs
node hosted/local-hosting.mjs
```

Open [Model Hosting](http://127.0.0.1:8936/#hosting). This loopback server uses an isolated SQLite store and signing secret in `market/private`. It has a separate provider pool from the public site. Solana transactions still use mainnet and require wallet approval.

1. Connect a buyer wallet and sign in. Choose a maximum USDC price per image and optionally pin a provider. Create an endpoint and store the key on your server.
2. With another wallet, expand **Host MobileNet on your GPU** and start a session. Keep that tab open. Providers review the request, run WebGL inference and sign the result. Relisting ends after five paid jobs, 30 minutes or a closed slot. An already published slot remains available until it is taken, cancelled or expires.
3. Copy the Developer quickstart. POST JSON to the endpoint using a bearer key. Use action `predict`, a unique `requestId` and a 224 × 224 JPEG data URL under 120 KB. The service and selected provider receive the image.
4. Poll with action `result` and the returned `job`. At Review, use **Open latest job** to approve payment. A finalized payment releases predictions, the receipt and the transaction signature. A key cannot spend funds. Buyers can decline payment.
5. Keys expire after 30 days. Each key can create up to 100 jobs with one outstanding request at a time. Reuse the request ID to recover an existing job. Rotation invalidates the previous key and resets the request ID history. The endpoint remains associated with the same wallet and past jobs.

Only the bundled MobileNet model is supported. The provider can see the image. Avoid sensitive data. Test with `node hosted/check-network.mjs --hosting --hosting-ui` for isolated integration tests, or `node hosted/check-hosting-http.mjs` against the running local server for an unsigned-payment test using temporary wallets.

### Tensor Streaming

Build and run from market with `node hosted/build.mjs && node hosted/local-hosting.mjs`.
Open [Tensor Streaming](http://127.0.0.1:8936/#streaming). Set DEFLOP_LOCAL_PORT to use another port.

The free CPU endpoint accepts integer matrices X and W and a bias vector b. It emits
one row of max(0, XW + b) at a time. All axes are 1–128 and values must be integers
from −127 through 127. Each output fits exactly in a JavaScript number. The browser
recomputes each row before displaying it. The optional JSON upload goes to the server.

```js
import { verifiedRows, hostedBatch } from "./hosted/stream-client.mjs";
const url = "http://127.0.0.1:8936/api/exchange";
const data = {inputs:[[1,2],[3,4]], weights:[[2,1],[1,-2]], bias:[0,1]};
for await (const row of verifiedRows(url, data)) console.log(row);
```

For paid MobileNet inference, use the Model Hosting URL and Bearer key on a trusted
server. Pass an ordered array of JPEG data URLs and a persistent batch ID.

```js
for await (const event of hostedBatch(modelURL, process.env.DEFLOP_KEY, batchId, images)) {
  if (event.type === "output") console.log(event.job, event.predictions, event.batchMicroUSDC);
  else console.log(event.job, event.state);
}
```

Each image is a separate signed and CPU-checked provider job. The application receives
status frames while waiting, then predictions only after wallet approval and finality.
POST JSON with action "stream" and either requestId plus image, or job for an existing
job. Responses are newline-delimited JSON. A status with resume=true ends the connection.
At Review approve the individual job through Remote jobs. For Requested or Pending,
wait before reconnecting. Rerun the same batch to continue, deduplicating outputs by job.
Expired or cancelled jobs need a new request ID. Keep the same active key while resuming.
Settlement totals are USDC-equivalent quotes for finalized jobs in this batch, excluding
network fees. Stopping the reader does not cancel submitted work or reverse payments.
The API key cannot authorize a transfer.

Run `node hosted/check-streaming.mjs`, `node hosted/check-network.mjs --hosting`
(mocked settlement), and `node hosted/check-hosting-http.mjs` (local server and Chrome).

### GPU Fault Recovery

Open [GPU Fault Recovery](https://deflop.live/#recovery) in Tensor Pipeline. Browser GPU failures retry on the local CPU. Completed stages remain in memory. Enable device checkpoints before running to save the latest graph, input, verified Float32 outputs and job references in IndexedDB. Each origin has one local slot and one per signed-in buyer. Data is not encrypted at rest. Use a trusted browser, delete sensitive checkpoints afterwards and avoid concurrent runs in the same profile.

After a reload choose the original profile and restore. The app checks hashes, dependencies, CPU references and remote payment records before reusing results. Resume explicitly to dispatch unfinished work. A checkpoint is a stage boundary, not an instruction-level GPU snapshot.

For a stalled remote job, pair a second provider and select **Find backup**, or choose a local device. Moving a stage requires confirmation and cancellation of the unfinished request. Payment review and settled jobs cannot be moved. Waiting time alone does not establish a disconnection. The browser checks pending requests every 30 seconds while visible. Export the receipt to inspect reassignment history and per-provider earnings.

From `market/`, build with `node hosted/build.mjs`, then run `node hosted/check-network.mjs --pipeline` for the isolated paired-provider integration test with mocked RPC and storage. Run `node hosted/check-recovery.mjs https://deflop.live` to interrupt a worker in a temporary browser profile, restore after reload and check deletion. This test uses local tensors and no wallet.
