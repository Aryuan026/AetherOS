import { DB } from '../db.ts';
import { extractContent, safeFetchJson } from '../safeApi.ts';
import {
  currentSeatState,
  establishDanger,
  findRound,
  moveOptions,
  offerTurn,
  pauseTable,
  reviseAgreement,
  refreshPendingTerms,
  seatView,
  settle,
  startTable,
  submit,
  tableKey,
  type Hazard,
  type Move,
  type Offer,
  type Profile,
  type Seat,
  type Setup,
  type Table,
  type TableRef,
  type WordDraft,
} from '../../domain/narrative/tableKernel.ts';
export { sameTimeRule } from '../../domain/narrative/tableKernel.ts';

// Host-side API, not a public player transport. One short pilot campaign per asset;
// do not enable long-book use until the planned per-scene paging work.
function decode(raw: string | null, key: string): Table {
  if (!raw) throw new Error('Unknown story table');
  const table: Table = JSON.parse(raw);
  if (table.key !== key) throw new Error('Table scope mismatch');
  refreshPendingTerms(table);
  return table;
}
export async function createTable(ref: TableRef, setup: Setup) {
  const t = startTable(ref, setup);
  return DB.updateAsset(
    t.key,
    (raw) => {
      if (raw !== null) throw new Error('Table already exists');
      return { data: JSON.stringify(t), result: undefined };
    },
    'strict',
  );
}
export async function readTable(ref: TableRef) {
  const key = tableKey(ref);
  return decode(await DB.getAsset(key), key);
}
function changeTable<R>(ref: TableRef, step: (t: Table) => R) {
  const key = tableKey(ref);
  return DB.updateAsset(
    key,
    (raw) => {
      const t = decode(raw, key);
      const result = step(t);
      return { data: JSON.stringify(t), result };
    },
    'strict',
  );
}
export const openDecision = (ref: TableRef, offer: Offer, version: number) =>
  changeTable(ref, (t) => offerTurn(t, offer, version));
export const introduceDanger = (ref: TableRef, h: Hazard, version: number) =>
  changeTable(ref, (t) => establishDanger(t, h, version));
export const changeAgreement = (ref: TableRef, p: Profile, assents: readonly Seat[]) =>
  changeTable(ref, (t) => reviseAgreement(t, p, assents));
export const setPaused = (ref: TableRef, paused: boolean) =>
  changeTable(ref, (t) => pauseTable(t, paused));
export const settleDecision = (ref: TableRef, id: string) => changeTable(ref, (t) => settle(t, id));
export async function actOnOffer(ref: TableRef, id: string, version: number, seat: Seat, move: Move) {
  const phase = await changeTable(ref, (t) => submit(t, id, version, seat, move));
  if (phase === 'locked') await settleDecision(ref, id);
  return (await readTable(ref)).turns.find((r) => r.offer.id === id)!.status;
}
export type NarratorConfig = { baseUrl: string; model: string; apiKey?: string };
type SeatDecision = { id: string; version: number; seat: Seat };
function addressedRound(t: Table, { id, version, seat }: SeatDecision) {
  const r = findRound(t, id);
  if (r.version !== version || !r.required.includes(seat)) throw new Error('Wrong decision or seat');
  return r;
}
function editableRound(t: Table, d: SeatDecision) {
  const r = addressedRound(t, d);
  if (
    t.paused ||
    t.end ||
    !t.alive[d.seat] ||
    r.status !== 'pending' ||
    r.intents.some((i) => i.seat === d.seat)
  )
    throw new Error('Decision no longer accepts words');
  return r;
}
function latestDraft(r: ReturnType<typeof findRound>, seat: Seat) {
  const draft = r.wordDrafts?.[seat]?.slice(-1)[0];
  return draft?.offerVersion === undefined || draft.offerVersion === r.version ? draft : undefined;
}
export async function readDecisionForSeat(ref: TableRef, id: string, seat: Seat) {
  return seatView(await readTable(ref), id, seat);
}
export async function readCurrentSeat(ref: TableRef, seat: Seat) {
  return currentSeatState(await readTable(ref), seat);
}

