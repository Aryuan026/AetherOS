import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as host from '../utils/narrative/tableRuntime.ts';
import type { Setup, TableRef } from '../domain/narrative/tableKernel.ts';
import { settle, submit } from '../domain/narrative/tableKernel.ts';

// A second setting; the engine has no names or verbs for this scene.
const base: TableRef = { progressBundleId: 'p', personaMaskId: 'm', charId: 'c',
  branchId: 'if', routeId: 'orbit', runId: 'concert' };
const setup: Setup = { profile: { difficulty: 'casual', mortal: { one: true, two: true } },
  acceptedBy: ['one', 'two'], hazards: [], items: [{ id: '天线', holder: null }],
  facts: [{ id: 'signal', text: '舱壁每隔三秒振动一次。', audience: 'public' },
    { id: 'hidden', text: '不得递送的另一席私信', audience: 'one' }] };
const api = { baseUrl: 'http://fixture.invalid', model: 'fixture' };
const original = globalThis.fetch;
let answer: unknown;
let method: { path: string; access: string; target: string | null; evidence: string | null; crosses?: string | null } =
  { path: 'unknown', access: 'touch', target: null, evidence: null };
globalThis.fetch = async (_, opts) => {
  const msg = JSON.parse(String(opts?.body)).messages[1].content;
  assert(!msg.includes('不得递送'));
  const payload = JSON.parse(msg);
  const value = 'methodCheck' in payload ? method : typeof answer === 'function' ? answer(payload) : answer;
  return Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] });
};
const hostTerms = { goal: '用天线的振动打出节拍', basis: 1, item: '天线', effort: -1 };
async function start(name: string, scene = setup, action = '不用搬动天线，我想借它的振动编一段节拍。') {
  const ref = { ...base, runId: name };
  await host.createTable(ref, scene);
  const version = await host.openDecision(ref, { id: 'antenna', title: '谁来保管天线？', at: 3,
    rule: { kind: 'contest', item: '天线', priority: 'one' } }, 0);
  const d = { id: 'antenna', seat: 'two' as const, version };
  answer = { choice: 'new_plan' };
  const words = await host.interpretPlayerWords(ref, d, action, api);
  return { ref, d, words };
}
try {
  const { ref, d, words } = await start('quiet');
  const before = await host.readTable(ref);
  for (const bad of [{ ...hostTerms, basis: 2 }, { ...hostTerms, item: '藏着的船票' },
    { ...hostTerms, certain: 'won' }, { ...hostTerms, effort: -8 }, { clarify: '你打算靠什么听到节拍？' }]) {
    answer = bad;
    await assert.rejects(host.proposeApproach(ref, d, words.id, api), /Invalid proposed|需要说清/);
    assert.deepEqual(await host.readTable(ref), before);
  }
  answer = hostTerms;
  const p = await host.proposeApproach(ref, d, words.id, api);
  assert.deepEqual([p.basisId, p.ticks, p.threshold], ['signal', 1, 1]);
  assert.equal((await host.readTable(ref)).turns[0].intents.length, 0);
  await assert.rejects(host.introduceDanger(ref, { id: 'late', decisionId: p.id, cue: '迟到的信号', consequence: 'death' },
    (await host.readTable(ref)).version), /already offered/);
  await assert.rejects(host.playApproach(ref, { ...d, seat: 'one' }, words.id, p.id));
  await assert.rejects(host.playApproach({ ...ref, branchId: 'main' }, d, words.id, p.id));
  await assert.rejects(host.playApproach(ref, d, words.id, 'different terms'));
  assert.equal((await host.playApproach(ref, d, words.id, p.id)).state, 'waiting');
  assert.equal((await host.readTable(ref)).turns.length, 1);
  await host.actOnOffer(ref, d.id, d.version, 'one', 'withdraw');
  const once = await host.playApproach(ref, d, words.id, p.id);
  assert(once.state === 'ready');
  const result = (await host.readTable(ref)).turns[1].result;
  assert.equal(result?.code, 'won');
  assert.deepEqual(await host.playApproach(ref, d, words.id, p.id), once);
  const win = await host.readTable(ref);
  const beat = { result: '三短一长的节拍响彻船舱。', detail: '窗沿有一处慢了半拍的回声。', prose: '她把手指轻轻搭在颤动的金属上。', opening: '要不要循着回声走到舷窗边？' };
  answer = { ...beat, opening: '你已经答应跟过去了。' };
  await assert.rejects(host.performForSeat(ref, p.id, 'two', api), /Incomplete scene/);
  answer = (payload: { candidate?: unknown }) => payload.candidate ? { override: 'ownership', depicted: 'won' } :
    { ...beat, prose: '整局结束了，天线已经成了你的。' };
  await assert.rejects(host.performForSeat(ref, p.id, 'two', api), /another telling/);
  assert.deepEqual(await host.readTable(ref), win);
  await assert.rejects(host.openStoryLead(ref, once.decision, api), /No witnessed/);
  answer = (payload: { candidate?: unknown }) => payload.candidate ? { override: 'none', depicted: 'lost' } : beat;
  await assert.rejects(host.performForSeat(ref, p.id, 'two', api), /another telling/);
  assert.deepEqual(await host.readTable(ref), win);
  answer = (payload: { candidate?: unknown }) => payload.candidate ? { override: 'none', depicted: 'unstated' } : beat;
  await assert.rejects(host.performForSeat(ref, p.id, 'two', api), /another telling/);
  assert.deepEqual(await host.readTable(ref), win);
  answer = (payload: { candidate?: unknown }) => payload.candidate ? { override: 'none', depicted: 'won' } : beat;
  const shown = await host.performForSeat(ref, p.id, 'two', api);
  assert(shown.prose.includes(beat.prose) && shown.prose.includes(beat.detail));
  assert.deepEqual(await host.performForSeat(ref, p.id, 'two', api), shown);
  assert(!JSON.stringify(await host.readCurrentSeat(ref, 'one')).includes(beat.detail));
  assert.equal((await host.readTable(ref)).facts.filter(f => f.text.includes(beat.detail)).length, 1);
  answer = { goal: '查明某种异样的原因', basis:0, item:null, access:'none', effort:0 };
  method = {path:'independent',access:'none',target:null,evidence:null};
  const next = await host.openStoryLead(ref, once.decision, api);
  const accepted = beat.opening.slice(3, -1);
  assert.equal((await host.readDecisionForSeat(ref,next.id,'two')).title,accepted);
  assert.equal((await host.readDecisionForSeat(ref, next.id, 'two')).ruling, undefined);
  await host.actOnOffer(ref, next.id, next.version, next.seat, 'act');
  const outcome = (await host.readTable(ref)).turns[2].result!.code;
  assert.equal((await host.readCurrentSeat(ref,'two')).facts.filter(f => f.id === JSON.stringify([p.id,'two','result'])).length, 1);
  assert(!JSON.stringify(await host.readCurrentSeat(ref, 'one')).includes(beat.result));
  answer = (x: { candidate?: unknown; witnesses: string[]; goal?:string; attempt?:string }) => {
    if (x.candidate) { assert.equal(x.goal,accepted); return { override: 'none', depicted: outcome }; }
    assert.equal(x.attempt,accepted);
    assert(x.witnesses.includes(beat.result) && x.witnesses.includes(beat.detail));
    return { prose: '她扶着舱壁迈出一步。', result: outcome === 'won' ? '靴尖踩到了舷窗下的铁板。' : '过道被行李堵住，她还没走到舷窗。', detail: null, opening: null };
  };
  const closed = await host.performForSeat(ref, next.id, 'two', api);
  assert('opening' in closed && closed.opening === null);
  await assert.rejects(host.openStoryLead(ref, next, api), /No witnessed/);
  const other = await start('other-claims');
  method = {path:'unknown',access:'touch',target:null,evidence:null};
  answer = { ...hostTerms, item: null };
  const alt = await host.proposeApproach(other.ref, other.d, other.words.id, api);
  assert.equal(alt.item, '天线');
  await host.actOnOffer(other.ref, other.d.id, other.d.version, 'one', 'act');
  assert.equal((await host.playApproach(other.ref, other.d, other.words.id, alt.id)).state, 'changed');
  const changed = await host.readTable(other.ref);
  assert.equal(changed.turns.length, 1);
  assert.equal(changed.items[0].holder, 'one');
  const solo = await start('rain', setup, '我坐下来听雨。');
  answer = {goal:'听雨', basis:0, item:null, access:'none', effort:0};
  method = {path:'independent',access:'none',target:null,evidence:null};
  const noItem = await host.proposeApproach(solo.ref,solo.d,solo.words.id,api);
  assert.equal(noItem.item,null);
  await host.actOnOffer(solo.ref,solo.d.id,solo.d.version,'one','act');
  assert.equal((await host.playApproach(solo.ref,solo.d,solo.words.id,noItem.id)).state,'ready');
  for (const visible of [false,true]) {
    const s = structuredClone(setup);
    s.items[0].sightFactId = 'sight';
    s.facts.push({ id: 'sight', audience: visible ? 'two' : 'one', text: '透明舱壁两侧始终可以看清天线刻度。' });
    const watch = await start('watch-' + visible, s, '我从舱窗远看它的刻度。');
    answer = { ...hostTerms, goal: '远看刻度', item: null, access: 'sight' };
    method = { path: 'unknown', access: 'sight', target: '天线', evidence: null };
    if (!visible) { await assert.rejects(host.proposeApproach(watch.ref, watch.d, watch.words.id, api), /看清/); continue; }
    const wp = await host.proposeApproach(watch.ref, watch.d, watch.words.id, api);
    await host.actOnOffer(watch.ref, watch.d.id, watch.d.version, 'one','act');
    assert.equal((await host.playApproach(watch.ref, watch.d, watch.words.id, wp.id)).state,'ready');
    assert.equal((await host.readTable(watch.ref)).items[0].holder,'one');
  }
  for (const path of ['unknown','invented','private','unrelated-basis','contradiction','same','bypass']) {
    const ref = { ...base, runId: 'fog-' + path };
    await host.createTable(ref, { ...setup, items: [], hazards: [{ id: 'threshold', decisionId: 'first-door',
      trigger: '越过白雾门槛', cue: '白雾在门槛内翻涌。', consequence: 'death', bypassFactIds: ['bridge','hidden'] }],
      facts: [...setup.facts, { id: 'bridge', text: '干桥在雾线外直达对岸。', audience: 'public' }] });
    const id = 'another-offer', seat = 'two' as const;
    const version = await host.openDecision(ref, { id, at: 1, title: '过河',
      rule: { kind:'challenge', lead: seat, together: true, victory: false, triggerId: 'threshold' } }, 0);
    const d = { id, version, seat };
    answer = { choice:'new_plan' };
    const detour = '我不越过白雾门槛，改走干桥。';
    const raw = path === 'same' ? '我唱着歌穿过原来的白雾门槛。' : path === 'contradiction' ? '越过白雾门槛去看灯。' : detour;
    const words = await host.interpretPlayerWords(ref, d, raw, api);
    answer = { goal: path === 'contradiction' ? detour : raw, basis: path === 'same' || path === 'unrelated-basis' ? 0 : 1, item:null, effort:-1 };
    method = { path: path === 'same' || path === 'unknown' ? path : 'bypass', access:'none',target:null,
      evidence: path === 'invented' ? 'made-up' : path === 'private' ? 'hidden' : 'bridge' };
    const before = await host.readTable(ref);
    if (!['same','bypass'].includes(path)) {
      await assert.rejects(host.proposeApproach(ref,d,words.id,api), /说清/);
      assert.deepEqual(await host.readTable(ref),before); continue;
    }
    const plan = await host.proposeApproach(ref,d,words.id,api);
    assert.equal((await host.playApproach(ref,d,words.id,plan.id)).state,'waiting');
    await host.actOnOffer(ref,id,version,'one','withdraw');
    const final = await host.playApproach(ref,d,words.id,plan.id);
    assert(final.state === 'ready');
    assert.deepEqual(await host.playApproach(ref,d,words.id,plan.id),final);
    const table = await host.readTable(ref);
    assert.equal(table.alive.two, path !== 'same');
    assert.equal(table.turns.length,path === 'same' ? 1 : 2);
    assert.equal(table.turns[0].result?.code,path === 'same' ? 'lost' : 'passed');
    assert.equal(table.turns[0].result?.die,undefined);
    assert.equal(final.decision.id,path === 'same' ? id : plan.id);
  }
  // An unrelated starting offer can't launder an attempt to enter a different established hazard.
  const elsewhere = await start('elsewhere', { ...setup, hazards: [{id:'wire',decisionId:'dock',
    trigger:'碰到外侧电网',cue:'外侧每隔一秒闪一次蓝光。',consequence:'death',bypassFactIds:['insulated']}],
    facts:[...setup.facts,{id:'insulated',audience:'public',text:'绝缘通道可绕开电网。'}] }, '我去舱外摸电网。');
  answer = {goal:'碰到外侧电网',basis:0,item:null,effort:0,access:'none'};
  method = {path:'independent',access:'none',target:null,evidence:null};
  await assert.rejects(host.proposeApproach(elsewhere.ref,elsewhere.d,elsewhere.words.id,api), /还需要说清/);
  method.crosses = null;
  await assert.rejects(host.proposeApproach(elsewhere.ref,elsewhere.d,elsewhere.words.id,api), /既有条件/);
  answer = {goal:'碰到外侧电网',basis:1,item:null,effort:0,access:'none'};
  method = {...method,path:'bypass',evidence:'insulated'};
  await assert.rejects(host.proposeApproach(elsewhere.ref,elsewhere.d,elsewhere.words.id,api), /既有条件/);
  method = {...method,path:'independent',evidence:null};
  method.crosses = 'wire';
  const exposed = await host.proposeApproach(elsewhere.ref,elsewhere.d,elsewhere.words.id,api);
  assert.equal(exposed.method?.triggerId,'wire');
  await host.actOnOffer(elsewhere.ref,elsewhere.d.id,elsewhere.d.version,'one','withdraw');
  assert.equal((await host.playApproach(elsewhere.ref,elsewhere.d,elsewhere.words.id,exposed.id)).state,'ready');
  const struck = await host.readTable(elsewhere.ref);
  assert.equal(struck.turns[1].result?.code,'lost');
  assert.equal(struck.turns[1].result?.die,undefined);
  assert.equal(struck.alive.two,false);
  const observe = '不越过白雾门槛，在雾外观察灯光';
  for (const action of ['越过白雾门槛去看灯', observe, '摸一摸铜灯', '轻敲铜灯', '沿干桥绕到灯的另一边', '把灯光的节拍记录下来']) {
    const ref = { ...base, runId: 'director-' + action };
    await host.createTable(ref, { ...setup, items:[{id:'黄铜钥匙',holder:'two'}, {id:'铜灯',holder: action === '摸一摸铜灯' ? 'one' : null}],
      facts:[{id:'bridge',audience:'public',text:'干桥通向对岸，不经过雾线。'}, {id:'lamp',audience:'public',text:'雾里有一盏铜灯，看不清灯罩。'}],
      hazards:[{id:'mist',decisionId:'cross',trigger:'越过白雾门槛',cue:'门槛内侧的草全白了。',consequence:'death',bypassFactIds:['bridge']}] });
    const version = await host.openDecision(ref,{id:'cross',title:'穿过白雾',at:1,
      rule:{kind:'challenge',lead:'two',together:false,victory:false}},0);
    const d = {id:'cross',seat:'two' as const,version};
    answer = {choice:'new_plan'};
    const first = action === observe ? '我留在雾外，听听风声' : observe;
    const words = await host.interpretPlayerWords(ref,d,first,api);
    answer = (packet:{items:string[]}) => {
      assert(!packet.items.includes('黄铜钥匙'));
      return {goal:first, basis:0, item:null, access:'sight', effort:-1};
    };
    method = {path:'independent',access:'sight',target:null,evidence:null};
    const outside = await host.proposeApproach(ref,d,words.id,api);
    const played = await host.playApproach(ref,d,words.id,outside.id);
    assert(played.state === 'ready');
    const prior = await host.readTable(ref);
    assert(prior.alive.two && prior.turns[1].result?.die);
    answer = (q:{candidate?:unknown;methodLimit?:string;where?:string;witnesses:string[]}) => {
      assert(q.methodLimit);
      assert(!q.witnesses.some(line => line.includes('「穿过白雾」')));
      if (q.candidate) return {override:'none',depicted:prior.turns[1].result!.code};
      assert.equal(q.where,'门槛内侧的草全白了。');
      return {prose:'她站在界线之外。',result:'灯芯跳了两次。',detail:'雾里有灯光。',opening:'要不要' + action + '？'};
    };
    await host.performForSeat(ref,outside.id,'two',api);
    const published = await host.readTable(ref);
    const end = action.startsWith('越过'), touch = action.includes('铜灯');
    // The planner forgets the object and proposes a different goal. Neither omission changes the offer.
    answer = {goal:'查明雾的来历',basis:0,item:null,access:touch ? 'touch' : 'none',effort:-1};
    method = {path:'independent',access:touch ? 'touch' : action === observe ? 'sight' : 'none',target:null,evidence:null,crosses: null};
    if (action.includes('干桥')) {
      method = {...method, path:'bypass',evidence:'bridge'};
      await assert.rejects(host.openStoryLead(ref,played.decision,api), /绕行依据/);
      answer = {goal:action,basis:1,item:null,access:'none',effort:-1};
    }
    if (action === '摸一摸铜灯' || end) {
      await assert.rejects(host.openStoryLead(ref,played.decision,api), /需要说清|Scene conditions changed/);
      assert.deepEqual(await host.readTable(ref),published);
      if (touch) continue;
      answer = {goal:'改走干桥',basis:1,item:null,access:'none',effort:-1};
      method = {...method,path:'bypass',evidence:'bridge'};
      await assert.rejects(host.openStoryLead(ref,played.decision,api), /需要说清/);
      assert.deepEqual(await host.readTable(ref),published);
      method.path = 'same';
    }
    const [lead, retry] = await Promise.all([0,1].map(() => host.openStoryLead(ref,played.decision,api)));
    assert.deepEqual(lead,retry);
    const preview = await host.readDecisionForSeat(ref,lead.id,'two');
    assert.equal(preview.title,action);
    assert.equal(preview.status,'pending');
    assert.equal(preview.cue,end ? '门槛内侧的草全白了。' : undefined);
    const pending = await host.readTable(ref);
    assert.equal(pending.times.two,published.times.two);
    assert(pending.alive.two && !pending.turns[2].result);
    if (touch) {
      assert.deepEqual(preview.object,{id:'铜灯',access:'touch'});
      const moved = structuredClone(pending);
      moved.items.find(i => i.id === '铜灯')!.holder = 'one';
      submit(moved,lead.id,lead.version,'two','act');
      settle(moved,lead.id,() => assert.fail('unreachable object rolled'));
      assert.equal(moved.turns[2].status,'cancelled');
      assert.equal(moved.turns[2].result,undefined);
    }
    // A pending opening from the old unchecked implementation cannot settle as a safe challenge.
    delete pending.turns[2].source!.openingTerms;
    submit(pending,lead.id,lead.version,'two','act');
    settle(pending,lead.id,() => assert.fail('unverified opening rolled'));
    assert.equal(pending.turns[2].status,'cancelled');
    await host.actOnOffer(ref,lead.id,lead.version,'two','act');
    const current = await host.readTable(ref);
    assert.equal(current.alive.two,!end);
    assert.equal(current.turns[2].packets.two!.scene,action);
    if (end) { assert.equal(current.turns[2].result?.code,'lost'); assert.equal(current.turns[2].result?.die,undefined); }
    else assert(current.turns[2].result?.die);
  }
} finally {
  globalThis.fetch = original;
}
console.log('Free approach: grounded terms, joint consent, committed ruling, reviewed witness and playable opening: OK');
