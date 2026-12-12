import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import nacl from 'tweetnacl'
import bs58 from 'bs58'

// Public key of the isolated browser used for these three fixtures only.
const key = '6dhHAr5A1f4NxAoyfdkEQb563tu5PzabUtHBg71oLG9X'
for (const op of ['mm', 'attention', 'mlp']) {
  const read = ext => readFileSync(new URL('./examples/' + op + ext, import.meta.url))
  const receipt = JSON.parse(read('.json'))
  assert.equal(receipt.signer, key)
  assert.ok(nacl.sign.detached.verify(Buffer.from(receipt.payload),
    bs58.decode(receipt.signature), bs58.decode(key)), op + ' signature mismatch')
  const job = JSON.parse(receipt.payload)
  assert.equal(job.op, op)
  assert.equal(job.amount, 0)
  assert.equal(job.inputHash, null)
  const output = read('.f32')
  assert.equal(output.length, 4 * job.n ** 2)
  assert.equal(createHash('sha256').update(output).digest('hex'), job.result.sha256)
  for (let i = 0; i < output.length; i += 4) assert.ok(Number.isFinite(output.readFloatLE(i)))
  console.log(op, 'signature and tensor verified')
}
