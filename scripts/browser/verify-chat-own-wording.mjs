// Hold the selector response until an independent real IndexedDB edit/delete commits.
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
const { chromium } = await import(process.env.AETHEROS_PLAYWRIGHT_MODULE || 'playwright-core');
const server = await createServer({configFile:false,logLevel:'error',server:{host:'127.0.0.1',port:0,hmr:false,fs:{allow:[process.cwd(),realpathSync('node_modules')]}},
  optimizeDeps:{entries:['scripts/browser/chat-own-wording-fixture.tsx']}});
const original = '[[ACTION:喝茶]] [聊天] 我回来了\n%%BILINGUAL%%  东门茶摊 <语音>回家啦</语音> **不润色**';
const ask = '东门茶摊那次，我当时是怎么说的？';
let browser;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:'+server.httpServer.address().port;
  browser = await chromium.launch({executablePath:process.env.AETHEROS_CHROME || (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':undefined)});
  for (const change of ['unchanged','edit','edit-back','delete','delete-question']) {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    const speech=[];
    let selectorCalls=0;
    page.on('request',r=>{if (/\/t2a(?:_v2)?$/.test(new URL(r.url()).pathname)) speech.push(r.postDataJSON().text);});
    const waiting=Promise.withResolvers(), release=Promise.withResolvers();
    try {
      await page.route('**/*', async r=>{
        const url=new URL(r.request().url());
        if (/\/t2a(?:_v2)?$/.test(url.pathname)) return r.fulfill({status:400,json:{error:'synthetic audio sink'}});
        if (url.origin!==origin) return r.abort();
        if (url.pathname==='/quote-test.html') return r.fulfill({contentType:'text/html',body:'<meta charset=utf-8><div id=root></div><script type=module src="/scripts/browser/chat-own-wording-fixture.tsx"></script>'});
        if (url.pathname!=='/model/chat/completions') return r.continue();
        const last = r.request().postDataJSON().messages.at(-1).content;
        if (!last.includes('候选原句')) return r.fulfill({json:{choices:[{message:{content:'<语音>普通回复</语音>'}}]}});
        selectorCalls++;
        waiting.resolve(JSON.parse(last));
        await release.promise;
        return r.fulfill({json:{choices:[{message:{content:'1'}}]}});
      });
      await page.goto(origin+'/quote-test.html');
      const input=page.getByPlaceholder('Message...');
      await input.waitFor();
      const id=await page.evaluate(text=>window.quoteDB.saveMessage({charId:window.quoteScope.charId,role:'user',type:'text',content:text,
        metadata:{relationshipScope:window.quoteScope,temporalClass:'live'}}), original);
      await page.reload();
      const send=async text=>{await input.fill(text); await page.getByRole('button',{name:'发送消息',exact:true}).click();};
      await send(ask);
      const payload=await Promise.race([waiting.promise,page.waitForTimeout(20000).then(()=>{throw Error('selector request missing')})]);
      assert.deepEqual(payload,{候选原句:[original],玩家问题:ask});
      await page.evaluate(async ({id,change,original,ask})=>{
        const db=window.quoteDB;
        if (change==='delete') await db.deleteMessage(id);
        if (change==='edit'||change==='edit-back') await db.updateMessage(id,'东门茶摊，已经十九天了。');
        if (change==='edit-back') await db.updateMessage(id,original);
        if (change==='delete-question') await db.deleteMessage((await db.getMessagesByCharId(window.quoteScope.charId)).find(m=>m.content===ask).id);
      },{id,change,original,ask});
      release.resolve();
      await page.locator('[data-chat-header-action="trigger"]:enabled').first().waitFor();
      const rows=await page.evaluate(()=>window.quoteDB.getMessagesByCharId(window.quoteScope.charId));
      const replies=rows.filter(m=>m.role==='assistant'&&m.metadata?.assistantResponseId);
      assert.equal(replies.length,change==='delete-question'?0:1);
      if (change==='unchanged') {
        const reply=replies[0], literal='你当时说的是：「'+original+'」';
        assert.equal(reply.content,literal);
        assert.deepEqual(reply.metadata.ownWordingSource,{messageId:id,revision:1});
        for (const reload of [false,true]) {
          if (reload) await page.reload();
          const bubble=page.locator('[data-chat-message-id="'+reply.id+'"]');
          await bubble.waitFor();
          assert.equal(await bubble.locator('.select-text').textContent(),literal);
          assert.equal(await bubble.locator('button, strong, em, audio, 语音').count(),0);
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          assert.deepEqual(speech,[]);
        }
        // An explicit manual request reads the quote, not an embedded voice command.
        await page.locator('[data-chat-message-id="'+reply.id+'"] .select-text').click({button:'right'});
        const manualVoice=page.waitForRequest(r=>/\/t2a(?:_v2)?$/.test(new URL(r.url()).pathname));
        await page.getByRole('button',{name:'转换语音'}).click();
        await manualVoice;
        assert(speech[0].includes('%%BILINGUAL%%') && speech[0].includes('东门茶摊') && speech[0].includes('不润色'));
        // Positive control: synthesis is enabled for ordinary assistant voice markup.
        const normalVoice=page.waitForRequest(r=>/\/t2a(?:_v2)?$/.test(new URL(r.url()).pathname));
        await send('发一句普通语音吧');
        await normalVoice;
        assert.equal(speech.length,2);
        assert.equal(speech[1],'普通回复');
      } else if (replies.length) {
        assert.match(replies[0].content,/记不准/);
        assert(!replies[0].metadata.ownWordingSource && !replies[0].content.includes(original));
        assert.deepEqual(speech,[]);
      }
      assert.equal(selectorCalls,1);
      console.log('own wording browser: '+change+' OK');
    } finally { release.resolve(); await page.close(); }
  }
} finally { await browser?.close(); await server.close(); }
