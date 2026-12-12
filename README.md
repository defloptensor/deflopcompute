# deFLOP Tensor

A GPU compute marketplace for tensor operations with wallet-approved USDC payments on Solana. [Open the app](https://deflop-market.vercel.app/).

![Remote GPU overview](docs/images/overview-dark.png)

## Start here

- [Local setup](market/README.md) covers the single-user server and Python workers.
- [Browser compute](market/hosted/compute.js) runs workloads with WebGL and WebAssembly.
- [Remote jobs](market/hosted/exchange.mjs) handles wallet sessions, pairing, results and payment verification.
- [Modal integration](market/hosted/gpu.py) runs cloud workloads using a connected account. Cloud billing is separate from USDC payments.

## Build the hosted app

Use Node.js 24 from the repository root.

```sh
cd market
npm ci
npm run build
node hosted/build.mjs
node hosted/backend.mjs
```

The generated Vercel project is in `market/hosted/deflop-market`. Link it to your own project before deploying. Configure private Vercel Blob storage and a strong random server-side `DEFLOP_SECRET`. Keep credentials outside Git.

## Verification and payments

Browser jobs are free. In the hosted remote flow, a buyer reviews a result before authorizing a USDC payment. Providers may run a job without receiving payment. Signed receipts authenticate recorded results but do not independently prove the hardware or time used. The escrow source in this repository does not establish a deployed escrow service.

## Attribution

Based on [reFLOP 0.8.2](https://github.com/reflopai/reflop/tree/08ce9a66dcb6813c773c08b08f769e2ef31dc0d9). The marketplace additions live under `market/`. See the [upstream documentation](UPSTREAM.md), [Apache 2.0 license](LICENSE) and [notices](NOTICE).
