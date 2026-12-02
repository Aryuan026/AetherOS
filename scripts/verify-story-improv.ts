import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as host from '../utils/narrative/tableRuntime.ts';
import type { Setup, TableRef } from '../domain/narrative/tableKernel.ts';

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
globalThis.fetch = async (_, opts) => {
  const msg = JSON.parse(String(opts?.body)).messages[1].content;
  assert(!msg.includes('不得递送'));
  const value = typeof answer === 'function' ? answer(JSON.parse(msg)) : answer;
  return Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] });
};
const hostTerms = { goal: '用天线的振动打出节拍', basis: 1, item: '天线', effort: -1 };
async function start(name: string) {
  const ref = { ...base, runId: name };
  await host.createTable(ref, setup);
  const version = await host.openDecision(ref, { id: 'antenna', title: '谁来保管天线？', at: 3,
    rule: { kind: 'contest', item: '天线', priority: 'one' } }, 0);
  const d = { id: 'antenna', seat: 'two' as const, version };
  answer = { choice: 'new_plan' };
  const words = await host.interpretPlayerWords(ref, d, '不用搬动天线，我想借它的振动编一段节拍。', api);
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
  const beat = { detail: '窗沿有一处慢了半拍的回声。', prose: '舱壁轻震，窗沿迟了半拍才回应。', opening: '要不要循着回声走到舷窗边？' };
  answer = { ...beat, opening: '你已经答应跟过去了。' };
  await assert.rejects(host.performForSeat(ref, p.id, 'two', api), /Incomplete scene/);
  answer = (payload: { candidate?: unknown }) => payload.candidate ? { override: 'ownership', depicted: 'won' } :
    { ...beat, prose: '整局结束了，天线已经成了你的。' };
  await assert.rejects(host.performForSeat(ref, p.id, 'two', api), /another telling/);
  assert.deepEqual(await host.readTable(ref), win);
  await assert.rejects(host.openStoryLead(ref, once.decision), /No witnessed/);
  answer = (payload: { candidate?: unknown }) => payload.candidate ? { override: 'none', depicted: 'lost' } : beat;
  await assert.rejects(host.performForSeat(ref, p.id, 'two', api), /another telling/);
  assert.deepEqual(await host.readTable(ref), win);
  answer = (payload: { candidate?: unknown }) => payload.candidate ? { override: 'none', depicted: 'unstated' } : beat;
  const shown = await host.performForSeat(ref, p.id, 'two', api);
  assert(shown.prose.includes(beat.prose) && shown.prose.includes(beat.detail));
  assert.deepEqual(await host.performForSeat(ref, p.id, 'two', api), shown);
  assert(!JSON.stringify(await host.readCurrentSeat(ref, 'one')).includes(beat.detail));
  assert.equal((await host.readTable(ref)).facts.filter(f => f.text.includes(beat.detail)).length, 1);
  const next = await host.openStoryLead(ref, once.decision);
  assert.equal((await host.readDecisionForSeat(ref, next.id, 'two')).ruling, undefined);
  await host.actOnOffer(ref, next.id, next.version, next.seat, 'withdraw');
  assert.equal((await host.readTable(ref)).turns[2].result?.code, 'passed');
  const other = await start('other-claims');
  answer = hostTerms;
  const alt = await host.proposeApproach(other.ref, other.d, other.words.id, api);
  await host.actOnOffer(other.ref, other.d.id, other.d.version, 'one', 'act');
  assert.equal((await host.playApproach(other.ref, other.d, other.words.id, alt.id)).state, 'changed');
  const changed = await host.readTable(other.ref);
  assert.equal(changed.turns.length, 1);
  assert.equal(changed.items[0].holder, 'one');
} finally {
  globalThis.fetch = original;
}
console.log('Free approach: grounded terms, joint consent, committed ruling, reviewed witness and playable opening: OK');
