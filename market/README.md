# deFLOP local compute market

Local application built on reFLOP 08ce9a6. Open http://127.0.0.1:8842 with a Wallet Standard extension. Single operator, one active worker. Keep it on loopback. The device list, job history and free tensors are available to local processes. This is not a public multi-tenant service.

## Running

From the repository root, install uv and Node 24, then run

```sh
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python ./client/python torch solders==0.29.0 modal==1.7.0
cd market
npm ci
npm start
```

SOLANA_RPC optionally selects a different Solana mainnet HTTP endpoint. The service verifies the genesis hash. State, output tensors and the local Ed25519 receipt seed live in market/private. Keep this directory private and backed up. Jobs persist until manually archived. An interrupted execution is marked failed.

## Running compute

Use Market → New job for local execution. Optional uploads replace the first generated matrix with a square 128, 256, 512 or 1024 side-length float32 tensor. Uploads persist under private/ by hash. Remove file clears the selection only.

Use Provider settings → Connect a trusted host to redeem a TLS invitation for an existing reFLOP host. The pairing persists in the reFLOP client configuration. Only pair trusted hosts.

Use Provider settings → Connect Modal → Continue to Modal to authorize a 24-hour credential. Disconnect removes the local credential. Revoke tokens through Modal if needed. The ephemeral worker runs fixed PyTorch operations directly on Modal, independently of the reFLOP host path. Cloud jobs upload both matrices. Modal bills the connected account outside the USDC budget, including any billable startup time. Only run the server on a trusted single-user device. Any local process with access to localhost can request work. Never expose the server to the internet.

Workers run bounded seeded tensor workloads only. They compare the last output with the local PyTorch CPU reference and record kernel-loop wall time including host transfers. Only matrix multiplications are counted for billing. The output is little-endian float32. Verify the receipt's UTF-8 payload using its Base58 Ed25519 signature against the installation key pinned from README in the UI, then compare the file's SHA-256 with result.sha256. The operator is trusted for metering.

## Settlement

On Providers sign a per-device price in USDC per trillion matrix operations. Zero removes it. Use a separate buyer wallet on Market. Sign the request, then review the output hash and approve the exact USDC payment in Jobs. The client builds a v0 mainnet transfer using Circle USDC, the buyer's associated token account and a recipient ATA created if necessary. SOL is required for rent and fees. No protocol fee. Only finalized payments unlock the file. For pending transactions use Refresh confirmation. Inspect Explorer before retrying.

Direct mode is postpaid. A buyer can abandon a job, leaving the operator unpaid. The operator controls result delivery. Escrow is a separate unaudited Anchor build. Its funding, release and refund controls require an executable program on mainnet. It locks the quoted price and the buyer alone approves release before 30 minutes or refunds after expiry. The buyer can withhold approval. There is no independent adjudication or automatic settlement. Keep the service state to locate escrow jobs.

## Reproduce checks

From market with the Solana CLI, SBF toolchain and Python environment installed

```sh
mkdir -p -m 700 private
(cd escrow && cargo build-sbf --sbf-out-dir ../private)
solana program dump -u mainnet-beta Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH private/memo.so
npm test
node smoke.mjs
```

The browser smoke test requires Chrome and an unpriced CPU and Metal worker. The provider suite runs an isolated instance and simulates a payment from an unfunded ephemeral account. The LiteSVM suite uses synthetic USDC balances with the same mint address as mainnet. It sends no mainnet funds.

The program ID is 5Jv6GvnLTKymZNvK53g2neu4XgERwP2XpiGnTsiRYfTB. On the original install the matching program key is private/escrow.json. The default build-generated key does not match. Before a real deployment review the program and use an explicitly funded deployment authority with the matching program ID. Never publish private files.
