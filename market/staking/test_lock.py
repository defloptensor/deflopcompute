from solders.litesvm import LiteSVM
from solders.keypair import Keypair
from solders.pubkey import Pubkey
from solders.account import Account
from solders.transaction import Transaction
from solders.instruction import Instruction, AccountMeta as M
from solders.transaction_metadata import FailedTransactionMetadata
from solders.clock import Clock
s=LiteSVM().with_default_programs()
k=Keypair()
w=k.pubkey()
mint=Pubkey.from_string('krBNmCgWwbp679ppanisgdbnDTLWZLJ68uEoB2ifLop')
token=Pubkey.from_string('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
pid=Pubkey.from_string('CjkVGbzXLDfNdNiXKmf5fJapVY27Db2T6j2NWmLHUkfR')
s.add_program_from_file(pid,'private/deflop_lock.so')
def ata(owner):
 return Pubkey.find_program_address([bytes(owner),bytes(token),bytes(mint)],Pubkey.from_string('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'))[0]
state=Pubkey.find_program_address([b'provider',bytes(w)],pid)[0]
s.airdrop(w,10**9)
bad=Keypair()
s.airdrop(bad.pubkey(),10**9)
for owner,n in [(w,1000),(state,0)]:
 s.set_account(ata(owner),Account(3000000,bytes(mint)+bytes(owner)+n.to_bytes(8,'little')+bytes(36)+bytes([1])+bytes(56),token))
def tx(op,n=0,fail=False,key=k,dest=ata(w)):
 ix=Instruction(pid,bytes([op])+n.to_bytes(8,'little'),[M(key.pubkey(),True,True),M(state,False,True),M(ata(state),False,True),M(dest,False,True),M(token,False,False),M(Pubkey.default(),False,False)])
 r=s.send_transaction(Transaction.new_signed_with_payer([ix],key.pubkey(),[key],s.latest_blockhash()))
 assert isinstance(r,FailedTransactionMetadata)==fail,r
 s.expire_blockhash()
def clock(n): s.set_clock(Clock(1,0,0,0,n))
clock(100)
tx(0,1001,True)
tx(0,300);tx(0,700)
tx(2,fail=True);tx(1,key=bad,fail=True);tx(1)
tx(0,1,True);tx(1,fail=True)
clock(604899);tx(2,fail=True)
clock(604900);tx(2,dest=ata(state),fail=True);tx(2)
tx(2,fail=True)
assert int.from_bytes(s.get_account(ata(w)).data[64:72],'little')==1000
print('Cooldown, owner, destination, excess, replay and withdrawal tests passed')
