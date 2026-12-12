import {chromium} from 'playwright'
import fs from 'node:fs'
const b=await chromium.launch({channel:'chrome'})
const p=await b.newPage({viewport:{width:1500,height:500}})
const src=(path,mime)=>'data:'+mime+';base64,'+fs.readFileSync(path).toString('base64')
await p.setContent(`<style>@font-face{font-family:Space;src:url(${src('public/space-grotesk.woff2','font/woff2')});font-weight:300 700}body{margin:0;background:#0d1117;color:#f6f5f1}main{display:flex;align-items:center;position:absolute;top:185px;left:414px;gap:40px}header{font:700 102px/1 Space;letter-spacing:-6px}article{display:flex;flex-direction:column;gap:18px}h1{margin:0;font:600 45px/1 Space;letter-spacing:-2px}span{color:#ff601c}figure{position:absolute;left:981px;top:174px;margin:0;width:260px;height:129px;overflow:hidden}figure img{position:absolute;right:63px;top:2px}</style><figure><img width=490 src="${src("../docs/images/overview-dark.png","image/png")}"></figure><main><img width=179 src="${src('public/deflop.svg','image/svg+xml')}"><article><header>deFLOP</header><h1>Buy compute<span>.</span> Not computers<span>.</span></h1></article></main>`)
await p.evaluate(()=>document.fonts.ready)
await p.screenshot({path:'../../deflop-social/banner-connected.png'})
await p.setViewportSize({width:390,height:205})
await p.setContent(`<style>body{margin:0;background:black;color:white}img{display:block;width:100%;height:145px;object-fit:cover}img+img{width:88px;height:88px;border:4px solid black;border-radius:50%;position:absolute;left:12px;top:95px}i{display:block;background:#0009;position:absolute;top:36px;width:30px;border-radius:50%;font:18px/30px sans-serif;text-align:center}</style><img src="${src('../../deflop-social/banner-connected.png','image/png')}"><img src="${src('../../deflop-social/pfp.png','image/png')}"><i style="left:12px">←</i><i style="right:54px">⌕</i><i style="right:12px">···</i>`)
await p.screenshot({path:'../../deflop-social/connected-preview.png'})
await b.close()
