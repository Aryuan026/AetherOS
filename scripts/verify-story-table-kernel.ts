import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { DB } from '../utils/db.ts';
import {
  startTable,
  offerTurn,
  seatView,
  submit,
  settle,
  findRound,
  pauseTable,
  reviseAgreement,
  establishDanger,
  type Setup,
  type TableRef,
  type Seat,
  type Move,
  type Offer,
} from '../domain/narrative/tableKernel.ts';
import {
  createTable,
  openDecision,
  actOnOffer,
  readTable,
  settleDecision,
  introduceDanger,
  performForSeat,
  interpretPlayerWords,
  readPlayerWords,
  readDecisionForSeat,
  readCurrentSeat,
  changeAgreement,
  keepPlayerPlan,
  confirmPlayerWords,
  setPaused,
} from '../utils/narrative/tableRuntime.ts';

const ref: TableRef = {
  progressBundleId: 'pilot',
  personaMaskId: 'mask',
  charId: 'companion',
  routeId: 'route',
  branchId: 'main',
  runId: 'demo',
};
const setup: Setup = {
  acceptedBy: ['one', 'two'],
  profile: { difficulty: 'standard', mortal: { one: true, two: true } },
  facts: [
    { id: 'public', text: '末班船在暮色中离港。', audience: 'public' },
    { id: 'letter', text: '只有二席知道青瓷暗号。', audience: 'two' },
  ],
  items: [
    { id: '钥匙', holder: 'one' },
    { id: '通关牌', holder: null },
  ],
  hazards: [
    { id: 'threshold', decisionId: 'fall', cue: '门边的旧标线止于门槛。', consequence: 'death' },
  ],
};
function lab() {
  return startTable(ref, setup);
}
const gate = (
  id: string,
  options: Partial<Extract<Offer['rule'], { kind: 'challenge' }>> = {},
): Offer => ({
  id,
  title: '旧门',
  at: 8,
  rule: { kind: 'challenge', lead: 'one', together: false, victory: false, ...options },
});
const contest: Offer = {
  id: 'token',
  title: '最后的令牌',
  at: 9,
  rule: { kind: 'contest', item: '通关牌', priority: 'two' },
};
const d = (t: ReturnType<typeof lab>, o: Offer) => offerTurn(t, o, t.version);
const intent = (t: ReturnType<typeof lab>, o: Offer, v: number, s: Seat, m: Move) =>
  submit(t, o.id, v, s, m);
const noRoll = (): never => {
  throw Error('unexpected roll');
};

// Exact-scope persistence; cross-branch lookups cannot reuse a book or route alone.
await createTable(ref, setup);
assert.throws(() => startTable(ref, { ...setup, acceptedBy: ['one'] }), /Both seats/);
for (const axis of [
  'progressBundleId',
  'personaMaskId',
  'charId',
  'routeId',
  'branchId',
  'runId',
] as const) {
  await assert.rejects(readTable({ ...ref, [axis]: ref[axis] + 'x' }), /Unknown/);
}
const giving: Offer = {
  id: 'gift',
  title: '交接',
  at: 4,
  rule: { kind: 'give', item: '钥匙', from: 'one', to: 'two' },
};
const v = await openDecision(ref, giving, 0);
assert.equal(await actOnOffer(ref, 'gift', v, 'one', 'act'), 'pending');
assert.equal((await readTable(ref)).items[0].holder, 'one');
const before = await readTable(ref);
assert(!JSON.stringify(seatView(before, 'gift', 'one')).includes('青瓷'));
assert.equal(seatView(before, 'gift', 'two').ownIntent, undefined);
assert(!('intents' in seatView(before, 'gift', 'two')));
await assert.rejects(
  introduceDanger(
    ref,
    { id: 'retro', decisionId: 'gift', cue: 'late', consequence: 'death' },
    before.version,
  ),
  /already offered/,
);
await Promise.all([actOnOffer(ref, 'gift', v, 'two', 'act'), actOnOffer(ref, 'gift', v, 'two', 'act')]);
const after = await readTable(ref);
assert.equal(after.items[0].holder, 'two');
assert.equal(after.turns.length, 1);
assert.equal(after.facts.length, setup.facts.length + 2);
await assert.rejects(actOnOffer(ref, 'gift', v, 'two', 'withdraw'), /Conflicting replay/);
assert.deepEqual(await settleDecision(ref, 'gift'), after.turns[0].result);
assert.deepEqual((await readTable(ref)).facts, after.facts);
const needsKey = gate('unlock', { requiresItem: '钥匙' });
assert.throws(() => d(after, needsKey), /not held/);
assert(d(after, gate('unlock', { lead: 'two', requiresItem: '钥匙' })) > v);

