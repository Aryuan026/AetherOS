import { createHistoryScopeKey, validateHistoryScope } from '../historyImport/contract.ts';
import type { HistoryScope } from '../historyImport/types.ts';
import type { NarrativeRun } from './types.ts';

// Trusted host commands. The table adapter authenticates seats; only seatView goes to actors.
export type Seat = 'one' | 'two';
const seats: readonly Seat[] = ['one', 'two'];
const other = (s: Seat): Seat => (s === 'one' ? 'two' : 'one');
function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Error(why);
}
const label = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && s.length <= 500;
export type TableRef = HistoryScope & Pick<NarrativeRun, 'routeId' | 'branchId'> & { runId: string };
export function tableKey(r: TableRef) {
  check(
    !validateHistoryScope(r).length && [r.routeId, r.branchId, r.runId].every(label),
    'Incomplete table scope',
  );
  return (
    'narrative-table:v1:' +
    [createHistoryScopeKey(r), r.routeId, r.branchId, r.runId].map(encodeURIComponent).join('/')
  );
}
export type Profile = {
  difficulty: 'casual' | 'standard' | 'hard' | 'inferno';
  mortal: Record<Seat, boolean>;
};
// Threshold is code, not a prose adjective. A seat's death permission always wins.
export const thresholds = { casual: 2, standard: 3, hard: 4, inferno: 5 };
export type Fact = { id: string; text: string; audience: Seat | 'public' };
// Attached to a specific decision before players can declare a move, not a bag of
// interchangeable hazards the director may select after seeing a choice.
export type Hazard = { id: string; decisionId: string; cue: string; consequence: 'loss' | 'death';
  trigger?: string; bypassFactIds?: string[] };
export type Item = { id: string; holder: Seat | null; sightFactId?: string };
export type Setup = {
  profile: Profile;
  acceptedBy: Seat[];
  facts: Fact[];
  items: Item[];
  hazards: Hazard[];
};
export type Rule =
  | { kind: 'give'; item: string; from: Seat; to: Seat }
  | { kind: 'contest'; item: string; priority: Seat }
  | {
      kind: 'challenge';
      lead: Seat;
      together: boolean;
      requiresItem?: string;
      triggerId?: string; // An already established physical condition, not a new hazard supplied by the planner.
      certain?: 'won' | 'lost';
      victory: boolean;
    };