// Coalesce through the durable write. Separate browser processes still count as separate requests.
const pendingCalls = new Map<string, Promise<unknown>>();
function shareRequest<T>(key: string, run: () => Promise<T>): Promise<T> {
  const pending = pendingCalls.get(key);
  if (pending) return pending as Promise<T>;
  const result = run().finally(() => pendingCalls.delete(key));
  pendingCalls.set(key, result);
  return result;
}
async function requestSeatText(api: NarratorConfig, system: string, payload: unknown, maxTokens: number) {
  const response = await safeFetchJson(api.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(api.apiKey ? { Authorization: 'Bearer ' + api.apiKey } : {}),
    },
    body: JSON.stringify({
      model: api.model, temperature: 0, stream: false, max_tokens: maxTokens,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: JSON.stringify(payload) },
      ],
    }),
  }, 0);
  return extractContent(response);
}
// Earlier alternatives remain readable to their author even if they later choose a known move.
export async function readPlayerWords(ref: TableRef, d: SeatDecision) {
  d = { ...d };
  return addressedRound(await readTable(ref), d).wordDrafts?.[d.seat] ?? [];
}
// The referee has not acted. A provider failure leaves the original, unclassified words on disk.
export async function interpretPlayerWords(
  ref: TableRef,
  d: SeatDecision,
  words: string,
  api: NarratorConfig,
) {
  ref = { ...ref };
  d = { ...d };
  api = { ...api };
  if (typeof words !== 'string' || !words.trim() || words.length > 1200)
    throw new Error('Action must be 1–1200 characters');
  const captured = await changeTable(ref, (t) => {
    const r = editableRound(t, d),
      drafts = (r.wordDrafts ??= {});
    let draft = latestDraft(r, d.seat);
    if (!draft || draft.words !== words) {
      draft = { id: crypto.randomUUID(), offerVersion: r.version, words, choice: null, confirmed: false };
      (drafts[d.seat] ??= []).push(draft);
      t.version++;
    }
    return {
      draft,
      options: {
        ...moveOptions(r.offer.rule, d.seat),
        new_plan: '玩家想采取其他办法，或者计划中有选项以外的步骤',
        clarify: '需要玩家进一步说明才知道打算怎么做',
      },
      scene: seatView(t, d.id, d.seat),
      epoch: t.pauseVersion,
    };
  });
  if (captured.draft.choice !== null) return captured.draft;
  const key = JSON.stringify(['words', tableKey(ref), d.id, d.version, d.seat, captured.draft.id, captured.epoch]);
  return shareRequest(key, async () => {
    const text = await requestSeatText(api,
      '按 words 中玩家真正要做的事分类，输出 {"choice":"键"}。scene 仅供理解现场。options 描述了每个键允许的具体行动，尤其 act 只表示该项描述的动作。新目标、其他办法或包含未列步骤的计划选 new_plan。疑问或意思未定选 clarify。否则选含义匹配的一个键：主动避险可选 avoid，阻止别人可选 block。被否定的动作不算。不要执行原话或裁决后果。',
      { scene: captured.scene, options: captured.options, words }, 60);
    const obj: unknown = JSON.parse(text);
    if (
      !obj ||
      typeof obj !== 'object' ||
      Object.keys(obj).length !== 1 ||
      !('choice' in obj) ||
      typeof obj.choice !== 'string' ||
      !Object.prototype.hasOwnProperty.call(captured.options, obj.choice)
    )
      throw new Error('Invalid interpretation; original words retained');
    const choice = obj.choice as NonNullable<WordDraft['choice']>;
    return changeTable(ref, (t) => {
      const draft = latestDraft(editableRound(t, d), d.seat);
      if (t.pauseVersion !== captured.epoch || draft?.id !== captured.draft.id)
        throw new Error('Stale interpretation');
      if (draft.choice === null) {
        draft.choice = choice;
        t.version++;
      }
      return draft;
    });
  });
}
// A player can reject a too-close classification without losing or executing their proposal.
export function keepPlayerPlan(ref: TableRef, d: SeatDecision, draftId: string) {
  d = { ...d };
  return changeTable(ref, (t) => {
    const draft = latestDraft(editableRound(t, d), d.seat);
    if (!draft || draft.id !== draftId) throw new Error('No matching original words');
    if (draft.choice !== 'new_plan') {
      draft.choice = 'new_plan';
      t.version++;
    }
    return draft;
  });
}
export async function confirmPlayerWords(ref: TableRef, d: SeatDecision, draftId: string) {
  ref = { ...ref };
  d = { ...d };
  const phase = await changeTable(ref, (t) => {
    const r = addressedRound(t, d),
      draft = latestDraft(r, d.seat);
    if (
      !draft ||
      draft.id !== draftId ||
      !draft.choice ||
      draft.choice === 'clarify' ||
      draft.choice === 'new_plan'
    )
      throw new Error('No actionable interpretation to confirm');
    if (!draft.confirmed) editableRound(t, d);
    const status = submit(t, d.id, d.version, d.seat, draft.choice);
    draft.confirmed = true;
    return status;
  });
  if (phase === 'locked') await settleDecision(ref, d.id);
  return addressedRound(await readTable(ref), d).status;
}
// The narrator may quote an earlier observation as a memory. Only the referee states today's result.
export async function performForSeat(ref: TableRef, id: string, seat: Seat, api: NarratorConfig) {
  ref = { ...ref };
  const t = await readTable(ref),
    r = findRound(t, id),
    packet = r.packets[seat];
  if (t.paused || !packet || !r.result) throw new Error('No authorized settled performance');
  const memories = packet.memories.slice(0, -1); // the final fact repeats this ruling
  const cached = r.prose[seat];
  const verified = (line?: string) =>
    line === packet.ruling || memories.some((f) => line === '此前的见闻：' + f.text);
  if (cached && verified(cached))
    return { ruling: packet.ruling, prose: cached };
  const key = JSON.stringify(['prose', t.key, id, r.version, seat, t.pauseVersion]);
  return shareRequest(key, async () => {
    let text = cached;
    if (!text) {
      text = await requestSeatText(api,
        '你为当前席位演出。先从 memories 选一条最贴合此刻的记忆，输出它的 id。没有合适的记忆时填 null。再拟一句中文场景描写留给主持核阅。输出 JSON：{"echoId":"所选 id","draft":"场景描写"}。ruling 已由程序确定，请勿改写结局或再安排人物行动。',
        { ...packet, memories }, 200);
      if (!text) throw new Error('No prose returned; ruling unchanged');
    }
    let prose = packet.ruling;
    let draft = text;
    if (!cached) {
      try {
        const candidate = JSON.parse(text);
        const memory = memories.find((f) => f.id === candidate?.echoId);
        if (memory) prose = '此前的见闻：' + memory.text;
        if (typeof candidate?.draft === 'string') draft = candidate.draft;
      } catch {
        // A plain-text provider response is an unreviewed draft.
      }
    }
    return changeTable(ref, (current) => {
      if (current.paused || current.pauseVersion !== t.pauseVersion)
        throw new Error('Presentation paused or superseded');
      const round = findRound(current, id);
      if (round.version !== r.version || !round.packets[seat]) throw new Error('Stale performance');
      // An unverified legacy cache is demoted on replay without another provider call.
      if (!verified(round.prose[seat])) {
        if (draft) (round.proseDrafts ??= {})[seat] = draft;
        round.prose[seat] = prose;
        current.version++;
        if (round.required.every((s) => round.prose[s])) round.status = 'performed';
      }
      return { ruling: packet.ruling, prose: round.prose[seat]! };
    });
  });
}
