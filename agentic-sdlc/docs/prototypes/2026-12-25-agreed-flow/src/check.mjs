import {chromium} from '../../../../ui/node_modules/@playwright/test/index.mjs'
import assert from 'node:assert/strict'
const browser=await chromium.launch({channel:'chrome'})
const errors=[]
async function run(i,extra=false){
 const page=await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'reduce'})
 page.setDefaultTimeout(6500)
 page.on('pageerror',e=>{console.error(e);errors.push(e)})
 page.on('request',r=>{if(!r.url().startsWith('file:'))errors.push(r.url())})
 await page.goto(new URL('../index.html',import.meta.url).href)
 const loc=x=>page.locator(x),click=x=>loc(x).first().click(), choose=async j=>loc('aside select').selectOption(String(j))
 await choose(i)
 const main='article>section:last-child',action=main+' .line button:enabled',ok='[role=dialog] footer button:last-child'
 async function width(){
 for(const width of [390,1280,1440]){
 await page.setViewportSize({width,height:960})
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+width+' case '+i)
 }}
 if(extra){
 await click('[data-step="14"]')
 assert((await loc(main+' h2').innerText())==='Start build')
 await click('[data-step="0"]')
 for(const [j,n,w] of [[0,11,0],[0,12,1],[0,8,2],[1,12,3],[0,11,4],[1,11,5],[0,4,6],[2,12,7],[2,12,8]]){
 await choose(5);await choose(j)
 await click('[data-step="'+n+'"]')
 if(w===0||w===4||w===5){await click(action);await click(ok)}
 if(!await loc('aside details[open]').count())await click('aside summary');await click('[data-what="'+w+'"]')
 if(w===6)await click(ok)
 if([1,7,8].includes(w)){await click(action);if(w!==1)await click(ok)}
 if(w===0){await click(action);await click(ok)}
 await page.waitForFunction(()=>!document.querySelector('article').innerText.includes('Waiting for')&&!document.querySelector('article').innerText.includes('Reopening'))
 const content=await loc('article').innerText()
 assert(content.includes(['Missing projects','Start build','Sync across devices','Projects are kept','No duplicates','Projects shared','Shop','Start build','Start build'][w])||w===2&&content.includes('corrected parts'),content)
 console.log('what if',w)
 }
 return
 }
 let started=false,orders=false
 for(let n=0;n<35;n++){
 await loc(action+', '+main+' h2:text-is("Build started")').first().waitFor()
 const t=await loc('body').innerText()
 if(i===0)assert(!t.includes('Oracle'))
 if(i===3)assert(!t.includes('Prepare'))
 if(n===0||n===2||started||t.includes('Approve requirements')||t.includes('checks passed'))await width()
 if(await loc(main+' h2:text-is("Build started")').count()){
 assert(started)
 if(i===0)assert(t.includes('Backend project · None'))
 if(i===2)assert(orders)
 if(i===5){
 await click('text=Use this request for live work')
 assert.equal(await loc('article textarea').first().inputValue(),'Make a personal scratchpad')
 assert((await loc('article').innerText()).includes('draft.txt'))
 assert.equal(await loc('[aria-current=true][data-step]').getAttribute('data-step'),'0')
 await click(action)
 assert.equal(await loc(action).first().innerText(),'Start paid analysis')
 }
 console.log('case',i+1);return
 }
 if(i===2&&t.includes('Approve ORDERS change'))assert(t.includes('SHOP.ORDERS'))
 const name=await loc(action).first().innerText()
 if(name.includes('ORDERS'))orders=true
 if(/start build/i.test(name))started=true
 await click(action)
 if(await loc('[role=dialog]').count())await click(ok)
 }
 throw Error('too many stops')
}
try{await Promise.all([...Array.from({length:6},(_,i)=>run(i)),run(0,true)]);assert.deepEqual(errors,[])}finally{await browser.close()}



