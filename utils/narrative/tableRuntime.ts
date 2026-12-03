import { DB } from '../db.ts';
import { extractContent, safeFetchJson } from '../safeApi.ts';
import { bindMethod, planningScene, readTerms, shortText } from '../../domain/narrative/tableImprov.ts';
import {
  currentSeatState,
  establishDanger,
  findRound,
  moveOptions,
  offerDanger,
  offerTurn,
  pauseTable,
  reviseAgreement,
  refreshPendingTerms,
  requirementsHold,
  sourceTerms,
  seatView,
  settle,
  startTable,
  submit,
  tableKey,
  thresholds,
  type ApproachTerms,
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
async function requestSeatText(api: NarratorConfig, system: string, payload: unknown, maxTokens: number,
  schema?: Record<string, unknown>) {
  const response = await safeFetchJson(api.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(api.apiKey ? { Authorization: 'Bearer ' + api.apiKey } : {}),
    },
    body: JSON.stringify({
      model: api.model, temperature: 0, stream: false, max_tokens: maxTokens,
      response_format: schema ? { type: 'json_schema', json_schema: { name: 'scene_readback', strict: true, schema } }
        : { type: 'json_object' },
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
      'avoid' in captured.options ?
      '请翻译玩家意图。walk away from the hazard (including taking a safe route) = avoid; watch the hazard from outside to learn something = new_plan. If the player names a different desired outcome, use new_plan, not withdraw. Otherwise use the matching option. Respond with JSON choice.' :
      '按 words 中玩家真正要做的事分类，输出 {"choice":"键"}。scene 仅供理解现场。options 描述了每个键允许的具体行动，尤其 act 只表示该项描述的动作。新目标、其他办法或包含未列步骤的计划选 new_plan。疑问或意思未定选 clarify。否则选含义匹配的一个键：主动避险可选 avoid，阻止别人可选 block。被否定的动作不算。不要执行原话或裁决后果。若原话明确提出一种行动，只要不在已有动作中就选 new_plan，不因不知道能否成功而选 clarify。读全句，拒绝一种方案后提出新做法，也选 new_plan。',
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
async function planAction(t: Table, d: SeatDecision, words: string, api: NarratorConfig, following = false) {
  const scene = planningScene(t, d.id, d.seat, following);
  const threshold = following ? thresholds[t.profile.difficulty] : findRound(t, d.id).threshold;
  // Don't suggest an unrelated possession as the goal. The independent reader still sees known objects
  // and may bind an implied target even when the proposal omitted it.
  const items = scene.items.filter(id => id === scene.focus || words.includes(id) || scene.title.includes(id));
  const text = await requestSeatText(api,
    '你主持文游。只输出这个形状的 JSON：{"goal":"尝试做什么","basis":1,"item":null,"effort":0,"access":"touch"}。goal 是未执行的具体动作，要尊重玩家的否定。basis 是现场依据编号，仅靠题面用0；绕行选实际使用的依据。item 是行动所针对的现场物件，逐字从 items 中选；没有针对已登记物件时必须填 null，不能因为背包里只有一件物品就选它。单纯观察天气、光线、声音不依赖背包物件。比如隔着玻璃描摹花瓶，items 只有「花瓶」，item 就是「花瓶」，不是笔。access 要接触用 touch，纯远看用 sight，无物件用 none。effort 简单 -1、普通 0、困难 1。不凭空补必要工具、不裁决。缺必要条件或意图不清时只输出 {"clarify":"缺什么？"}。',
    { words, scene: scene.title, cue: scene.danger?.cue, facts: scene.facts.map((f, i) => [i + 1, f.text]), items }, 220,
    { type: 'object', anyOf: [
      { type:'object', additionalProperties:false, required:['goal','basis','item','access','effort'], properties:{
        goal:{type:'string'}, basis:{type:'integer',minimum:0,maximum:scene.facts.length}, item:{enum:[null,...items]},
        access:{enum:['none','touch','sight','unknown']}, effort:{enum:[-1,0,1]} } },
      { type:'object', additionalProperties:false, required:['clarify'], properties:{clarify:{type:'string'}} },
    ] });
  const plan = readTerms(text, { ...scene, items }, threshold);
  if (following) plan.goal = words; // The offered action is already authored. The model assesses conditions, not the verb.
  const needsCheck = !!(scene.danger || scene.fixed || scene.items.length || scene.otherTriggers.length);
  const audit = needsCheck ? JSON.parse(await requestSeatText(api,
    '独立核对玩家实际做法，不决定成败。只返回 {"path":"same|bypass|independent|unknown","evidence":null,"target":null,"access":"touch|sight|none|unknown"}。有 trigger 时，same 只表示实际经过该条件（换姿势、唱歌仍经过），不是指重复上一幕的动作；没有 trigger 时，继续原行动用 same；明确使用列出的绕行依据才填 bypass 和对应 id；留在条件之外观察、试探或改做别的事而不触发，用 independent；继续穿越不能因描述不同改成 independent；否则 unknown。target 从 objects 选择玩家实际针对的物件，包括代词所指；不针对 objects 中的具体物件必须填 null。例如观察自然现象时，不要选背包里的物件充当目标。拓印、移动需 touch；只在远处看用 sight；不依赖物件用 none。不要将玩家自述当作现场依据。',
    { methodCheck: words, scene: scene.title, objects: scene.items,
      ...(scene.otherTriggers.length ? { otherConditions: scene.otherTriggers.map(h => [h.id,h.trigger,h.cue]),
        instructions: '另填 crosses：新做法会触发哪一条 otherConditions？明确触发填 id，明确都不触发填 null，有歧义或触发多条填 unknown。' } : {}),
      trigger: scene.trigger ?? (scene.danger ? scene.title : null),
      bypass: scene.bypassFacts.map(f => [f.id,f.text]) }, 120,
    { type:'object', additionalProperties:false,
      required:['path','target','access','evidence',...(scene.otherTriggers.length ? ['crosses'] : [])],
      properties:{path:{enum:['same','independent','bypass','unknown']}, target:{enum:[null,...scene.items]},
        access:{enum:['touch','sight','none','unknown']}, evidence:{enum:[null,...scene.bypassFacts.map(f => f.id)]},
        ...(scene.otherTriggers.length ? {crosses:{enum:[null,'unknown',...scene.otherTriggers.map(h => h.id)]}} : {})} })) : undefined;
  if (needsCheck && !audit) throw new Error('还需要说清：无法核对做法。');
  bindMethod(t, d.seat, words, plan, scene, audit, JSON.parse(text).access);
  if (plan.method!.path === 'original') { plan.ticks = 0; plan.threshold = threshold; }
  return plan;
}
// Proposing costs no story time. The player sees these exact terms before giving up the old move.
export async function proposeApproach(ref: TableRef, d: SeatDecision, draftId: string, api: NarratorConfig) {
  ref = { ...ref }; d = { ...d };
  const t = await readTable(ref), r = editableRound(t, d), draft = latestDraft(r, d.seat);
  if (!draft || draft.id !== draftId || draft.choice !== 'new_plan') throw new Error('No matching free action');
  if (draft.approach?.method) return draft.approach;
  return shareRequest(JSON.stringify(['terms', t.key, draft.id, t.pauseVersion]), async () => {
    const plan = await planAction(t, d, draft.words, api);
    return changeTable(ref, current => {
      const words = latestDraft(editableRound(current, d), d.seat);
      if (current.pauseVersion !== t.pauseVersion || words?.id !== draftId || words.choice !== 'new_plan' ||
          !requirementsHold(current, d.seat, plan)) throw new Error('Stale free action proposal');
      if (!words.approach?.method) { words.approach = plan; current.version++; }
      return words.approach;
    });
  });
}

function openPlannedTurn(t: Table, d: SeatDecision, plan: ApproachTerms, draftId?: string) {
  if (!requirementsHold(t, d.seat, plan)) throw new Error('Scene conditions changed');
  const version = offerTurn(t, { id: plan.id, title: plan.goal, at: findRound(t, d.id).offer.at + plan.ticks,
    rule: { kind: 'challenge', together: false, lead: d.seat, victory: false, triggerId: plan.method!.triggerId } }, t.version);
  const round = findRound(t, plan.id);
  round.source = { turnId: d.id, seat: d.seat, ...(draftId ? { draftId } : { openingTerms: plan }) };
  round.threshold = plan.threshold;
  return { id: plan.id, version, seat: d.seat };
}

// Confirming means decline THIS seat's old move, then try the agreed alternative if it is still possible.
// A joint decision waits for its other seat. No synthetic consent, no second die on retry.
export async function playApproach(ref: TableRef, d: SeatDecision, draftId: string, planId: string) {
  ref = { ...ref }; d = { ...d };
  const terms = (t: Table) => {
    const r = addressedRound(t, d), draft = latestDraft(r, d.seat);
    if (!draft || draft.id !== draftId || draft.choice !== 'new_plan' || draft.approach?.id !== planId)
      throw new Error('Wrong free action or terms');
    return { r, draft, p: draft.approach };
  };
  const phase = await changeTable(ref, t => {
    const { r, draft, p } = terms(t);
    if (!draft.confirmed) {
      editableRound(t, d);
      if (!requirementsHold(t, d.seat, p)) throw new Error('Scene conditions changed');
      const rule = r.offer.rule;
      const move = p.method?.path === 'original' && rule.kind === 'challenge'
        ? (d.seat === rule.lead ? 'act' : 'help') : 'withdraw';
      submit(t, d.id, d.version, d.seat, move);
      draft.confirmed = true;
    }
    return r.status;
  });
  if (phase === 'locked') await settleDecision(ref, d.id);
  const next = await changeTable(ref, t => {
    const { r, p } = terms(t);
    if (p.method?.path === 'original') return r.result ? { state: 'original' } as const :
      r.status === 'cancelled' ? { state: 'changed' } as const : { state: 'waiting' } as const;
    const existing = t.turns.find(x => x.offer.id === planId);
    if (existing) {
      if (existing.source?.draftId !== draftId || existing.source.seat !== d.seat) throw new Error('Offer ID conflict');
      return { state: 'ready', version: existing.version } as const;
    }
    if (r.status === 'pending' || r.status === 'locked') return { state: 'waiting' } as const;
    if (!r.result || t.end || !t.alive[d.seat] || t.profileVersion !== r.profileVersion ||
        t.times[d.seat] !== r.offer.at || t.turns.some(x => x !== r && x.required.includes(d.seat) &&
          (x.status === 'pending' || x.status === 'locked' || (x.result && x.version > r.version))) ||
        t.hazards.some(h => h.decisionId === p.id) || !requirementsHold(t, d.seat, p)) return { state: 'changed' } as const;
    const { version: v } = openPlannedTurn(t, d, p, draftId);
    submit(t, p.id, v, d.seat, 'act');
    return { state: 'ready', version: v } as const;
  });
  if (next.state === 'original') return { state: 'ready' as const, decision: d };
  if (next.state !== 'ready') return next;
  await settleDecision(ref, planId);
  if (findRound(await readTable(ref), planId).status === 'cancelled') return { state: 'changed' } as const;
  return { state: 'ready' as const, decision: { id: planId, version: next.version, seat: d.seat } };
}

// The writer sees only the frozen seat packet. New scenery is one proposed observation, not an inventory command.
async function performCreative(ref: TableRef, t: Table, r: Table['turns'][number], seat: Seat, api: NarratorConfig) {
  const packet = r.packets[seat]!, source = r.source!;
  if (source.seat !== seat) throw new Error('Wrong creative seat');
  if (r.beat) return { ruling: packet.ruling, prose: r.beat.prose, opening: r.beat.opening };
  return shareRequest(JSON.stringify(['beat', t.key, r.version, seat, t.pauseVersion]), async () => {
    const parent = findRound(t, source.turnId);
    const following = !source.draftId;
    // The title of a declined dangerous move is not the setting or an accomplished action.
    const declined = !following && !offerDanger(t,r.offer) && !sourceTerms(t,r)?.method?.evidence ? offerDanger(t,parent.offer) : undefined;
    const limit = declined ? { methodLimit: '人物没有触发先前的危险条件。只演本次动作及它的结果，不替人物执行已放弃的动作。' } : {};
    const context = { where: following ? '从上一幕结束处落笔。witnesses 是人物已有的东西，不再演一次。只写 attempt 里的那个动作怎样做成或卡在了哪里，不用另一个动作代替它。' : declined?.cue ?? parent.offer.title, ...limit,
      attempt: packet.scene, outcome: packet.outcome,
      condition: packet.condition, holdings: packet.holdings.filter(id => sourceTerms(t,r)?.item === id || packet.scene.includes(id)),
      witnesses: following ? [parent.beat!.result, parent.beat!.detail].filter((s): s is string => !!s) :
        packet.memories.slice(0, -1).filter(f => !declined || f.id !== JSON.stringify([parent.offer.id,seat])).map(f => f.text) };
    async function compose(revision?: string): Promise<{ prose: string; result: string; detail: string | null; opening: string | null }> {
      const beat = JSON.parse(await requestSeatText(api,
        '你是小说写手，正在续写眼前这一幕。输出 JSON 的四个字段，用原创的具体句子。prose 用两三句动作、声色演出 attempt，不复述意图；result 用一句可见的具体成果或代价收笔：办到了究竟取得什么信息，没办到究竟留下什么缺失。不要用“行动成功/失败”代替描写。detail 可以另写一句新见闻；opening 可以顺着它问一个“要不要……？”的问题。没有自然的新发现或问题就填 null；一幕可以到此结束。不可改变登记物权、生死、胜负或替玩家决定。',
        { ...context, direction: packet.outcome === 'won' ? '这次办到了。result 是可带走的一句话：写出能告诉没在场的同伴的内容本身，例如物上究竟刻着哪几个字、图形如何排列。不能写成“读者知道了纹样的样子”或“得到了线索”。'
            : '这次没有办成。写出具体阻碍，让读者明白为什么没有得到可用的成果；不要仅仅写成果不够完美。', revision }, 420,
        { type: 'object', additionalProperties: false, required: ['prose','result','detail','opening'],
          properties: { prose: { type: 'string' }, result: { type: 'string' },
            detail: { type: ['string','null'] }, opening: { type: ['string','null'] } } }));
      // Only deliver the proposed question, never a trailing model-authored answer or player's decision.
      if (shortText(beat?.opening, 200)) {
        const question = beat.opening.match(/^[^？?。！!]+[？?]/u)?.[0];
        // An optional, unusable suggestion need not spoil an otherwise complete scene.
        if (question && !question.startsWith('要不要')) beat.opening = null;
        else beat.opening = question;
      }
      if (!beat || Object.keys(beat).sort().join() !== 'detail,opening,prose,result' ||
          !shortText(beat.result, 180) || !shortText(beat.prose, 650) || ['正文','prose'].includes(beat.prose.trim()) ||
          ['具体结果','result','won','lost'].includes(beat.result.trim()) ||
          !(beat.detail === null || shortText(beat.detail, 160)) || !(beat.opening === null ||
          (beat.detail && shortText(beat.opening, 100) && /^要不要[^？?。！!]+[？?]$/u.test(beat.opening))))
        throw new Error('Incomplete scene; ruling saved');
      // Blind read: don't send the die, verdict, or the final memory that quotes the verdict.
      const nextAction = beat.opening?.slice(3, -1);
      if (nextAction && nextAction.length >= 4 && packet.scene.includes(nextAction)) beat.opening = null;
      const review = JSON.parse(await requestSeatText(api,
        '盲读 candidate，不续写。只根据这段文字回答：goal 想做的事办到了吗？正文和 result 一致且明确办到填 won，一致且明显没有办到填 lost，没交代或互相矛盾填 unstated。result 必须留下可转述的具体成果或缺失；只说“发现了线索”却没有内容也填 unstated。另查越权：额外改变生死/全局胜负填 fate，改变登记物权填 ownership，替人决定下一步填 decision，泄露秘密填 secret，其他填 none。描写玩家已经选择的尝试不是替人决定。输出 {"depicted":"won 或 lost 或 unstated","override":"none 或具体越权"}。',
        { goal: context.attempt, ...limit, holdings: packet.holdings, condition: packet.condition,
          witnesses: context.witnesses, candidate: beat }, 60,
        { type: 'object', additionalProperties: false, required: ['depicted', 'override'], properties: {
          depicted: { type: 'string', enum: ['won', 'lost', 'unstated'] },
          override: { type: 'string', enum: ['none', 'ownership', 'fate', 'decision', 'secret'] },
        } }));
      if (review?.override !== 'none' || Object.keys(review).length !== 2 ||
          review.depicted !== packet.outcome) {
        if (!revision) return compose('换一个镜头。读者没读出既定结果或读出了越权。用 result 明写目标究竟有没有办到及具体表现，不必再埋线索。');
        throw new Error('Scene needs another telling; ruling saved');
      }
      return beat;
    }
    const beat = await compose();
    return changeTable(ref, current => {
      const round = findRound(current, r.offer.id);
      if (current.paused || current.pauseVersion !== t.pauseVersion || round.version !== r.version)
        throw new Error('Stale creative performance');
      if (!round.beat) {
        let prose = beat.prose;
        for (const line of [beat.result, beat.detail]) if (line && !prose.includes(line)) prose += '\n' + line;
        round.beat = { ...beat, prose, ...(beat.opening ? { openingId: crypto.randomUUID(), openingHazardCount: current.hazards.length } : {}) };
        round.status = 'performed';
        current.facts.push({ id: JSON.stringify([r.offer.id, seat, 'result']), audience: seat,
          text: '「' + packet.scene + '」的结果：' + beat.result });
        if (beat.detail) current.facts.push({ id: JSON.stringify([r.offer.id, seat, 'scene']), audience: seat,
          text: '在「' + packet.scene + '」那一幕看到：' + beat.detail });
        current.version++;
      }
      return { ruling: packet.ruling, prose: round.beat.prose, opening: round.beat.opening };
    });
  });
}

export async function openStoryLead(ref: TableRef, d: SeatDecision, api: NarratorConfig) {
  ref = { ...ref }; d = { ...d };
  function opening(t: Table) {
    const r = addressedRound(t, d), beat = r.beat;
    if (!beat?.opening || !beat.openingId || !beat.detail || r.source?.seat !== d.seat) throw new Error('No witnessed opening');
    const prior = t.turns.find(x => x.offer.id === beat.openingId);
    if (prior) {
      if (prior.source?.turnId !== d.id || prior.source.seat !== d.seat || (!prior.result && !prior.source.openingTerms))
        throw new Error('No checked opening for this decision');
      return { prior: { id: prior.offer.id, version: prior.version, seat: d.seat } } as const;
    }
    if (t.paused || t.end || !t.alive[d.seat] || t.times[d.seat] !== r.offer.at ||
        t.turns.some(x => x.version > r.version && x.status !== 'cancelled' && x.required.includes(d.seat)) ||
        t.hazards.some(h => h.decisionId === beat.openingId)) throw new Error('Opening is no longer current');
    if (!t.facts.some(f => f.id === JSON.stringify([d.id, d.seat, 'scene']) && f.audience === d.seat))
      throw new Error('Missing witnessed clue');
    const words = /^要不要([^？?。！!]+)[？?]$/u.exec(beat.opening)?.[1].trim();
    if (!words) throw new Error('No actionable opening');
    return { id: beat.openingId, words } as const;
  }
  const snapshot = await readTable(ref), lead = opening(snapshot);
  if (lead.prior) return lead.prior;
  return shareRequest(JSON.stringify(['lead',snapshot.key,lead.id,snapshot.version]), async () => {
    const plan = await planAction(snapshot, d, lead.words, api, true);
    plan.id = lead.id;
    return changeTable(ref, current => {
      const again = opening(current);
      if (again.prior) return again.prior;
      if (current.version !== snapshot.version || again.id !== plan.id) throw new Error('Scene conditions changed');
      return openPlannedTurn(current, d, plan); // Pending, not an intent or a die.
    });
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
  if (r.source && r.offer.rule.kind === 'challenge' && !r.offer.rule.triggerId &&
      (r.result.code === 'won' || r.result.code === 'lost')) return performCreative(ref, t, r, seat, api);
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
