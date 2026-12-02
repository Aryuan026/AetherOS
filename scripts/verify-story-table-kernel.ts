import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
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
    }).code,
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
  assert.equal(settle(t, a.id, noRoll).code, 'avoided');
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
  assert.equal(settle(t, a.id, noRoll).code, 'lost');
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
  await performForSeat(ref, 'gift', 'one', api);
  const current = await readTable(ref);
  assert.deepEqual(current.alive, { one: true, two: true });
  assert.equal(current.end, null);
  assert.equal(current.turns[0].status, 'settled');
  await performForSeat(ref, 'gift', 'two', api);
  assert.equal((await readTable(ref)).turns[0].status, 'performed');
} finally {
  globalThis.fetch = original;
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
  const chosen = await interpretPlayerWords(speechRef, second, '不拿，我拦住对方。', api);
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
console.log(
  'Story kernel: adjudication, scope, simultaneous play, consent, disclosure, retry, pause, ending, and difficulty checks passed (synthetic provider).',
);
