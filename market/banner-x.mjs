import {chromium} from 'playwright'
import fs from 'node:fs'
const b=await chromium.launch({channel:'chrome'})
const p=await b.newPage({viewport:{width:1500,height:500}})
const src=(path,mime)=>'data:'+mime+';base64,'+fs.readFileSync(path).toString('base64')
await p.setContent(`<style>@font-face{font-family:Space;src:url(${src('public/space-grotesk.woff2','font/woff2')});font-weight:300 700}body{margin:0;background:#0d1117;color:#f6f5f1}main{width:1500px;height:500px;display:flex;align-items:center;justify-content:center;gap:45px}article{margin:-166px 0 0 60px}header{display:flex;gap:16px;align-items:center;font:700 44px Space;letter-spacing:-2px}h1{font:700 69px/1.05 Space;letter-spacing:-4px;margin:20px 0 0}span{color:#ff601c}</style><main><article><header><img width=57 src="${src('public/deflop.svg','image/svg+xml')}">deFLOP</header><h1>Buy compute<span>.</span><br>Not computers<span>.</span></h1></article><img width=840 src="${src('../docs/images/overview-dark.png','image/png')}"></main>`)
await p.evaluate(()=>document.fonts.ready)
console.log(await p.locator('article').boundingBox())
await p.screenshot({path:'../../deflop-social/banner-x.png'})
await b.close()
