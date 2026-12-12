import {chromium} from 'playwright'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
const b=await chromium.launch({channel:'chrome'})
const size={width:1600,height:900},p=await b.newPage({viewport:size,recordVideo:{dir:'/tmp/dfvideo',size}})
const wait=t=>p.waitForTimeout(t)
p.setDefaultTimeout(10000)
try{
await p.goto('https://deflop-market.vercel.app/')
await p.waitForSelector('#devices button')
await p.evaluate(async()=>{await document.fonts.ready
const style=document.createElement('style')
style.textContent='html{scroll-behavior:smooth}#mouseTip{position:fixed;z-index:99999;pointer-events:none;left:0;top:0;transition:transform .55s ease;filter:drop-shadow(0 2px 3px #000)}#note{position:fixed;bottom:17px;left:50%;transform:translateX(-50%);background:#16191cfa;color:white;white-space:nowrap;z-index:998;pointer-events:none;border:1px solid #565656;border-left:4px solid #ff601c;padding:11px 22px;font:500 23px Space;border-radius:7px}'
document.head.append(style)
document.body.insertAdjacentHTML('beforeend','<div id="note"></div><div id="mouseTip" style="transform:translate(1140px,520px)"><svg width="27" height="32"><path d="M2 2L3 26L10 20L15 30L20 27L15 17L25 17Z" fill="white" stroke="black" stroke-width="1.6"/></svg></div>')})
const note=t=>p.evaluate(t=>document.querySelector('#note').textContent=t,t)
async function move(sel){const r=await p.locator(sel).first().boundingBox()
const x=r.x+r.width*.65,y=r.y+r.height*.53
console.log(sel,Math.round(y))
await p.evaluate(([x,y])=>document.querySelector('#mouseTip').style.transform='translate('+x+'px,'+y+'px)',[x,y]);await wait(650);await p.mouse.move(x,y)}
async function click(s){await move(s);await p.mouse.click(...await p.evaluate(()=>{let r=document.querySelector('#mouseTip').getBoundingClientRect();return [r.x,r.y]}));await wait(1000)}
async function scroll(s,offset=95){await p.evaluate(([s,o])=>window.scrollBy(0,document.querySelector(s).getBoundingClientRect().top-o),[s,offset]);await wait(1100)}
await note('This walkthrough runs a free tensor job on an Apple M5 GPU.')
await wait(3500)
await scroll('#devices',190)
await note('The browser detects two devices. I’ll use the GPU through WebGL 2.')
await wait(1600)
await click('#devices button')
await scroll('#form')
await note('I’ll choose a two-layer neural network with ReLU activation.')
await move('#op');await p.selectOption('#op','mlp');await wait(2600)
await note('The input is a 512 × 512 matrix. The seed lets me repeat the run.')
await move('#n');await wait(1200);await move('#seed');await wait(1800)
await note('I’ll run 50 iterations. This local job costs nothing.')
await move('#steps');await p.selectOption('#steps','50');await wait(1800)
await click('#submit')
await p.waitForFunction(()=>location.hash==='#jobs')
await p.waitForSelector('#receipt')
await wait(1400)
await note('The completed job appears under This browser in Job Explorer.')
await scroll('#history',165);await wait(2300)
await note('The receipt shows timing, CPU comparison error and the output hash.')
await scroll('#detail',90);await wait(3000)
console.log((await p.innerText('#detail')).slice(0,340))
await scroll('#receipt',475)
await note('I’ll download the signed receipt and the actual float32 result.')
const files=[]
for(const s of ['#receipt','#detail a']){
const dl=p.waitForEvent('download');await click(s);files.push(fs.readFileSync(await (await dl).path()));await wait(900)
}
if(createHash('sha256').update(files[1]).digest('hex')!==JSON.parse(JSON.parse(files[0]).payload).result.sha256)throw Error('hash')
await note('The downloaded tensor matches the SHA-256 hash in the receipt.')
await wait(3400)
await note('To share a GPU, open Remote jobs and sign in with Solana.')
await click('nav a[href="#providers"]')
await wait(2300)
await scroll('#listing',130)
await note('Providers can set a price and create an invitation for a guest.')
await wait(3800)
await note('This demo stops before wallet sign-in. No USDC changed hands.')
await wait(3200)
}finally{await p.close();console.log(await p.video().path());await b.close()}
