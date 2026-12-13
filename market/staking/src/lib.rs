#![allow(unexpected_cfgs, deprecated)]
use solana_program::{
    account_info::AccountInfo,
    clock::Clock,
    entrypoint,
    entrypoint::ProgramResult,
    instruction::{AccountMeta, Instruction},
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    pubkey,
    pubkey::Pubkey,
    rent::Rent,
    system_instruction as sys, system_program,
    sysvar::Sysvar,
};
entrypoint!(process);
const MINT: Pubkey = pubkey!("krBNmCgWwbp679ppanisgdbnDTLWZLJ68uEoB2ifLop");
const TOKEN: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA: Pubkey = pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const WEEK: i64 = 604800;
fn require(v: bool) -> ProgramResult {
    if v {
        Ok(())
    } else {
        Err(ProgramError::InvalidArgument)
    }
}
fn process(pid: &Pubkey, acc: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [who, state, vault, user, token, system] = acc else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let (key, bump) = Pubkey::find_program_address(&[b"provider", who.key.as_ref()], pid);
    require(
        who.is_signer
            && *state.key == key
            && token.key == &TOKEN
            && system.key == &system_program::id()
            && data.len() == 9,
    )?;
    let seeds: &[&[u8]] = &[b"provider", who.key.as_ref(), &[bump]];
    for (account, owner) in [(vault, state.key), (user, who.key)] {
        require(
            *account.key
                == Pubkey::find_program_address(
                    &[owner.as_ref(), TOKEN.as_ref(), MINT.as_ref()],
                    &ATA,
                )
                .0
                && account.owner == &TOKEN,
        )?;
        let d = account.try_borrow_data()?;
        require(
            d.len() == 165
                && d[..32] == MINT.to_bytes()
                && d[32..64] == owner.to_bytes()
                && d[108] == 1,
        )?;
    }
    let op = data[0];
    let amount = u64::from_le_bytes(data[1..].try_into().unwrap());
    let now = Clock::get()?.unix_timestamp;
    if state.owner == system.key && op == 0 {
        let rent = Rent::get()?
            .minimum_balance(16)
            .saturating_sub(state.lamports());
        if rent > 0 {
            invoke(
                &sys::transfer(who.key, state.key, rent),
                &[who.clone(), state.clone(), system.clone()],
            )?;
        }
        for ix in [sys::allocate(state.key, 16), sys::assign(state.key, pid)] {
            invoke_signed(&ix, &[state.clone(), system.clone()], &[seeds])?;
        }
    }
    require(state.owner == pid && state.data_len() == 16)?;
    let mut d = state.try_borrow_mut_data()?;
    let balance = u64::from_le_bytes(d[..8].try_into().unwrap());
    let unlock = i64::from_le_bytes(d[8..].try_into().unwrap());
    let (src, dst, auth, n) = match op {
        0 => {
            require(amount > 0 && unlock == 0)?;
            d[..8].copy_from_slice(
                &balance
                    .checked_add(amount)
                    .ok_or(ProgramError::InvalidArgument)?
                    .to_le_bytes(),
            );
            (user, vault, who, amount)
        }
        1 => {
            require(unlock == 0 && balance > 0 && amount == 0)?;
            d[8..].copy_from_slice(&(now + WEEK).to_le_bytes());
            return Ok(());
        }
        2 => {
            require(unlock > 0 && now >= unlock && amount == 0 && balance > 0)?;
            d.fill(0);
            (
                vault,
                user,
                state,
                u64::from_le_bytes(vault.try_borrow_data()?[64..72].try_into().unwrap()),
            )
        }
        _ => return Err(ProgramError::InvalidInstructionData),
    };
    drop(d);
    let ix = Instruction {
        program_id: TOKEN,
        accounts: vec![
            AccountMeta::new(*src.key, false),
            AccountMeta::new(*dst.key, false),
            AccountMeta::new_readonly(*auth.key, true),
        ],
        data: [&[3u8][..], &n.to_le_bytes()].concat(),
    };
    invoke_signed(
        &ix,
        &[src.clone(), dst.clone(), auth.clone(), token.clone()],
        &[seeds],
    )
}
