use anchor_lang::prelude::*;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, Transfer};
declare_id!("5Jv6GvnLTKymZNvK53g2neu4XgERwP2XpiGnTsiRYfTB");
const USDC: Pubkey = pubkey!("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
#[program]
pub mod reflop_escrow {
    use super::*;
    pub fn fund(ctx: Context<Fund>, job: [u8; 32], provider: Pubkey, amount: u64) -> Result<()> {
        require!(
            amount > 0 && provider != ctx.accounts.buyer.key() && provider != Pubkey::default(),
            Fault::Invalid
        );
        let a = ctx.accounts;
        a.order.set_inner(Order {
            buyer: a.buyer.key(),
            provider,
            job,
            amount,
            expiry: Clock::get()?.unix_timestamp + 1800,
            bump: ctx.bumps.order,
        });
        token::transfer(
            CpiContext::new(
                a.token_program.to_account_info(),
                Transfer {
                    from: a.source.to_account_info(),
                    to: a.vault.to_account_info(),
                    authority: a.buyer.to_account_info(),
                },
            ),
            amount,
        )
    }
    pub fn finish(ctx: Context<Finish>, refund: bool) -> Result<()> {
        let a = ctx.accounts;
        let o = &a.order;
        let expired = Clock::get()?.unix_timestamp >= o.expiry;
        require!(expired == refund, Fault::WrongTime);
        require_keys_eq!(
            a.destination.owner,
            if refund { o.buyer } else { o.provider }
        );
        let seeds: &[&[u8]] = &[b"order", o.buyer.as_ref(), &o.job, &[o.bump]];
        let signer = &[seeds];
        let program = a.token_program.to_account_info();
        token::transfer(
            CpiContext::new_with_signer(
                program.clone(),
                Transfer {
                    from: a.vault.to_account_info(),
                    to: a.destination.to_account_info(),
                    authority: o.to_account_info(),
                },
                signer,
            ),
            a.vault.amount,
        )?;
        token::close_account(CpiContext::new_with_signer(
            program,
            CloseAccount {
                account: a.vault.to_account_info(),
                destination: a.buyer.to_account_info(),
                authority: o.to_account_info(),
            },
            signer,
        ))
    }
}
#[account]
pub struct Order {
    pub buyer: Pubkey,
    pub provider: Pubkey,
    pub job: [u8; 32],
    pub amount: u64,
    pub expiry: i64,
    pub bump: u8,
}
#[derive(Accounts)]
#[instruction(job:[u8;32])]
pub struct Fund<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(address=USDC)]
    pub mint: Account<'info, Mint>,
    #[account(mut,token::mint=mint,token::authority=buyer)]
    pub source: Account<'info, TokenAccount>,
    #[account(init,payer=buyer,space=121,seeds=[b"order",buyer.key().as_ref(),&job],bump)]
    pub order: Account<'info, Order>,
    #[account(init,payer=buyer,seeds=[b"vault",order.key().as_ref()],bump,token::mint=mint,token::authority=order)]
    pub vault: Account<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}
#[derive(Accounts)]
pub struct Finish<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(mut,close=buyer,has_one=buyer,seeds=[b"order",buyer.key().as_ref(),&order.job],bump=order.bump)]
    pub order: Account<'info, Order>,
    #[account(mut,seeds=[b"vault",order.key().as_ref()],bump,token::authority=order)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut,constraint=destination.mint==USDC)]
    pub destination: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}
#[error_code]
pub enum Fault {
    Invalid,
    WrongTime,
}
