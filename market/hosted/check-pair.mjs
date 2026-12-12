import { chromium } from "playwright";
import nacl from 'tweetnacl'
import bs58 from 'bs58'
import assert from 'node:assert/strict'
const b=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
async function page(){
 const p=await b.newPage()
 p.setDefaultTimeout(30000)
 p.on('pageerror',e=>console.log(e.message))
 const key=nacl.sign.keyPair()
 await p.exposeFunction('testSign',bytes=>[...nacl.sign.detached(new Uint8Array(bytes),key.secretKey)])
 await p.addInitScript(({address,pk})=>{
 const chains=['solana:mainnet']
 const acc={address,publicKey:new Uint8Array(pk),chains,features:['solana:signMessage','solana:signTransaction']}
 const w={name:'Test signer',version:'1.0.0',chains,accounts:[],features:{
 'standard:connect':{connect:async()=>({accounts:[acc]})},
 'solana:signTransaction':{signTransaction:()=>{throw Error('Transactions disabled in test')}},
 'solana:signMessage':{signMessage:async({message})=>[{signature:new Uint8Array(await window.testSign([...message]))}]}
 }}
 window.addEventListener('wallet-standard:app-ready',e=>e.detail.register(w))
 },{pk:[...key.publicKey],address:bs58.encode(key.publicKey)})
 await p.goto('https://deflop-market.vercel.app/#providers')
 await p.click('#wallet');await p.click('#options button');await p.click('#login')
 await p.waitForFunction(()=>document.querySelector('#loginInfo').textContent.includes('Signed in'))
 await idle(p)
 return p
}
async function idle(p){
 await p.waitForFunction(()=>!document.getElementById('providers').hasAttribute('aria-busy'))
 const text=await p.innerText('#remoteInfo')
 if(text&&!text.startsWith('Copy'))throw Error(text)
}
try{
const [a,c]=await Promise.all([page(),page()])
await a.click('#offer');await idle(a)
await c.fill('#pin',await a.inputValue('#rcode'));await c.click('#redeem');await idle(c)
await c.selectOption('#rop','attention');await c.click('#request');await idle(c)
await a.click('#sync');await idle(a)
await a.getByText('Run on browser GPU',{exact:true}).click();await idle(a)
await c.click('#sync');await idle(c)
assert.match(await c.innerText('#orderInfo'),/CPU check passed/)
console.log('Browser pairing, GPU execution and verified receipt passed',await c.locator('#orderInfo button').allTextContents())
await c.evaluate(()=>location.hash='jobs')
await c.waitForSelector('#walletSummary a')
assert.match(await c.innerText('#walletSummary'),/Buyer.*attention/)
await c.click('#jobsLogin')
await idle(c)
assert.match(await c.innerText('#walletSummary'),/Buyer.*attention/)
console.log('Wallet history and refresh passed')
await c.setViewportSize({width:375,height:850})
console.log('viewport',await c.evaluate(()=>document.documentElement.scrollWidth))
}finally{await b.close()}
