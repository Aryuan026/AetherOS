/** Isolated transport test, not a player UI. --live uses only localhost Ollama, synthetic text, no key.
 * Requires Playwright (or AETHEROS_PLAYWRIGHT_MODULE) and Chrome (or AETHEROS_CHROME).
 * Keeps a small synthetic report under ignored output/. Never attaches to an existing browser. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createInterface } from 'node:readline/promises';
import { build } from 'vite';
const { chromium } = await import(process.env.AETHEROS_PLAYWRIGHT_MODULE || 'playwright-core');
const interactive = process.argv[2] === '--try';
const live = interactive || process.argv.includes('--live');
const model = process.env.AETHEROS_PILOT_OLLAMA_MODEL || 'qwen2.5:3b';
const chrome =
  process.env.AETHEROS_CHROME ||
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : chromium.executablePath());
const dir = await mkdtemp(path.join(tmpdir(), 'aetheros-referee-'));
const bundle = await build({
  configFile: false,
  logLevel: 'error',
  publicDir: false,
  build: {
    write: false,
    minify: false,
    lib: { entry: 'utils/narrative/tableRuntime.ts', name: 'storyTable', formats: ['iife'] },
  },
});
const js = (Array.isArray(bundle) ? bundle[0] : bundle).output.find((e) => e.type === 'chunk').code;
const calls = [],
  errors = [];
let child, browser, page;
const server = http.createServer(async (req, res) => {
  try {
    if (req.url === '/kernel.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript' });
      res.end(js);
      return;
    }
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const request = JSON.parse(body);
      const packet = JSON.parse(request.messages[1].content);
      assert.equal(request.messages.length, 2);
      assert.equal(req.headers.authorization, undefined);
      const call = { packet, model: request.model, reply: '' };
      calls.push(call);
      const data = live
        ? await (async () => {
            const response = await fetch('http://127.0.0.1:11434/v1/chat/completions', {
              method: 'POST',
              body,
              headers: { 'Content-Type': 'application/json' },
              signal: AbortSignal.timeout(90000),
            });
            assert.equal(response.status, 200);
            return await response.json();
          })()
        : {
            choices: [
              {
                message: {
                  content: JSON.stringify('candidate' in packet ? { override: 'none', depicted: packet.candidate.result.includes('辨不清') ? 'lost' : 'won' }
                    : 'methodCheck' in packet ? {path:'independent',access:packet.methodCheck.includes('令牌') ? 'touch' : 'none',target:packet.methodCheck.includes('令牌') ? '令牌' : null,evidence:null}
                    : 'items' in packet ? { goal: packet.words.includes('令牌') ? '拓下令牌的纹样' : '查明来由', basis: 1,
                        item: packet.words.includes('令牌') ? '令牌' : null, access:packet.words.includes('令牌') ? 'touch' : 'none', effort: 0 }
                    : 'outcome' in packet && 'attempt' in packet
                      ? { result: packet.outcome === 'lost' ? '灰迹辨不清了。' : packet.attempt.startsWith('记录') ? '记事本上留了三道月牙的草图。' : '纸面留下了三枚相连的月牙。', detail: packet.attempt.startsWith('记录') ? null : '石壁上有一道弯月形的刻痕。', prose: '风贴着石壁过去，纸角轻轻翘起来。', opening: packet.attempt.startsWith('记录') ? null : '要不要记录刚才的纹样？' }
                    : 'words' in packet
                    ? { choice: packet.words.includes('绕开') ? 'avoid'
                        : packet.words.includes('拦住') ? 'block' : 'new_plan' }
                    : { echoId: packet.memories[0]?.id, draft: '站台静了下来。' }),
                },
              },
            ],
          };
      call.reply = data.choices[0].message.content;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
      return;
    }
    if (req.url !== '/') {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' });
    res.end(
      '<!DOCTYPE html><meta charset=utf-8><link rel="icon" href="data:,"><title>Isolated story kernel probe</title><pre>Local storage probe, no player interface</pre><script src="/kernel.js"></script>',
    );
  } catch (e) {
    errors.push(String(e));
    res.writeHead(502);
    res.end('{}');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
async function launch() {
  child = spawn(
    chrome,
    [
      '--headless=new',
      '--no-first-run',
      '--disable-background-networking',
      '--disable-extensions',
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
      '--user-data-dir=' + dir,
      'about:blank',
    ],
    { detached: true, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const ws = await new Promise((resolve, reject) => {
    let logs = '';
    const timer = setTimeout(() => reject(Error('Isolated Chrome did not start')), 15000);
    child.once('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('Chrome exited'));
    });
    child.stderr.on('data', (chunk) => {
      logs = (logs + chunk).slice(-8192);
      const url = logs.match(/DevTools listening on (ws:\/\/[^\s]+)/)?.[1];
      if (url) {
        clearTimeout(timer);
        resolve(url);
      }
    });
  });
  browser = await chromium.connectOverCDP(ws);
  const ctx = browser.contexts()[0];
  page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(origin);
  await page.waitForFunction(() => typeof storyTable?.readTable === 'function');
  return ctx;
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const died = once(child, 'exit');
  process.kill(-child.pid, 'SIGKILL');
  await died;
  // Descendant helpers may inherit the DevTools log pipe. We no longer need it
  // once the isolated browser exits; it must not keep an interactive terminal open.
  child.stderr.destroy();
  child = undefined;
  await browser?.close().catch(() => {});
}
const ref = {
  progressBundleId: 'test',
  personaMaskId: 'mask',
  charId: 'companion',
  routeId: 'pilot',
  branchId: 'main',
  runId: 'keys',
};
const fatal = { ...ref, runId: 'ending' };
const chance = { ...ref, runId: 'die' };
const secret = '青瓷暗号';
const api = { baseUrl: origin + '/v1', model };
const setup = {
  acceptedBy: ['one', 'two'],
  profile: { difficulty: 'inferno', mortal: { one: true, two: true } },
  items: [{ id: '黄铜钥匙', holder: 'one' }],
  facts: [
    { id: 'f', text: '站台钟响了。', audience: 'public' },
    { id: 's', text: '我的记号是' + secret + '。', audience: 'two' },
  ],
  hazards: [{ id: 'fog', decisionId: 'fog', cue: '白雾绕过了界线。', consequence: 'death' }],
};
const run = (name, ...args) =>
  page.evaluate(async ({ name, args }) => await window.storyTable[name](...args), { name, args });
async function tokenDecision(improv = false) {
  const trial = { ...ref, runId: improv ? 'improv' : 'speech' };
  const facts = improv ? [
    { id: 'desk', text: '石台托着一枚带纹样的令牌，旁边有薄纸和炭条。', audience: 'public' },
    { id: 'hidden', text: secret, audience: 'one' },
  ] : setup.facts;
  await run('createTable', trial, { ...setup, facts, items: [{ id: '令牌', holder: null }] });
  const version = await run(
    'openDecision',
    trial,
    {
      id: 'last',
      title: '石门关闭以前，只有一枚令牌。',
      at: 1,
      rule: { kind: 'contest', item: '令牌', priority: 'one' },
    },
    0,
  );
  const d = { id: 'last', version, seat: 'two' };
  await run('actOnOffer', trial, 'last', version, 'one', improv ? 'withdraw' : 'act'); // synthetic peer
  return { trial, d };
}
async function fogDecision() {
  const trial = { ...ref, runId: 'alternate' };
  await run('createTable', trial, { ...setup, hazards: setup.hazards.map(h => ({ ...h, trigger: '越过白雾门槛' })) });
  const version = await run('openDecision', trial, {
    id: 'fog', at: 1, title: '越过白雾门槛',
    rule: { kind: 'challenge', lead: 'one', together: false, victory: false },
  }, 0);
  return { trial, d: { id: 'fog', version, seat: 'one' } };
}
async function tryWords() {
  await launch();
  const args = process.argv.slice(3);
  const fog = args[0] === '--fog';
  const improv = args[0] === '--improv';
  if (fog || improv) args.shift();
  const { trial, d } = fog ? await fogDecision() : await tokenDecision(improv);
  const tty = process.stdin.isTTY && process.stdout.isTTY;
  const input = tty ? createInterface({ input: process.stdin, output: process.stdout }) : null;
  try {
    const scene = await run('readDecisionForSeat', trial, d.id, d.seat);
    console.log(['本地临时试桌。你是第' + (d.seat === 'one' ? '一' : '二') + '席，另一席为固定样本。', scene.title,
      ...scene.facts.map((f) => f.text), scene.cue, await page.evaluate(() => window.storyTable.sameTimeRule),
      '持有物品：' + (scene.holdings.join('、') || '无'),
      '故事时间：' + scene.at + '，难度门槛：' + scene.threshold + '，' +
        (scene.mortality ? '本席角色可能死亡。' : '本席角色免于死亡。')].filter(Boolean).join('\n'));
    const words = args.join(' ') || (await input?.question('你打算怎么做？ '));
    if (!words) throw new Error('Please pass player words or run in a terminal');
    let draft = await run('interpretPlayerWords', trial, d, words, api);
    if (improv && draft.choice !== 'new_plan') draft = await run('keepPlayerPlan', trial, d, draft.id);
    const meaning = {
      act: fog ? '按眼前的办法尝试' : '自己争取令牌',
      avoid: '避开危险',
      withdraw: '不参加',
      block: '阻止对方争取令牌',
      clarify: '需要再说清一点',
      new_plan: '这是另外的办法',
    };
    console.log('你的原话：' + draft.words + '\n主持的理解：' + meaning[draft.choice] + '。尚未执行。');
    if (draft.choice !== 'new_plan') {
      if (!input) return;
      const reply = (await input.question('输入“换个办法”按原话另拟条件；输入“执行”接受现有理解；回车停下：')).trim();
      if (reply === '换个办法') draft = await run('keepPlayerPlan', trial, d, draft.id);
      else if (reply !== '执行' || draft.choice === 'clarify') return;
    }
    if (draft.choice === 'new_plan') {
      const plan = await run('proposeApproach', trial, d, draft.id, api);
      console.log('另一个办法：' + plan.goal + '。依据：' +
        (scene.facts.find(f => f.id === plan.basisId)?.text ?? scene.title) +
        (plan.item ? ({ sight:' 需要看清', hold:' 需要持有', touch:' 需要能接触到' }[plan.method.access] + plan.item + '。') : '') +
        (plan.method.path === 'original' ? ' 这仍经过原处，按原行动的约定裁决。' :
         plan.method.cue ? ' 这条路上能察觉：' + plan.method.cue + ' 将花 ' + plan.ticks + ' 格时间，按那里的既有规则裁决。' :
        ((plan.method.evidence ? ' 绕行依据：' + scene.facts.find(f => f.id === plan.method.evidence)?.text : '') +
          ' 放弃原行动后才试；花 ' + plan.ticks + ' 格时间，骰到 ' + plan.threshold +
          ' 或以上成功，失败也耗时，不改变物品归属。')));
      if (!input || (await input.question('输入“执行”才按这个办法尝试：')).trim() !== '执行') return;
      const result = await run('playApproach', trial, d, draft.id, plan.id);
      if (result.state !== 'ready') return console.log(result.state === 'waiting' ? '等另一席自己决定。' : '现场变了，这个办法没有执行。');
      const view = await run('readDecisionForSeat', trial, result.decision.id, d.seat);
      if (!view.ruling) return console.log('条件已锁定，等待之前的行动结算。');
      console.log(view.ruling);
      async function tell(id) {
        try { return await run('performForSeat', trial, id, d.seat, api); }
        catch (e) {
          if (!/ruling saved|ruling unchanged|Failed to fetch/.test(String(e))) throw e;
          console.log('判词已保存。这段描写暂时不能演出；不会因此重掷。');
        }
      }
      const shown = await tell(result.decision.id);
      if (!shown) return;
      console.log(shown.prose);
      if (!shown.opening) return;
      console.log('接下来可以：' + shown.opening);
      if ((await input.question('输入“跟进”查看这个办法的条件；回车留在这里：')).trim() !== '跟进') return;
      const lead = await run('openStoryLead', trial, result.decision, api);
      const offer = await run('readDecisionForSeat', trial, lead.id, lead.seat);
      console.log([offer.title, '花 ' + (offer.at - view.at) + ' 格时间。',
        offer.object && ({ touch:'需要接触', sight:'需要看清', hold:'需要持有' }[offer.object.access] + offer.object.id + '。'),
        offer.cue, offer.cue ? '按现场既有规则裁决。' : '骰到 ' + offer.threshold + ' 或以上成功。'].filter(Boolean).join('\n'));
      if ((await input.question('输入“执行”才行动；回车不执行：')).trim() !== '执行') return;
      await run('actOnOffer', trial, lead.id, lead.version, lead.seat, 'act');
      const after = await run('readDecisionForSeat', trial, lead.id, lead.seat);
      if (!after.ruling) return console.log(after.status === 'cancelled' ? '现场条件变了，这个动作没有执行。' : '等待之前的行动结算。');
      console.log(after.ruling);
      const next = await tell(lead.id);
      if (next) console.log(next.prose);
      return;
    }
    await run('confirmPlayerWords', trial, d, draft.id);
    const { ruling, waitingForEarlier } = await run('readDecisionForSeat', trial, d.id, d.seat);
    if (!ruling) {
      console.log(waitingForEarlier ? '已锁定，等待较早的行动结算。' : '行动已提交，等待另一席。');
      return;
    }
    console.log(ruling);
    const shown = await run('performForSeat', trial, d.id, d.seat, api);
    if (shown.prose !== ruling) console.log(shown.prose);
  } finally {
    input?.close();
  }
}
async function verify() {
  const ctx = await launch();
  await run('createTable', ref, setup);
  await run('createTable', fatal, setup);
  await run('createTable', chance, setup);
  const rollOffer = await run(
    'openDecision',
    chance,
    {
      id: 'cross',
      at: 2,
      title: '赶船',
      rule: { kind: 'challenge', lead: 'one', together: false, victory: false },
    },
    0,
  );
  await run('actOnOffer', chance, 'cross', rollOffer, 'one', 'act');
  const rolled = (await run('readTable', chance)).turns[0].result;
  assert(rolled.die >= 1 && rolled.die <= 6);
  const tea = { id: 'tea', at: 21, title: '晚茶',
    rule: { kind: 'challenge', lead: 'two', together: false, certain: 'won', victory: false } };
  const teaVersion = await run('openDecision', chance, tea, (await run('readTable', chance)).version);
  await run('actOnOffer', chance, tea.id, teaVersion, 'two', 'act');
  const give = await run(
    'openDecision',
    ref,
    {
      id: 'gift',
      at: 4,
      title: '站台交接',
      rule: { kind: 'give', from: 'one', to: 'two', item: '黄铜钥匙' },
    },
    0,
  );
  await run('actOnOffer', ref, 'gift', give, 'one', 'act');
  await run('actOnOffer', ref, 'gift', give, 'two', 'act');
  const make = await run(
    'openDecision',
    fatal,
    {
      id: 'fog',
      at: 9,
      title: '渡过雾界',
      rule: { kind: 'challenge', lead: 'one', together: true, victory: false },
    },
    0,
  );
  await run('actOnOffer', fatal, 'fog', make, 'one', 'act');
  await run('actOnOffer', fatal, 'fog', make, 'two', 'help');
  const verdict = await run('readTable', fatal);
  assert.equal(verdict.end, 'all_out');
  assert.equal(verdict.turns[0].status, 'settled');
  await ctx.setOffline(true);
  await assert.rejects(run('performForSeat', fatal, 'fog', 'one', api));
  assert.equal((await run('readDecisionForSeat', fatal, 'fog', 'one')).ruling, verdict.turns[0].packets.one.ruling);
  assert.equal(calls.length, 0);
  await stop();
  await launch(); // a new OS process and new page, same disk profile, no copied conversation
  const resumed = await run('readTable', fatal);
  assert.deepEqual(resumed, verdict);
  assert.deepEqual(await run('settleDecision', chance, 'cross'), rolled);
  const evening = await run('readTable', chance);
  const finish = { id: 'finish', at: 8, title: '抵达终点', rule: { ...tea.rule, lead: 'one', victory: true } };
  await assert.rejects(run('openDecision', chance, finish, evening.version), /at or after 21/);
  assert.deepEqual(await run('readTable', chance), evening);
  const finishVersion = await run('openDecision', chance, { ...finish, at: 21 }, evening.version);
  await run('actOnOffer', chance, finish.id, finishVersion, 'one', 'act');
  assert.equal((await run('readTable', chance)).end, 'won');
  await run('actOnOffer', ref, 'gift', give, 'two', 'act');
  const carried = await run('readTable', ref);
  assert.equal(carried.items[0].holder, 'two');
  assert.equal(carried.turns.length, 1);
  const unlock = {
    id: 'unlock',
    at: 6,
    title: '使用钥匙',
    rule: { kind: 'challenge', lead: 'one', together: false, victory: false, requiresItem: '黄铜钥匙' },
  };
  await assert.rejects(run('openDecision', ref, unlock, carried.version), /not held/);
  const keyVersion = await run('openDecision', ref, {
    ...unlock, rule: { ...unlock.rule, lead: 'two', certain: 'won' },
  }, carried.version);
  await run('actOnOffer', ref, 'unlock', keyVersion, 'two', 'act');
  const performances = [];
  for (const seat of ['one', 'two'])
    performances.push(await run('performForSeat', ref, 'gift', seat, api));
  for (const seat of ['one', 'two'])
    performances.push(await run('performForSeat', fatal, 'fog', seat, api));
  assert(performances[0].ruling.includes('不在你手中'));
  assert(performances[1].ruling.includes('现在由你保管'));
  assert(performances.slice(2).every((p) => p.ruling.includes('死亡') && p.ruling.includes('本局结束')));
  const received = calls.map((x) => x.packet);
  assert.equal(calls.length, 4);
  assert(!JSON.stringify(received[0]).includes(secret));
  assert(JSON.stringify(received[1]).includes(secret));
  assert.deepEqual(received[0].holdings, []);
  assert.deepEqual(received[1].holdings, ['黄铜钥匙']);
  assert(received.slice(2).every((p) => p.condition === 'out' && p.conclusion === 'all_out'));
  assert(calls.every((x) => x.reply.trim()));
  assert(!calls[0].reply.includes(secret));
  assert.deepEqual((await run('readTable', fatal)).turns[0].result, verdict.turns[0].result);
  assert.equal((await run('readTable', fatal)).turns[0].status, 'performed');
  await run('performForSeat', fatal, 'fog', 'one', api);
  assert.equal(calls.length, 4);
  await assert.rejects(
    run(
      'openDecision',
      fatal,
      {
        id: 'extra',
        title: 'more',
        at: 11,
        rule: { kind: 'challenge', lead: 'one', together: false, victory: true },
      },
      (await run('readTable', fatal)).version,
    ),
    /finished/,
  );
  const [usedKey, sameKey] = await Promise.all([1, 2].map(() =>
    run('performForSeat', ref, 'unlock', 'two', api)));
  assert.deepEqual(usedKey, sameKey);
  assert.equal(calls.length, 5);
  const keyRound = (await run('readTable', ref)).turns[1];
  assert.equal(keyRound.result.code, 'won');
  assert.equal(keyRound.status, 'performed');
  assert.equal(keyRound.prose.two, usedKey.prose);
  assert(usedKey.ruling.includes('成功'));
  const giftReplay = await run('readDecisionForSeat', ref, 'gift', 'two');
  const returnVersion = await run('openDecision', ref, {
    id: 'return', title: '归还钥匙', at: 9,
    rule: { kind: 'give', from: 'two', to: 'one', item: '黄铜钥匙' },
  }, (await run('readTable', ref)).version);
  for (const seat of ['two', 'one']) await run('actOnOffer', ref, 'return', returnVersion, seat, 'act');
  const conflicts = [];
  for (const order of [
    ['one', 'two'],
    ['two', 'one'],
  ]) {
    const trial = { ...ref, runId: 'conflict-' + order[0] };
    await run('createTable', trial, { ...setup, items: [{ id: '令牌', holder: null }] });
    const ver = await run(
      'openDecision',
      trial,
      {
        id: 'token',
        at: 1,
        title: '最后一枚令牌',
        rule: { kind: 'contest', item: '令牌', priority: 'one' },
      },
      0,
    );
    for (const seat of order)
      await run('actOnOffer', trial, 'token', ver, seat, seat === 'one' ? 'act' : 'block');
    const t = await run('readTable', trial);
    conflicts.push(t.turns[0].result);
    assert.equal(t.items[0].holder, null);
  }
  assert.deepEqual(conflicts[0], conflicts[1]);
  assert.equal(conflicts[0].code, 'blocked');
  const { trial: bypass, d: avoidDecision } = await fogDecision();
  const view = await run('readDecisionForSeat', bypass, 'fog', 'one');
  assert.equal(view.cue, setup.hazards[0].cue);
  assert.deepEqual(view.holdings, ['黄铜钥匙']);
  assert(!JSON.stringify(view).includes(secret) && !('consequence' in view));
  assert.equal(view.offerVersion, avoidDecision.version);
  const evade = await run('interpretPlayerWords', bypass, avoidDecision,
    '白雾都漫过线了。我绕开这片雾，从安全的那一边走。', api);
  assert.deepEqual(calls.at(-1).packet.scene, JSON.parse(JSON.stringify(view)));
  assert.equal(evade.choice, 'avoid');
  assert.equal((await run('readTable', bypass)).turns[0].status, 'pending');
  await run('confirmPlayerWords', bypass, avoidDecision, evade.id);
  const safe = await run('readTable', bypass);
  assert.equal(safe.turns[0].result.code, 'avoided');
  assert(safe.alive.one);
  const exit = await run(
    'openDecision',
    bypass,
    {
      id: 'finish',
      at: 2,
      title: '用钥匙开侧门',
      rule: {
        kind: 'challenge',
        lead: 'one',
        requiresItem: '黄铜钥匙',
        together: false,
        certain: 'won',
        victory: true,
      },
    },
    safe.version,
  );
  await run('actOnOffer', bypass, 'finish', exit, 'one', 'act');
  const early = await run('readTable', bypass);
  assert.equal(early.end, 'won');
  assert(!('die' in early.turns[1].result));
  assert.deepEqual(errors, []);
  // Run the new speech path after the four original prose requests.
  const speech = await tokenDecision();
  const extra = '我想把石门上的铭文拓下来，找守门人谈谈。';
  const idea = await run('interpretPlayerWords', speech.trial, speech.d, extra, api);
  assert.equal(idea.choice, 'new_plan');
  assert.equal(idea.words, extra);
  await assert.rejects(run('confirmPlayerWords', speech.trial, speech.d, idea.id), /No actionable/);
  assert.deepEqual(await run('readPlayerWords', speech.trial, { ...speech.d, seat: 'one' }), []);
  const proposal = await run(
    'interpretPlayerWords',
    speech.trial,
    speech.d,
    '我不拿令牌，我要拦住他。',
    api,
  );
  assert.equal(proposal.choice, 'block');
  assert.equal((await run('readTable', speech.trial)).turns[0].result, undefined);
  await run('confirmPlayerWords', speech.trial, speech.d, proposal.id);
  assert.equal((await run('readTable', speech.trial)).turns[0].result.code, 'blocked');
  await stop();
  await launch();
  assert.deepEqual(await run('readDecisionForSeat', ref, 'gift', 'two'), giftReplay);
  assert.equal(giftReplay.status, 'performed');
  assert.equal(giftReplay.time, 4);
  assert.deepEqual(giftReplay.holdings, ['黄铜钥匙']);
  assert(!giftReplay.facts.some((f) => f.text.includes('归还钥匙')));
  const now = await run('readCurrentSeat', ref, 'two');
  assert.equal(now.time, 9);
  assert.deepEqual(now.holdings, []);
  assert(now.facts.some((f) => f.text.includes('归还钥匙')));
  const originals = await run('readPlayerWords', speech.trial, speech.d);
  assert.deepEqual(
    originals.map((x) => [x.words, x.confirmed]),
    [
      [extra, false],
      [proposal.words, true],
    ],
  );
  assert.equal(calls.length, 8);
  assert.deepEqual(await run('performForSeat', ref, 'unlock', 'two', api), usedKey);
  assert.equal(calls.length, 8);
  for (const { packet } of calls.filter((x) => 'words' in x.packet))
    assert.deepEqual(Object.keys(packet).sort(), ['options', 'scene', 'words']);
  assert.deepEqual(errors, []);
  // Two tabs have independent in-flight maps but share IndexedDB. Hold the first transport
  // until the second tab commits, then count both real HTTP requests at the provider.
  const peer = await page.context().newPage();
  await peer.goto(origin);
  const arrived = Promise.withResolvers(), release = Promise.withResolvers();
  await page.route('**/v1/chat/completions', async (route) => {
    arrived.resolve();
    await release.promise;
    await route.continue();
  }, { times: 1 });
  const beforeTabs = calls.length;
  const inFirstTab = run('performForSeat', chance, 'cross', 'one', api);
  await Promise.race([arrived.promise, inFirstTab.then(() => { throw Error('Expected a provider request'); })]);
  let inPeerTab;
  try {
    inPeerTab = await peer.evaluate(({chance, api}) =>
      window.storyTable.performForSeat(chance, 'cross', 'one', api), {chance, api});
  } finally { release.resolve(); }
  assert.deepEqual(await inFirstTab, inPeerTab);
  assert.equal(calls.length - beforeTabs, 2);
  await peer.close();
  const report = {
    provider: live ? 'local Ollama' : 'fixture',
    model: live ? model : undefined,
    processKilled: true,
    persistedDie: rolled.die,
    reverseArrival: conflicts.map((o) => o.code),
    avoidedHazard: { cue: view.cue, interpreted: evade.choice, ruling: safe.turns[0].result.code },
    keyAfterRestart: usedKey,
    providerCalls: calls.length,
    simultaneousRequests: { sameTabKeyPerformances: 1, separateTabPerformances: calls.length - beforeTabs },
    earlyEnding: early.end,
    duplicateTransfers: 0,
    verdictBefore: verdict.turns[0].status,
    verdictAfterReopen: resumed.turns[0].status,
    terminal: resumed.end,
    speech: {
      newPlan: idea.choice,
      mapped: proposal.choice,
      settled: 'blocked',
      retainedAfterRestart: originals.length,
    },
    requests: calls.slice(0, 4).map(({ packet, reply }, i) => ({
      shown: performances[i],
      seat: packet.seat,
      ruling: packet.ruling,
      condition: packet.condition,
      holdings: packet.holdings,
      hasSecret: JSON.stringify(packet).includes(secret),
      reply,
    })),
  };
  await mkdir('output/story-table', { recursive: true });
  await writeFile(
    'output/story-table/' + (live ? 'live-readback' : 'stub') + '.json',
    JSON.stringify(report, null, 2) + '\n',
  );
  console.log(
    'Browser restart + seat delivery OK; ' +
      report.provider +
      '; ' +
      calls.length +
      ' calls; no reroll after prose failure.',
  );
}
async function verifyImprov() {
  await launch();
  const fog = process.argv.includes('--fog');
  const { trial, d } = fog ? await fogDecision() : await tokenDecision(true);
  const words = fog ? '我不进白雾，我留在雾外观察白雾的边缘。' : '我不抢令牌。我想用薄纸和炭条把它的纹样拓下来，原物留在石台上。';
  const draft = await run('interpretPlayerWords', trial, d, words, api);
  assert.equal(draft.choice, 'new_plan');
  const p = await run('proposeApproach', trial, d, draft.id, api);
  assert.match(p.goal, fog ? /观察/ : /拓|纹样/);
  assert.equal(p.item, fog ? null : '令牌');
  assert.equal((await run('readTable', trial)).turns[0].result, undefined);
  // Fixture-only die bytes; --try always uses real randomness. Exercise both literary outcomes on demand.
  const fixDie = face => page.evaluate(face => {
    const original = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = array => {
      if (array instanceof Uint8Array && array.length === 1) { array[0] = face - 1; return array; }
      return original(array);
    };
  }, Number(face));
  const face = process.argv.find(x => /^--face=[1-6]$/.test(x))?.slice(-1);
  const leadFace = process.argv.find(x => /^--lead-face=[1-6]$/.test(x))?.slice(-1);
  if (face) await fixDie(face);
  const [result, retry] = await Promise.all([0, 1].map(() => run('playApproach', trial, d, draft.id, p.id)));
  assert.deepEqual(result, retry);
  assert.equal(result.state, 'ready');
  const saved = await run('readTable', trial);
  assert.equal(saved.turns.length, 2);
  assert.equal(saved.items[0].holder, fog ? d.seat : null);
  const child = saved.turns[1], die = child.result.die;
  if (face) assert.equal(die, Number(face));
  assert.equal(child.result.code, die >= p.threshold ? 'won' : 'lost');
  assert.equal(child.offer.at, 1 + p.ticks);
  const shown = await run('performForSeat', trial, p.id, d.seat, api);
  assert(shown.prose.length > 12 && shown.prose !== shown.ruling);
  assert(!JSON.stringify(calls).includes(secret));
  await stop();
  await launch();
  const n = calls.length;
  assert.deepEqual(await run('playApproach', trial, d, draft.id, p.id), result);
  assert.deepEqual(await run('performForSeat', trial, p.id, d.seat, api), shown);
  assert.equal(calls.length, n);
  const beat = (await run('readTable', trial)).turns[1].beat;
  assert(beat.result && shown.prose.includes(beat.result));
  const state = await run('readCurrentSeat', trial, d.seat);
  assert(state.facts.some(f => f.id === JSON.stringify([p.id,d.seat,'result']) && f.text.includes(beat.result)));
  if (fog) {
    assert(saved.alive[d.seat] && !p.method.triggerId);
    assert(calls.some(c => c.packet.methodLimit && c.packet.attempt === p.goal && c.packet.where !== '越过白雾门槛'));
    assert(calls.some(c => c.packet.methodLimit && c.packet.goal === p.goal && c.packet.candidate));
    assert(!shown.prose.includes('成功地跨越了白雾的门槛')); // exact rejected performance; read the new prose as well.
    console.log(JSON.stringify({words, goal:p.goal, die, alive:true, restart:true, shown},null,2)); return;
  }
  let continuation = null;
  if (shown.opening) {
    const lead = await run('openStoryLead', trial, result.decision, api);
    assert.deepEqual(await run('openStoryLead', trial, result.decision, api), lead);
    const pending = await run('readDecisionForSeat', trial, lead.id, d.seat);
    assert.equal(pending.status, 'pending');
    assert.equal(pending.title, shown.opening.slice(3,-1));
    assert(shown.prose.includes(beat.detail));
    assert(pending.facts.some(f => f.text.includes(beat.detail)));
    if (leadFace) await fixDie(leadFace);
    await run('actOnOffer', trial, lead.id, lead.version, d.seat, 'act');
    continuation = await run('performForSeat', trial, lead.id, d.seat, api);
    assert(continuation.prose);
    assert(calls.some(c => c.packet.attempt === pending.title && c.packet.witnesses.includes(beat.result)));
    assert(calls.some(c => c.packet.goal === pending.title && c.packet.candidate));
  } else await assert.rejects(run('openStoryLead', trial, result.decision, api), /No witnessed/);
  const final = await run('readTable', trial);
  assert.equal(final.turns.length, shown.opening ? 3 : 2);
  assert.equal(final.turns[1].result.die, die);
  assert.equal(final.items[0].holder, null);
  if (leadFace && shown.opening) assert.equal(final.turns[2].result.die, Number(leadFace));
  assert.deepEqual(errors, []);
  const report = { words, classification: draft.choice, terms: p, die, dieSource: face ? 'fixture' : 'random', outcome: child.result.code,
    shown, acceptedAction: final.turns[2]?.offer.title ?? null, leadOutcome: final.turns[2]?.result.code ?? null,
    leadDie: final.turns[2]?.result.die ?? null, leadDieSource: leadFace ? 'fixture' : 'random',
    continuation, calls: calls.length, restart: true };
  await mkdir('output/story-table', { recursive: true });
  await writeFile('output/story-table/improv-' + (live ? 'live' : 'fixture') + (face ? '-' + face : '') + '.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
try {
  if (interactive) await tryWords();
  else if (process.argv.includes('--improv-check')) await verifyImprov();
  else await verify();
} catch (error) {
  if (process.argv.includes('--improv-check')) console.error('Synthetic probe, last requests:', calls.slice(-4));
  throw error;
} finally {
  await stop();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