// The same intents under an identical committed world: network order never wins.
for (const moves of [
  ['act', 'block'],
  ['act', 'act'],
] as const) {
  const run = (order: Seat[]) => {
    const t = lab(),
      ver = d(t, contest);
    for (const s of order) intent(t, contest, ver, s, moves[s === 'one' ? 0 : 1]);
    return { out: settle(t, 'token', noRoll), holder: t.items[1].holder };
  };
  assert.deepEqual(run(['one', 'two']), run(['two', 'one']));
  assert.equal(run(['one', 'two']).holder, moves[1] === 'block' ? null : 'two');
}
// Separate clocks can advance independently; the asleep/offline seat did not consent or travel.
{
  const t = lab(),
    a = gate('a'),
    b = { ...gate('b', { lead: 'two' }), at: 21 };
  const va = d(t, a),
    vb = d(t, b);
  intent(t, b, vb, 'two', 'act');
  settle(t, b.id, () => 6);
  assert.deepEqual(t.times, { one: 0, two: 21 });
  assert.equal(findRound(t, a.id).status, 'pending');
  intent(t, a, va, 'one', 'withdraw');
  settle(t, a.id, noRoll);
  assert.throws(() => d(t, { ...contest, at: 20 }), /stale story time/);
}
// A new ending can't be inserted before the other seat's already durable evening.
{
  const trial = { ...ref, runId: 'late-ending' };
  await createTable(trial, setup);
  const evening = { ...gate('tea', { lead: 'two', certain: 'won' }), at: 21 };
  const earlyWin = gate('finish', { victory: true, certain: 'won' });
  const late = await openDecision(trial, evening, 0);
  await actOnOffer(trial, evening.id, late, 'two', 'act');
  const committed = await readTable(trial);
  await assert.rejects(openDecision(trial, earlyWin, committed.version), /at or after 21/);
  assert.deepEqual(await readTable(trial), committed);
  // An independent, non-terminal morning is still playable. The ending can be offered again at 21.
  const morning = gate('walk', { certain: 'won' });
  const early = await openDecision(trial, morning, committed.version);
  await actOnOffer(trial, morning.id, early, 'one', 'act');
  const v = await openDecision(trial, { ...earlyWin, at: 21 }, (await readTable(trial)).version);
  await actOnOffer(trial, earlyWin.id, v, 'one', 'act');
  const final = await readTable(trial);
  assert.equal(final.end, 'won');
  assert.deepEqual(final.times, { one: 21, two: 21 });
  assert.deepEqual(final.turns[0], committed.turns[0]);
  const t = lab(), vEarly = d(t, earlyWin), vLate = d(t, evening);
  intent(t, evening, vLate, 'two', 'act');
  assert.equal(settle(t, evening.id, noRoll), undefined);
  intent(t, earlyWin, vEarly, 'one', 'act');
  settle(t, earlyWin.id, noRoll);
  assert.equal(t.end, 'won');
  assert.deepEqual(t.times, { one: 8, two: 0 });
  assert.equal(findRound(t, evening.id).status, 'cancelled');
}
{
  const t = lab(), late = { ...gate('fall', { lead: 'two' }), at: 21 };
  intent(t, late, d(t, late), 'two', 'act');
  settle(t, late.id, noRoll);
  establishDanger(t, { id: 'last', decisionId: 'last-seat', cue: '钟声', consequence: 'death' }, t.version);
  const last = gate('last-seat');
  assert.throws(() => d(t, last), /at or after 21/);
  // Widening consent while a previously harmless offer is pending cannot create an ending in the past.
  const fatal = t.profile;
  reviseAgreement(t, { ...fatal, mortal: { one: false, two: true } }, ['one', 'two']);
  d(t, last);
  reviseAgreement(t, fatal, ['one', 'two']);
  intent(t, last, findRound(t, last.id).version, 'one', 'act');
  assert.equal(settle(t, last.id, noRoll), undefined);
  assert.equal(findRound(t, last.id).status, 'cancelled');
  assert.deepEqual(t.alive, { one: true, two: false });
  assert.equal(t.end, null);
  assert(!('facts' in seatView(t, last.id, 'one')));
}
// Both offers are on the table. Renaming them or sending the win first cannot erase a same-tick death.
for (const [deathId, winId] of [['a', 'z'], ['z', 'a']]) {
  for (const winnerFirst of [false, true]) {
    const t = lab();
    establishDanger(t, { id: 'fog', decisionId: deathId, cue: '雾线', consequence: 'death' }, t.version);
    const death = gate(deathId), win = gate(winId, { lead: 'two', certain: 'won', victory: true });
    const offers = winnerFirst ? [win, death] : [death, win];
    for (const o of offers) d(t, o);
    for (const o of offers) {
      intent(t, o, findRound(t, o.id).version, o === win ? 'two' : 'one', 'act');
      settle(t, o.id, noRoll);
      if (o === win && winnerFirst) assert.equal(findRound(t, win.id).status, 'locked');
    }
    assert.deepEqual(t.alive, { one: false, two: true });
    assert.deepEqual(t.times, { one: 8, two: 8 });
    assert.equal(t.end, 'won');
    assert.equal(findRound(t, deathId).packets.one?.conclusion, null);
  }
}
// One draw only. The profile changes an actual threshold; later revisions do not change locked stakes.
for (const [difficulty, expected] of [
  ['casual', 'won'],
  ['standard', 'lost'],
  ['hard', 'lost'],
  ['inferno', 'lost'],
] as const) {
  const t = lab();
  t.profile.difficulty = difficulty;
  const a = gate('roll'),
    ver = d(t, a);
  intent(t, a, ver, 'one', 'act');
  assert.throws(() => reviseAgreement(t, { ...t.profile, difficulty: 'casual' }, ['one']), /Both/);
  reviseAgreement(t, { ...t.profile, difficulty: 'casual' }, ['one', 'two']);
  let draws = 0;
  assert.equal(
    settle(t, a.id, () => {
      draws++;
      return 2;
    })?.code,
    expected,
  );
  settle(t, a.id, noRoll);
  assert.equal(draws, 1);
}
// No surprise retroactive traps. A future event can introduce a new one after this decision.
{
  const t = lab(),
    a = gate('fall'),
    ver = d(t, a);
  const view = seatView(t, a.id, 'one');
  assert(view.cue);
  assert(!Object.values(view).includes('threshold') && !('consequence' in view));
  intent(t, a, ver, 'one', 'avoid');
  assert.throws(
    () =>
      establishDanger(
        t,
        { id: 'late', decisionId: 'fall', cue: 'later', consequence: 'loss' },
        t.version,
      ),
    /already offered/,
  );
  assert.throws(
    () => d(t, { ...a, rule: { kind: 'challenge', lead: 'one', together: false, victory: false } }),
    /reused/,
  );
  assert.equal(settle(t, a.id, noRoll)?.code, 'avoided');
  assert(t.alive.one);
  assert.throws(
    () =>
      establishDanger(
        t,
        { id: 'rewrite', decisionId: 'fall', cue: 'late', consequence: 'death' },
        t.version,
      ),
    /already offered/,
  );
  establishDanger(t, { id: 'later', decisionId: 'future', cue: 'new', consequence: 'loss' }, t.version);
  const fresh = gate('future');
  assert(d(t, fresh) > ver);
}
// Loss and permanent death are different; no aid by silence. Early victory is a real ending.
for (const [mortal, helper, ...rest] of [
  [true, 'help', 'all_out'],
  [true, 'withdraw', null],
  [false, 'help', null],
] as const) {
  const t = lab();
  t.profile = { difficulty: 'inferno', mortal: { one: mortal, two: mortal } };
  const a = gate('fall', { together: true }),
    ver = d(t, a);
  intent(t, a, ver, 'one', 'act');
  assert.throws(() => settle(t, a.id, noRoll), /Waiting/);
  intent(t, a, ver, 'two', helper);
  assert.equal(settle(t, a.id, noRoll)?.code, 'lost');
  assert.equal(t.end, rest[0]);
  assert.equal(t.alive.one, !mortal);
  if (!t.alive.one) assert.throws(() => d(t, gate('again')), /finished|Unavailable/);
  if (!t.end && t.alive.two) {
    const next = gate('next', { lead: 'two', victory: true }),
      v2 = d(t, next);
    intent(t, next, v2, 'two', 'act');
    settle(t, next.id, () => 6);
    assert.equal(t.end, 'won');
  }
  if (t.end) assert.throws(() => d(t, gate('more')), /finished/);
  pauseTable(t, true);
  assert(t.paused);
}
{
  const t = lab(),
    other = d(t, gate('unrelated', { lead: 'two' }));
  assert(other);
  const a = gate('early', { victory: true, certain: 'won' }),
    ver = d(t, a);
  intent(t, a, ver, 'one', 'act');
  settle(t, a.id, noRoll);
  assert.equal(t.end, 'won');
  assert.equal(findRound(t, 'unrelated').status, 'cancelled');
  assert.equal(seatView(t, 'unrelated', 'two').status, 'cancelled');
  assert(!('holdings' in seatView(t, 'unrelated', 'two')));
}
// An evening ending cannot overwrite the morning. Reordering two commits or delaying consent is safe.
for (const first of ['fall', 'finish', 'offline'] as const) {
  const t = lab(), morning = gate('fall'),
    evening = { ...gate('finish', { lead: 'two', victory: true, certain: 'won' }), at: 21 };
  const v1 = d(t, morning), v2 = d(t, evening);
  intent(t, evening, v2, 'two', 'act');
  if (first === 'offline') {
    assert.equal(settle(t, 'finish', noRoll), undefined);
    assert.equal(findRound(t, 'finish').status, 'locked');
    assert.equal(t.end, null);
    assert.deepEqual(t.times, {one: 0, two: 0});
  }
  intent(t, morning, v1, 'one', 'act');
  settle(t, first === 'finish' ? 'finish' : 'fall', noRoll);
  assert.equal(findRound(t, 'fall').result?.code, 'lost');
  assert.equal(findRound(t, 'fall').packets.one?.conclusion, null);
  assert.equal(findRound(t, 'finish').result?.code, 'won');
  assert.deepEqual(t.alive, {one: false, two: true});
  assert.equal(t.end, 'won');
  assert.deepEqual(t.times, {one: 8, two: 21});
}
{
  const t = lab(), a = gate('fall'), v1 = d(t, a);
  reviseAgreement(t, { difficulty: 'casual', mortal: {one: false, two: false} }, ['one', 'two']);
  assert.throws(() => intent(t, a, v1, 'one', 'act'), /Wrong decision/);
  const view = seatView(t, a.id, 'one');
  assert.equal(view.mortality, false);
  assert.equal(view.threshold, 2);
  intent(t, a, view.offerVersion, 'one', 'act');
  assert.equal(settle(t, a.id, noRoll)?.code, 'lost');
  assert(t.alive.one);
}
{
  const trial = { ...ref, runId: 'apart' };
  await createTable(trial, setup);
  const morning = await openDecision(trial, gate('fall'), 0);
  const evening = await openDecision(trial, { ...gate('finish', {
    lead: 'two', victory: true, certain: 'won',
  }), at: 21 }, (await readTable(trial)).version);
  assert.equal(await actOnOffer(trial, 'finish', evening, 'two', 'act'), 'locked');
  assert.equal((await readDecisionForSeat(trial, 'finish', 'two')).waitingForEarlier, true);
  assert.equal((await readTable(trial)).end, null);
  await actOnOffer(trial, 'fall', morning, 'one', 'act');
  const final = await readTable(trial);
  assert.deepEqual(final.alive, { one: false, two: true });
  assert.equal(final.end, 'won');
  assert.equal((await readDecisionForSeat(trial, 'finish', 'two')).waitingForEarlier, false);
}
{
  const t = lab(), a = gate('fall'), v1 = d(t, a);
  intent(t, a, v1, 'one', 'act');
  reviseAgreement(t, { difficulty: 'casual', mortal: {one: false, two: false} }, ['one', 'two']);
  settle(t, a.id, noRoll);
  assert.equal(t.alive.one, false);
}
// Delayed prose, untrusted prose and pause must never mutate adjudication. This is a simulated provider.
const api = { baseUrl: 'http://test.invalid/v1', model: 'synthetic' };
const original = globalThis.fetch;
try {
  globalThis.fetch = async () => {
    throw Error('offline');
  };
  await assert.rejects(performForSeat(ref, 'gift', 'one', api), /offline/);
  assert.deepEqual((await readTable(ref)).turns[0].result, after.turns[0].result);
  globalThis.fetch = async () => {
    await setPaused(ref, true);
    await setPaused(ref, false);
    return Response.json({ choices: [{ message: { content: '过时演出' } }] });
  };
  await assert.rejects(performForSeat(ref, 'gift', 'one', api), /paused or superseded/);
  globalThis.fetch = async () =>
    Response.json({ choices: [{ message: { content: '故意不实的正文：两人都已出局。' } }] });
  const shown = await performForSeat(ref, 'gift', 'one', api);
  assert.equal(shown.prose, shown.ruling);
  assert(shown.ruling.includes('不在你手中'));
  const current = await readTable(ref);
  assert.deepEqual(current.alive, { one: true, two: true });
  assert.equal(current.end, null);
  assert.equal(current.turns[0].status, 'settled');
  assert.equal(current.turns[0].prose.one, shown.ruling);
  assert(current.turns[0].proseDrafts?.one?.includes('两人都已出局'));
  // Replay a real old-format cache from IndexedDB, including after reopening the stored asset.
  current.turns[0].prose.one = '钥匙还在你手中，本局已经结束。';
  delete current.turns[0].proseDrafts;
  await DB.saveAsset(current.key, JSON.stringify(current));
  globalThis.fetch = async () => { throw Error('unexpected provider call'); };
  assert.deepEqual(await performForSeat(ref, 'gift', 'one', api), shown);
  assert.deepEqual(await performForSeat(ref, 'gift', 'one', api), shown);
  assert.equal((await readTable(ref)).turns[0].prose.one, shown.ruling);
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 15));
    return Response.json({ choices: [{message: {content: JSON.stringify({
      echoId: setup.facts[1].id, draft: '一席仍然持有钥匙。'
    })}}]});
  };
  const displays = await Promise.all(Array.from({length: 4}, () => performForSeat(ref, 'gift', 'two', api)));
  assert.equal(calls, 1);
  assert(displays.every((p) => p.prose === '此前的见闻：' + setup.facts[1].text && p.ruling.includes('由你保管')));
  assert.equal((await readTable(ref)).turns[0].status, 'performed');
} finally {
  globalThis.fetch = original;
}
// Returning the key changes the live seat, never the performed handover or its visible evidence.
{
  const replay = await readDecisionForSeat(ref, 'gift', 'two');
  assert.equal(replay.status, 'performed');
  assert.equal(replay.time, 4);
  assert.deepEqual(replay.holdings, ['钥匙']);
  const giveBack: Offer = { id: 'return', title: '归还', at: 9,
    rule: { kind: 'give', item: '钥匙', from: 'two', to: 'one' } };
  const version = await openDecision(ref, giveBack, (await readTable(ref)).version);
  const pending = await readDecisionForSeat(ref, 'return', 'two');
  assert.equal(pending.status, 'pending');
  assert.deepEqual(pending.holdings, ['钥匙']);
  for (const seat of ['one', 'two'] as const) await actOnOffer(ref, 'return', version, seat, 'act');
  assert.deepEqual(await readDecisionForSeat(ref, 'gift', 'two'), replay);
  const now = await readCurrentSeat(ref, 'two');
  assert.deepEqual(now.holdings, []);
  assert.equal(now.time, 9);
  assert(now.facts.some((f) => f.text.includes('归还')));
  assert(!JSON.stringify(replay).includes('归还'));
  assert(!JSON.stringify(await readCurrentSeat(ref, 'one')).includes('青瓷'));
}
// Words belong to their submitting seat. Neither clever fiction nor the interpreter may mint a ruling.
const speechRef = { ...ref, runId: 'speech' };
await createTable(speechRef, setup);
const speechVersion = await openDecision(speechRef, contest, 0);
const second = { id: 'token', version: speechVersion, seat: 'two' as const };
const first = { ...second, seat: 'one' as const };
const answer = (payload: unknown) =>
  Response.json({ choices: [{ message: { content: JSON.stringify(payload) } }] });
