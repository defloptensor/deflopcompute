from solders.litesvm import LiteSVM
from solders.keypair import Keypair
from solders.pubkey import Pubkey
from solders.account import Account
from solders.transaction import VersionedTransaction
from solders.transaction_metadata import FailedTransactionMetadata
import json, subprocess, base64
s=LiteSVM().with_default_programs()
key=Keypair()
buyer=key.pubkey()
provider=Keypair().pubkey()
mint=Pubkey.from_string("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")
token=Pubkey.from_string("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")
pid=Pubkey.from_string('5Jv6GvnLTKymZNvK53g2neu4XgERwP2XpiGnTsiRYfTB')
s.add_program_from_file(pid,'private/reflop_escrow.so')
s.add_program_from_file(Pubkey.from_string("Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH"),"private/memo.so")
s.airdrop(buyer,1000000000)
def ata(owner):
    return Pubkey.find_program_address([bytes(owner),bytes(token),bytes(mint)],Pubkey.from_string('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'))[0]
def amount(owner):return int.from_bytes(s.get_account(ata(owner)).data[64:72],'little')
s.set_account(mint,Account(3000000,bytes(36)+(1000000).to_bytes(8,'little')+bytes([6,1])+bytes(36),token))
s.set_account(ata(buyer),Account(3000000,bytes(mint)+bytes(buyer)+(1000000).to_bytes(8,'little')+bytes(36)+bytes([1])+bytes(56),token))
def send(action,i,fail=False):
    job=dict(id=('%02x'%i)*32,buyer=str(buyer),provider=str(provider),amount=1000)
    js="import {build} from './chain.mjs';console.log(await build("+json.dumps(job)+",'"+action+"',{blockhash:'"+str(s.latest_blockhash())+"',lastValidBlockHeight:123}))"
    wire=subprocess.check_output(['node','--input-type=module','-e',js])
    msg=VersionedTransaction.from_bytes(base64.b64decode(wire)).message
    tx=VersionedTransaction(msg,[key])
    r=s.send_transaction(tx)
    assert isinstance(r,FailedTransactionMetadata)==fail,r
    print(action,'rejected as expected' if fail else 'ok')
    s.expire_blockhash()
send('pay',0)
assert amount(provider)==1000
send('fund',1)
send('refund',1,True)
send('release',1)
send('release',1,True)
send('fund',2)
clock=s.get_clock()
clock.unix_timestamp+=1801
s.set_clock(clock)
send('release',2,True)
send('refund',2)
assert amount(provider)==2000 and amount(buyer)==998000
