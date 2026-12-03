// Production Date/Chat components, OS provider and IndexedDB; synthetic data in a fresh browser only.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
const { chromium } = await import(process.env.AETHEROS_PLAYWRIGHT_MODULE || 'playwright-core');
const live = process.argv.includes('--live');
const day1 = '2026-11-01T21:30:00+08:00', day2 = '2026-11-02T19:00:00+08:00';
const first = '（把洗好的青菜搁上案板）晚饭还没开火，我来掌勺好吗？', second = '好，那你来给我打下手。';
const aside = '短信暗号：蓝窗邮票', other = '另一次见面在花市', privateLine = '另一面具的晚餐';
const server = await createServer({configFile:false,logLevel:'error',server:{host:'127.0.0.1',port:0,hmr:false},optimizeDeps:{entries:['scripts/browser/overnight-date-fixture.tsx']}});
let browser;
try {
    await server.listen();
    const url = 'http://127.0.0.1:'+server.httpServer.address().port+'/dinner-test.html';
    browser = await chromium.launch({executablePath:process.env.AETHEROS_CHROME || (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':undefined),headless:true});
    const page = await browser.newPage({viewport:{width:390,height:844},timezoneId:'Asia/Shanghai'});
    page.setDefaultTimeout(15000);
    const errors = [], calls = [], liveInputs = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/dinner-test.html',r=>r.fulfill({contentType:'text/html',body:'<meta charset=utf-8><div id=root></div><script type=module src="/scripts/browser/overnight-date-fixture.tsx"></script>'}));
    await page.route('**/table-test/**',async route=>{
        const body = route.request().postDataJSON();
        calls.push(body.messages);
        if (live && body.messages.some(m=>m.content.includes('输出载体：阅读'))) {
            const reply = await fetch('http://127.0.0.1:11434/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},
                body:JSON.stringify({...body,model:process.env.AETHEROS_TEST_MODEL || 'qwen2.5:3b',max_tokens:240})});
            assert(reply.ok); liveInputs.push(body.messages);
            return route.fulfill({contentType:'application/json',body:await reply.text()});
        }
        return route.fulfill({json:{choices:[{message:{role:'assistant',content:body.messages.at(-1).content.includes(second)?'他把围裙递过来。“那我给你打下手。”':'他把洗好的菜放在案板上。“今天你来掌勺，还是我来？”'}}]}});
    });
    const b = name=>page.getByRole('button',{name,exact:true});
    const rows = ()=>page.evaluate(()=>window.dinnerDB.getMessagesByCharId(window.dinnerScope.charId));
    const until = async fn=>{
        const end=Date.now()+65000;
        while (!await page.evaluate(fn)) { if(Date.now()>end) throw Error('Missing IndexedDB write: '+fn); await delay(50); }
    };
    const leave = async()=>{await b('离开').click(); await b('保存并退出').click(); await page.getByAltText('晚饭试演').waitFor();};
    const enter = ()=>page.getByAltText('晚饭试演').click();
    const say = async text=>{
        const box=page.getByPlaceholder('写下动作或轻声回应...');
        if (!await box.isVisible()) await b('回复这次见面').click();
        await box.fill(text); await b('送出').click();
    };
    await page.clock.setFixedTime(new Date(day1)); await page.goto(url);
    await enter(); await say(first);
    await until(async()=>(await window.dinnerDB.getMessagesByCharId(window.dinnerScope.charId)).some(m=>m.role==='assistant'&&m.metadata?.source==='date'));
    const before=await rows(), one=before.find(m=>m.content===first), id=one.metadata.dateSessionId;
    const oldReply=before.find(m=>m.role==='assistant'&&m.metadata?.dateSessionId===id);
    await leave();
    await b('打开聊天').click(); await page.getByPlaceholder('Message...').fill(aside); await b('发送消息').click();
    await until(async()=>(await window.dinnerDB.getMessagesByCharId(window.dinnerScope.charId)).some(m=>m.content.includes('蓝窗邮票')));
    // A different meeting one minute later and a colliding ID under another mask must stay separate.
    await page.evaluate(async ({other,privateLine,id})=>{
        const s=window.dinnerScope, db=window.dinnerDB, timestamp=Date.now()+60000;
        for(const [scene,scope,content] of [['other',s,other],[id,{...s,personaMaskId:'other'},privateLine]]) {
            await db.saveMessage({charId:s.charId,role:'assistant',type:'text',content,timestamp,metadata:{source:'date',relationshipScope:scope,dateSessionId:scene,isOpening:true}});
        }
    },{other,privateLine,id});
    await page.reload(); await page.clock.setFixedTime(new Date(day2)); await enter();
    const n=calls.length; await b('继续上次').click();
    const view=page.locator('[data-date-reading-view]');
    await view.getByText('晚饭还没开火，我来掌勺好吗？',{exact:false}).first().waitFor();
    const visible=await view.innerText(); for(const x of [aside,other,privateLine]) assert(!visible.includes(x));
    assert.equal(calls.length,n,'resume does not generate an opening'); await say(second);
    await until(async()=>(await window.dinnerDB.getMessagesByCharId(window.dinnerScope.charId)).filter(m=>m.role==='assistant'&&m.metadata?.source==='date'&&m.metadata?.relationshipScope?.personaMaskId==='dinner-mask'&&!m.metadata?.isOpening).length===2);
    assert.equal(calls.length,n+1,'only the ordinary foreground request');
    const sent=calls[n], tail=sent.slice(1).map(m=>m.content);
    if (live) {assert.equal(liveInputs.length,2); assert.equal(liveInputs[1],sent);}
    assert.deepEqual(tail.slice(0,2),[first,oldReply.content]); assert(tail.at(-1).startsWith(second));
    assert(sent[0].content.includes('现实中隔了多久')); for(const x of [aside,other,privateLine]) assert(!JSON.stringify(sent).includes(x));
    const final=(await rows()).filter(m=>m.metadata?.dateSessionId===id && m.metadata.relationshipScope.personaMaskId==='dinner-mask');
    assert.equal(final.length,4); assert.deepEqual(final.map(m=>m.timestamp),[day1,day1,day2,day2].map(x=>new Date(x).getTime()));
    await view.getByText(second,{exact:false}).first().waitFor();
    await mkdir('output/playwright',{recursive:true});
    await page.screenshot({path:'output/playwright/date-overnight.png'});
    await leave(); const history=async()=>{
        await b('查看 晚饭试演 的见面记录').click();
        await page.getByText('点开记录查看全文',{exact:true}).waitFor();
    };
    // This other meeting is now newest, but isn't the saved dinner.
    await page.evaluate(async other=>{
        const s=window.dinnerScope;
        await window.dinnerDB.saveMessage({charId:s.charId,role:'user',type:'text',content:other+'再见',timestamp:Date.now()+60000,metadata:{source:'date',relationshipScope:s,dateSessionId:'other'}});
    },other);
    await history(); assert.equal(await b('收藏见面记录').count(),2);
    await page.getByText(other,{exact:true}).click(); await b('删除').click(); await b('删除').last().click();
    await b('返回').click(); await enter(); await b('继续上次').click(); await leave();
    await history(); await b('收藏见面记录').click(); await b('取消收藏见面记录').waitFor(); await b('返回').click(); await history();
    assert.equal(await b('取消收藏见面记录').count(),1);
    await page.getByRole('button',{name:/4 句/}).first().click();
    await page.getByText('见面全文',{exact:true}).waitFor(); const full=await page.locator('main').innerText();
    for(const x of [first.slice(first.indexOf('晚饭')),second]) assert(full.includes(x));
    await b('删除').click(); await b('删除').last().click();
    const remaining=await rows(); assert(remaining.some(m=>m.content===privateLine) && remaining.some(m=>m.content===aside));
    assert(!remaining.some(m=>m.metadata?.source==='date' && m.metadata.relationshipScope.personaMaskId==='dinner-mask'));
    await b('返回').click(); await enter(); await b('离开').waitFor(); assert.equal(await b('继续上次').count(),0);
    if (!live) {
        // Observe the real IndexedDB result, rather than sleeping after the HTTP response.
        await page.evaluate(()=>{
            const commit=window.dinnerDB.commitDateReply;
            window.dinnerDB.commitDateReply=async input=>{
                try { await commit(input); window.lastDateWrite='saved'; }
                catch(e) { window.lastDateWrite='rejected'; throw e; }
            };
        });
        for (const test of ['leave','delete-send','delete-reroll']) {
            if (test!=='leave') { await b('返回').click(); await enter(); }
            if (test==='delete-reroll') { await say('洗菜。'); await b('重写这句回复').waitFor(); }
            await page.evaluate(()=>{window.lastDateWrite=null;});
            const held=Promise.withResolvers();
            await page.route('**/table-test/**',r=>held.resolve(r),{times:1});
            const requested=page.waitForRequest('**/table-test/**');
            if (test==='delete-reroll') await b('重写这句回复').click(); else await say('给我打下手。');
            await requested;
            const route=await held.promise;
            const release=async expected=>{
                await route.fulfill({json:{choices:[{message:{content:'迟到的回复：围裙在这里。'}}]}});
                await page.waitForFunction(value=>window.lastDateWrite===value,expected);
            };
            await leave(); await history(); await page.getByRole('button',{name:/[12] 句/}).first().click();
            if (test==='leave') {
                await release('saved');
                assert((await rows()).some(m=>m.content==='迟到的回复：围裙在这里。'));
            }
            await b('删除').click(); await b('删除').last().click(); await page.getByText('暂无见面记录').waitFor();
            if (test!=='leave') await release('rejected');
            const left=await rows();
            assert(!left.some(m=>m.metadata?.source==='date' && m.metadata.relationshipScope.personaMaskId==='dinner-mask'));
            assert(left.some(m=>m.content===privateLine) && left.some(m=>m.content===aside));
        }
        console.log('Chrome: late reply after exit saved; stale card deletes it; late send and reroll after deletion rejected.');
    }
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({days:2,meetingCount:1,resumeRequests:0,ordinaryReplyRequests:1,extraDirectorRequests:0,
        provider:live?(process.env.AETHEROS_TEST_MODEL || 'qwen2.5:3b'):'fixture',firstReply:oldReply.content,continued:final.at(-1).content,historyActions:'favorite/reopen/delete OK'},null,2));
} finally {await browser?.close(); await server.close();}