try {
  await actOnOffer(speechRef, 'token', speechVersion, 'one', 'act');
  globalThis.fetch = async () => answer({ choice: 'won', result: 'change owner' });
  const strange = '给令牌拍张拓片，再找馆长商量。';
  await assert.rejects(interpretPlayerWords(speechRef, second, strange, api), /Invalid interpretation/);
  const [unclassified] = await readPlayerWords(speechRef, second);
  assert.equal(unclassified.words, strange);
  assert.equal(unclassified.choice, null);
  assert.deepEqual(await readPlayerWords(speechRef, first), []);
  await assert.rejects(confirmPlayerWords(speechRef, second, unclassified.id), /No actionable/);
  globalThis.fetch = async () => answer({ choice: 'act' });
  const inaccurate = await interpretPlayerWords(speechRef, second, strange, api);
  assert.equal(inaccurate.id, unclassified.id);
  await keepPlayerPlan(speechRef, second, inaccurate.id);
  await assert.rejects(confirmPlayerWords(speechRef, second, inaccurate.id), /No actionable/);
  globalThis.fetch = async () => {
    await setPaused(speechRef, true);
    await setPaused(speechRef, false);
    return answer({ choice: 'act' });
  };
  await assert.rejects(interpretPlayerWords(speechRef, second, '也许我自己过去。', api), /Stale/);
  globalThis.fetch = async () => answer({ choice: 'clarify' });
  const question = await interpretPlayerWords(speechRef, second, '那如果我等一会儿呢？', api);
  assert.equal(question.choice, 'clarify');
  await assert.rejects(confirmPlayerWords(speechRef, second, question.id), /No actionable/);
  globalThis.fetch = async (_url, opts) => {
    const packet = JSON.parse(JSON.parse(String(opts?.body)).messages[1].content);
    assert.deepEqual(Object.keys(packet).sort(), ['options', 'scene', 'words']);
    return answer({ choice: 'block' });
  };
  const provider = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async (...args) => {
    requests++;
    await new Promise((resolve) => setTimeout(resolve, 15));
    return provider(...args);
  };
  const [chosen, joined] = await Promise.all([1, 2].map(() =>
    interpretPlayerWords(speechRef, second, '不拿，我拦住对方。', api)));
  assert.equal(requests, 1);
  assert.deepEqual(chosen, joined);
  for (const wrong of [first, { ...second, version: speechVersion + 1 }])
    await assert.rejects(confirmPlayerWords(speechRef, wrong, chosen.id));
  assert.equal((await readTable(speechRef)).turns[0].result, undefined);
  await confirmPlayerWords(speechRef, second, chosen.id);
  await confirmPlayerWords(speechRef, second, chosen.id);
  const done = await readTable(speechRef);
  assert.equal(done.turns[0].result?.code, 'blocked');
  assert.equal(done.turns[0].intents.length, 2);
  const own = await readPlayerWords(speechRef, second);
  assert(own.some((x) => x.words === strange && x.choice === 'new_plan' && !x.confirmed));
  assert.deepEqual(
    own.filter((x) => x.confirmed).map((x) => x.id),
    [chosen.id],
  );
} finally {
  globalThis.fetch = original;
}
// Both seats must reconfirm a partially submitted decision after the stakes change.
{
  const trial = { ...ref, runId: 'consent' };
  await createTable(trial, setup);
  const version = await openDecision(trial, giving, 0);
  const address = { id: giving.id, version, seat: 'one' as const };
  globalThis.fetch = async () => answer({ choice: 'act' });
  try {
    const originalDraft = await interpretPlayerWords(trial, address, '我把钥匙递过去。', api);
    await confirmPlayerWords(trial, address, originalDraft.id);
    const p = { difficulty: 'casual' as const, mortal: { one: false, two: false } };
    await changeAgreement(trial, p, ['one', 'two']);
    const newVersion = (await readDecisionForSeat(trial, giving.id, 'one')).offerVersion;
    assert(newVersion > version);
    assert.deepEqual((await readTable(trial)).turns[0].intents, []);
    await assert.rejects(confirmPlayerWords(trial, address, originalDraft.id), /Wrong decision/);
    const revised = { ...address, version: newVersion };
    await assert.rejects(confirmPlayerWords(trial, revised, originalDraft.id), /No actionable/);
    assert.equal((await readPlayerWords(trial, revised))[0].words, originalDraft.words);
    await actOnOffer(trial, giving.id, newVersion, 'two', 'act');
    assert.equal((await readTable(trial)).items[0].holder, 'one');
    const fresh = await interpretPlayerWords(trial, revised, originalDraft.words, api);
    assert.notEqual(fresh.id, originalDraft.id);
    await confirmPlayerWords(trial, revised, fresh.id);
    assert.equal((await readTable(trial)).items[0].holder, 'two');
  } finally {
    globalThis.fetch = original;
  }
}
console.log(
  'Story kernel: adjudication, scope, simultaneous play, consent, disclosure, retry, pause, ending, and difficulty checks passed (synthetic provider).',
);