export type Offer = { id: string; title: string; at: number; rule: Rule };
export type Move = 'act' | 'withdraw' | 'block' | 'help' | 'avoid';
export type ApproachTerms = {
  id: string; goal: string; basisId: string | null; item: string | null;
  threshold: number; ticks: number;
  method?: { path: 'original' | 'alternative'; access: 'touch' | 'sight' | 'hold' | 'none'; evidence?: string; triggerId?: string; cue?: string };
};
export type StoryBeat = { prose: string; result?: string; detail: string | null; opening: string | null; openingId?: string; openingHazardCount?: number };
export type WordDraft = {
  id: string;
  words: string;
  choice: Move | 'new_plan' | 'clarify' | null;
  confirmed: boolean;
  offerVersion?: number;
  approach?: ApproachTerms;
};
type Intent = { seat: Seat; move: Move };
type Outcome = {
  code: 'transferred' | 'claimed' | 'blocked' | 'passed' | 'avoided' | 'won' | 'lost';
  die?: number;
  changed: string[];
};
type Packet = {
  seat: Seat;
  scene: string;
  ruling: string;
  outcome: Outcome['code'];
  condition: 'alive' | 'out';
  time: number;
  holdings: string[];
  memories: Fact[];
  conclusion: Table['end'];
};
type Round = {
  offer: Offer;
  version: number;
  profileVersion: number;
  hazardCount?: number; // Append-only: never consider hazards authored after the turn was offered.
  required: Seat[];
  threshold: number;
  mortal: Record<Seat, boolean>;
  intents: Intent[];
  wordDrafts?: Partial<Record<Seat, WordDraft[]>>;
  status: 'pending' | 'locked' | 'settled' | 'performed' | 'cancelled';
  waitingForEarlier?: true;
  result?: Outcome;
  packets: Partial<Record<Seat, Packet>>;
  prose: Partial<Record<Seat, string>>;
  proseDrafts?: Partial<Record<Seat, string>>;
  // A creative scene belongs only to this solo attempt. Model text never sets a rule or an outcome.
  source?: { turnId: string; seat: Seat; draftId?: string; openingTerms?: ApproachTerms };
  beat?: StoryBeat;
};
export type Table = Setup & {
  key: string;
  version: number;
  profileVersion: number;
  pauseVersion: number;
  paused: boolean;
  alive: Record<Seat, boolean>;
  times: Record<Seat, number>;
  turns: Round[];
  end: 'won' | 'all_out' | null;
};
function validateProfile(p: Profile) {
  check(
    Object.prototype.hasOwnProperty.call(thresholds, p.difficulty) &&
      seats.every((s) => typeof p.mortal[s] === 'boolean'),
    'Invalid game agreement',
  );
}
export function startTable(ref: TableRef, setup: Setup): Table {
  validateProfile(setup.profile);
  check(
    seats.every((s) => setup.acceptedBy?.includes(s)),
    'Both seats must accept opening terms',
  );
  for (const rows of [setup.items, setup.facts, setup.hazards]) {
    check(
      rows.every((r) => label(r.id)) && new Set(rows.map((r) => r.id)).size === rows.length,
      'Invalid or duplicate world record',
    );
  }
  check(
    setup.facts.every((f) => label(f.text) && (f.audience === 'public' || seats.includes(f.audience))),
    'Invalid fact',
  );
  check(
    setup.items.every((i) => (i.holder === null || seats.includes(i.holder)) &&
      (i.sightFactId === undefined || setup.facts.some(f => f.id === i.sightFactId))),
    'Invalid holder',
  );
  check(
    setup.hazards.every(
      (h) => label(h.decisionId) && label(h.cue) && ['loss', 'death'].includes(h.consequence) && validTrigger(h, setup.facts),
    ) && new Set(setup.hazards.map((h) => h.decisionId)).size === setup.hazards.length,
    'Invalid danger',
  );
  return {
    ...structuredClone(setup),
    key: tableKey(ref),
    version: 0,
    profileVersion: 1,
    pauseVersion: 0,
    paused: false,
    alive: { one: true, two: true },
    times: { one: 0, two: 0 },
    turns: [],
    end: null,
  };
}
export function reviseAgreement(t: Table, p: Profile, assents: readonly Seat[]) {
  check(!t.end && seats.every((s) => assents.includes(s)), 'Both seats must agree');
  validateProfile(p);
  if (p.difficulty === t.profile.difficulty && seats.every((s) => p.mortal[s] === t.profile.mortal[s]))
    return;
  t.profile = structuredClone(p);
  t.profileVersion++;
  t.version++;
  refreshPendingTerms(t);
}
// Also refresh pending decisions loaded from saves written before agreement revisions invalidated offers.
export function refreshPendingTerms(t: Table) {
  for (const r of t.turns) {
    if (r.status !== 'pending' || r.profileVersion === t.profileVersion) continue;
    for (const drafts of Object.values(r.wordDrafts ?? {}))
      for (const draft of drafts) draft.offerVersion ??= r.version;
    r.version = ++t.version;
    r.profileVersion = t.profileVersion;
    r.mortal = { ...t.profile.mortal };
    r.threshold = thresholds[t.profile.difficulty];
    r.intents = [];
  }
}
export function pauseTable(t: Table, pause: boolean) {
  if (t.paused !== pause) {
    t.paused = pause;
    t.pauseVersion++;
    t.version++;
  }
}
function active(t: Table) {
  check(!t.paused && !t.end, 'Table paused or finished');
}
const unfinished = (r: Round) => r.status === 'pending' || r.status === 'locked';
export function findRound(t: Table, id: string) {
  const r = t.turns.find((r) => r.offer.id === id);
  check(r, 'Unknown offer');
  return r;
}
function item(t: Table, id: string) {
  const v = t.items.find((i) => i.id === id);
  check(v, 'Unknown item');
  return v;
}
function validTrigger(h: Hazard, facts: Fact[]) {
  return (h.trigger === undefined || label(h.trigger)) && (h.bypassFactIds === undefined ||
    (label(h.trigger) && Array.isArray(h.bypassFactIds) && h.bypassFactIds.every(id => facts.some(f => f.id === id))));
}
export function requirementsHold(t: Table, seat: Seat, p: ApproachTerms) {
  const canRead = (id: string) => t.facts.some(f => f.id === id && (f.audience === seat || f.audience === 'public'));
  if (!p.method || (p.basisId && !canRead(p.basisId)) || (p.method.evidence && !canRead(p.method.evidence))) return false;
  if (!p.item) return p.method.access === 'none';
  const i = t.items.find(i => i.id === p.item);
  if (!i) return false;
  if (p.method.access === 'sight') return !!i.sightFactId && canRead(i.sightFactId);
  return i.holder === seat || (p.method.access === 'touch' && i.holder === null);
}
export function offerDanger(t: Table, o: Offer) {
  const triggerId = o.rule.kind === 'challenge' ? o.rule.triggerId : undefined;
  return t.hazards.find(h => h.decisionId === o.id) ?? t.hazards.find(h => h.id === triggerId);
}
// Fixed table rule for concurrent offers, known before either seat acts.
export const sameTimeRule = '同一时刻已摆上桌的行动，先处理可能致命的危险，再判通关，再处理普通行动；同类需要排先后时，一席先。';
function stakes(t: Table, o: Offer, required: Seat[], mortal: Profile['mortal']) {
  if (o.rule.kind === 'challenge') {
    const h = offerDanger(t, o);
    if (h?.consequence === 'death' && required.some((s) => mortal[s])) return 0;
    if (!h && o.rule.victory && o.rule.certain !== 'lost') return 1;
  }
  return 2;
}
function wouldBackdateEnding(t: Table, o: Offer, required: Seat[], mortal: Profile['mortal']) {
  if (o.at >= Math.max(t.times.one, t.times.two)) return false;
  const risk = stakes(t, o, required, mortal);
  return risk === 1 || (risk === 0 && seats.every((s) => !t.alive[s] || (required.includes(s) && mortal[s])));
}
// A different future scene may be prepared while an offline seat considers this one.
export function establishDanger(t: Table, h: Hazard, expected: number) {
  active(t);
  check(t.version === expected, 'Stale world version');
  check(!t.turns.some(r => r.offer.id === h.decisionId || r.beat?.openingId === h.decisionId ||
    Object.values(r.wordDrafts ?? {}).some(drafts => drafts.some(d => d.approach?.id === h.decisionId))),
    'Decision already offered');
  check(
    label(h.id) &&
      label(h.decisionId) &&
      label(h.cue) &&
      validTrigger(h, t.facts) &&
      ['loss', 'death'].includes(h.consequence) &&
      !t.hazards.some((x) => x.id === h.id || x.decisionId === h.decisionId),
    'Invalid or existing danger',
  );
  t.hazards.push(structuredClone(h));
  t.version++;
}
export function offerTurn(t: Table, input: Offer, expected: number) {
  active(t);
  check(t.version === expected, 'Stale world version');
  check(
    label(input.id) && label(input.title) && !t.turns.some((r) => r.offer.id === input.id),
    'Invalid or reused offer',
  );
  const rule = input.rule;
  let required: Seat[];
  if (rule.kind === 'give') {
    check(
      seats.includes(rule.from) &&
        other(rule.from) === rule.to &&
        item(t, rule.item).holder === rule.from,
      'Cannot give item',
    );
    required = [rule.from, rule.to];
  } else if (rule.kind === 'contest') {
    check(seats.includes(rule.priority) && item(t, rule.item).holder === null, 'Item not available');
    required = [...seats];
  } else {
    check(
      rule.kind === 'challenge' &&
        seats.includes(rule.lead) &&
        typeof rule.together === 'boolean' &&
        typeof rule.victory === 'boolean',
      'Invalid challenge',
    );
    check(!('hazard' in rule), 'Cannot attach hazards from an offer');
    if (rule.triggerId !== undefined) check(offerDanger(t, input)?.id === rule.triggerId, 'Unknown or conflicting trigger');
    check(
      rule.certain === undefined || (['won', 'lost'].includes(rule.certain) && !offerDanger(t, input)),
      'Conflicting fixed result',
    );
    if (rule.requiresItem !== undefined)
      check(item(t, rule.requiresItem).holder === rule.lead, 'Required item not held');
    required = rule.together ? [rule.lead, other(rule.lead)] : [rule.lead];
  }
  check(rule.kind === 'challenge' || !offerDanger(t, input), 'Danger bound to a different rule');
  check(
    Number.isSafeInteger(input.at) && required.every((s) => t.alive[s] && input.at >= t.times[s]),
    'Unavailable seat or stale story time',
  );
  check(!wouldBackdateEnding(t, input, required, t.profile.mortal),
    'Ending cannot precede settled play; offer it at or after ' + Math.max(t.times.one, t.times.two));
  check(
    !t.turns.some(
      (r) =>
        unfinished(r) &&
        (r.required.some((s) => required.includes(s)) ||
          ('item' in rule && 'item' in r.offer.rule && rule.item === r.offer.rule.item)),
    ),
    'Conflicting decision already open',
  );
  const round: Round = {
    offer: structuredClone(input),
    version: ++t.version,
    profileVersion: t.profileVersion,
    hazardCount: t.hazards.length,
    required,
    threshold: thresholds[t.profile.difficulty],
    mortal: { ...t.profile.mortal },
    intents: [],
    status: 'pending',
    packets: {},
    prose: {},
  };
  t.turns.push(round);
  return round.version;
}
export function currentSeatState(t: Table, s: Seat) {
  check(seats.includes(s), 'Unknown seat');
  return {
    seat: s,
    time: t.times[s],
    condition: t.alive[s] ? ('alive' as const) : ('out' as const),
    holdings: t.items.filter((i) => i.holder === s).map((i) => i.id),
    facts: t.facts.filter((f) => f.audience === 'public' || f.audience === s),
    conclusion: t.end,
  };
}
export function seatView(t: Table, id: string, s: Seat) {
  const r = findRound(t, id);
  check(r.required.includes(s), 'Not addressed to this seat');
  const packet = r.packets[s];
  // No other player's submission, hidden condition, unplayed prose, or director notes.
  const decision = {
    seat: s,
    offerId: id,
    offerVersion: r.version,
    at: r.offer.at,
    title: r.offer.title,
    ownIntent: r.intents.find((i) => i.seat === s)?.move,
    ruling: packet?.ruling,
    status: r.status,
    waitingForEarlier: !!r.waitingForEarlier,
    cue: offerDanger(t, r.offer)?.cue,
    threshold: r.threshold,
    mortality: r.mortal[s],
  };
  if (r.status === 'pending' || r.status === 'locked') {
    const { facts, holdings, condition } = currentSeatState(t, s);
    const p = sourceTerms(t, r);
    return { ...decision, status: r.status, facts, holdings, condition,
      ...(p?.item ? { object: { id: p.item, access: p.method?.access } } : {}) };
  }
  if (r.status === 'cancelled') return { ...decision, status: r.status };
  check(packet, 'Missing frozen seat packet');
  return { ...decision, status: r.status, time: packet.time, condition: packet.condition,
    holdings: packet.holdings, facts: packet.memories, conclusion: packet.conclusion, outcome: packet.outcome };
}
// These are descriptions for this seat, not the private referee rule or the peer's intent.
export function moveOptions(rule: Rule, s: Seat): Partial<Record<Move, string>> {
  const withdraw = '不参加眼前这项行动';
  if (rule.kind === 'give')
    return {
      act: s === rule.from ? '把' + rule.item + '交给对方' : '从对方手里接过' + rule.item,
      withdraw,
    };
  if (rule.kind === 'contest')
    return { act: '自己争取' + rule.item, block: '阻止对方争取' + rule.item, withdraw };
  return s === rule.lead
    ? { act: '按眼前的办法尝试', avoid: '刻意避开眼前的危险，不再尝试这个办法', withdraw }
    : { help: '协助对方尝试', block: '阻止对方尝试', withdraw };
}
export function submit(t: Table, id: string, ver: number, s: Seat, move: Move) {
  const r = findRound(t, id);
  check(r.version === ver && r.required.includes(s), 'Wrong decision or seat');
  const prev = r.intents.find((i) => i.seat === s);
  if (prev) {
    check(prev.move === move, 'Conflicting replay');
    return r.status;
  }
  active(t);
  check(t.alive[s] && r.status === 'pending', 'Decision unavailable');
  check(
    Object.prototype.hasOwnProperty.call(moveOptions(r.offer.rule, s), move),
    'Move not valid for this role',
  );
  r.intents.push({ seat: s, move });
  t.version++;
  if (r.required.every((seat) => r.intents.some((i) => i.seat === seat))) r.status = 'locked';
  return r.status;
}
export function rollD6() {
  const a = new Uint8Array(1);
  do {
    crypto.getRandomValues(a);
  } while (a[0] >= 252);
  return (a[0] % 6) + 1;
}
// Invoked in its own durable transaction, AFTER the locked intents, never from narrator output.
export function settle(t: Table, id: string, roll = rollD6): Outcome | undefined {
  const r = findRound(t, id);
  if (r.result || r.status === 'cancelled') return r.result;
  active(t);
  check(r.status === 'locked', 'Waiting for designated seat');
  // Each seat has at most one open decision, so there can be only one independent peer.
  const peer = t.turns.find((x) => x !== r && unfinished(x));
  if (!peer) return settleLocked(t, r, roll);
  const priority = (x: Round) => stakes(t, x.offer, x.required, x.mortal);
  const mayEndOrKill = (x: Round) => priority(x) < 2 && attemptingChallenge(x);
  if (peer.status === 'pending' && !mayEndOrKill(r) && !mayEndOrKill(peer))
    return settleLocked(t, r, roll);
  const order = peer.offer.at - r.offer.at || priority(peer) - priority(r) ||
    (peer.required[0] === 'one' ? -1 : 1);
  const [first, second] = order < 0 ? [peer, r] : [r, peer];
  if (first.status === 'locked') {
    settleLocked(t, first, roll);
    if (second.status === 'locked') settleLocked(t, second, roll);
  } else if (!r.waitingForEarlier) {
    r.waitingForEarlier = true;
    t.version++;
  }
  return r.result;
}
// A missing intent can still become an attempt; an explicit avoid/withdraw/block cannot.
function attemptingChallenge(r: Round) {
  const rule = r.offer.rule;
  return rule.kind === 'challenge' && !r.intents.some((i) =>
    i.seat === rule.lead ? i.move !== 'act' : i.move === 'block');
}
function cancel(r: Round) {
  delete r.waitingForEarlier;
  r.status = 'cancelled';
}
export function sourceTerms(t: Table, r: Round) {
  const s = r.source;
  return s?.draftId ? findRound(t, s.turnId).wordDrafts?.[s.seat]?.find(d => d.id === s.draftId)?.approach : s?.openingTerms;
}
function settleLocked(t: Table, r: Round, roll: () => number): Outcome | undefined {
  if (r.source && attemptingChallenge(r)) {
    const seat = r.source.seat, plan = sourceTerms(t, r);
    if (!plan || plan.id !== r.offer.id || !requirementsHold(t, seat, plan)) {
      cancel(r); t.version++; return;
    }
  }
  // Recheck the locked terms: a pending offer may have gained mortality, or predate this guard.
  if (attemptingChallenge(r) && wouldBackdateEnding(t, r.offer, r.required, r.mortal)) {
    cancel(r);
    t.version++;
    return;
  }
  const id = r.offer.id;
  const rule = r.offer.rule,
    choice = (s: Seat) => r.intents.find((i) => i.seat === s)?.move;
  const out: Outcome = { code: 'passed', changed: [] };
  const note = (s: string) => out.changed.push(s);
  if (rule.kind === 'give' && r.required.every((s) => choice(s) === 'act')) {
    const obj = item(t, rule.item);
    check(obj.holder === rule.from, 'Holder changed');
    obj.holder = rule.to;
    out.code = 'transferred';
    note(obj.id);
  } else if (rule.kind === 'contest') {
    const claimants = [rule.priority, other(rule.priority)].filter((s) => choice(s) === 'act');
    if (claimants.length) {
      if (r.required.some((s) => choice(s) === 'block')) out.code = 'blocked';
      else {
        const obj = item(t, rule.item);
        check(obj.holder === null, 'Already claimed');
        obj.holder = claimants[0];
        note(obj.id);
        out.code = 'claimed';
      }
    }
  } else if (rule.kind === 'challenge' && choice(rule.lead) !== 'withdraw') {
    if (choice(rule.lead) === 'avoid') out.code = 'avoided';
    else if (choice(other(rule.lead)) === 'block') out.code = 'blocked';
    else {
      const hazard = offerDanger(t, r.offer);
      if (!hazard && !rule.certain) {
        const face = roll();
        check(Number.isInteger(face) && face >= 1 && face <= 6, 'Invalid die');
        out.die = face;
      }
      const helped = choice(other(rule.lead)) === 'help';
      out.code = hazard
        ? 'lost'
        : (rule.certain ?? ((out.die ?? 0) + (helped ? 1 : 0) >= r.threshold ? 'won' : 'lost'));
      if (out.code === 'won' && rule.victory) t.end = 'won';
      if (out.code === 'lost' && hazard?.consequence === 'death') {
        for (const seat of r.required) {
          if ((seat === rule.lead || choice(seat) === 'help') && r.mortal[seat]) {
            t.alive[seat] = false;
            note(seat);
          }
        }
        if (seats.every((s) => !t.alive[s])) t.end = 'all_out';
      }
    }
  }
  for (const s of r.required) t.times[s] = r.offer.at;
  if (t.end) for (const x of t.turns) {
    if (x !== r && unfinished(x)) cancel(x);
  }
  delete r.waitingForEarlier;
  r.result = out;
  r.status = 'settled';
  t.version++;
  for (const s of r.required) {
    const v = currentSeatState(t, s);
    let ruling = {
      passed: '你没有参与这次行动。',
      blocked: '行动受阻，这次没有达成目标。',
      avoided: '危险已被绕开，没有触发。',
      won: '这次行动成功了。',
      lost: '这次行动失败，机会已经错过。',
      claimed: '物件已经有了主人。',
      transferred: '交接已经完成。',
    }[out.code];
    if (rule.kind === 'give' && out.code === 'passed') ruling = '交接没有发生，物品仍在原持有人手中。';
    if (rule.kind === 'give' && out.code === 'transferred')
      ruling =
        s === rule.to
          ? `你已经从对方手里接过${rule.item}，现在由你保管。`
          : `你已经把${rule.item}交给对方，现在不在你手中。`;
    if (rule.kind === 'contest' && out.code === 'claimed')
      ruling = item(t, rule.item).holder === s ? `你取得了${rule.item}。` : `对方取得了${rule.item}。`;
    if (v.condition === 'out') ruling += '你的游戏角色已经死亡。';
    if (t.end === 'all_out') ruling += '两名游戏角色都已出局，本局结束。';
    if (t.end === 'won') ruling += '本局目标已经达成，故事在这里结束。';
    // A historical observation for this witness, not a second source of current ownership.
    const fact: Fact = {
      id: JSON.stringify([r.offer.id, s]),
      audience: s,
      text: `在「${r.offer.title}」这一回合：${ruling}`,
    };
    t.facts.push(fact);
    r.packets[s] = {
      seat: s,
      scene: r.offer.title,
      ruling,
      outcome: out.code,
      condition: v.condition,
      time: t.times[s],
      holdings: v.holdings,
      memories: structuredClone([...v.facts.slice(-7), fact]),
      conclusion: t.end,
    };
  }
  return out;
}
