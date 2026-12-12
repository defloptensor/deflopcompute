import {chromium} from 'playwright'
import fs from 'node:fs'
const b=await chromium.launch({channel:'chrome'})
const p=await b.newPage({viewport:{width:1500,height:500}})
const src=(path,mime)=>'data:'+mime+';base64,'+fs.readFileSync(path).toString('base64')
await p.setContent(`<style>@font-face{font-family:Space;src:url(${src('public/space-grotesk.woff2','font/woff2')});font-weight:300 700}body{margin:0;background:#0d1117;color:#f6f5f1}main{width:1500px;height:500px;display:flex;align-items:center;justify-content:center;flex-direction:row-reverse;gap:0;padding-left:155px;box-sizing:border-box}main>img{margin-top:-66px}article{margin:0}header{display:flex;gap:16px;align-items:center;font:700 44px Space;letter-spacing:-2px}h1{font:700 71px/1.05 Space;letter-spacing:-4px;margin:20px 0 0}span{color:#ff601c}</style><main><article><header><img width=57 src="${src('public/deflop.svg','image/svg+xml')}">deFLOP</header><h1>Buy compute<span>.</span><br>Not computers<span>.</span></h1></article><img width=700 src="${src('../docs/images/overview-dark.png','image/png')}"></main>`)
await p.evaluate(()=>document.fonts.ready)
console.log(await p.locator('article').boundingBox())
await p.screenshot({path:'../../deflop-social/banner-mobile.png'})
await p.setViewportSize({width:390,height:190})
await p.setContent(`<style>body{margin:0;background:black}img{display:block;width:100%}img+img{width:88px;border:4px solid black;border-radius:50%;position:absolute;left:12px;top:76px}</style><img src="${src('../../deflop-social/banner-mobile.png','image/png')}"><img src="${src('../../deflop-social/pfp.png','image/png')}">`)
await p.screenshot({path:'../../deflop-social/mobile-preview.png'})
await b.close()
