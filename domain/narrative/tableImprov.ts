import { currentSeatState, findRound, offerDanger, requirementsHold, sourceTerms, type ApproachTerms, type Seat, type Table } from './tableKernel.ts';

// Only the addressed scene, an object already offered to this seat, and its own recent witnesses.
export function planningScene(t: Table, id: string, seat: Seat, following = false) {
  const r = findRound(t, id);
  if (!r.required.includes(seat)) throw new Error('Wrong seat');
  const { facts, holdings } = currentSeatState(t, seat);
  const rule = r.offer.rule;
  const focus = ('item' in rule ? rule.item : rule.requiresItem) ?? sourceTerms(t, r)?.item;
  const attached = offerDanger(t, r.offer);
  const cutoff = (following ? r.beat?.openingHazardCount : undefined) ?? r.hazardCount ?? 0;
  // An old decision-only hazard still has a location in this chain, even without a named trigger.
  const lineage = new Map<string,string>();
  let danger = attached;
  let at = r;
  while (!lineage.has(at.offer.id)) {
    lineage.set(at.offer.id, at.offer.title);
    danger ??= offerDanger(t, at.offer);
    if (!at.source) break;
    at = findRound(t, at.source.turnId);
  }
  const otherTriggers = t.hazards.filter((h,i) => h.id !== danger?.id &&
    ((i < cutoff && h.trigger) || lineage.has(h.decisionId))).map(h => ({...h, trigger: h.trigger ?? lineage.get(h.decisionId)!}));
  const visible = t.items.filter(i => i.sightFactId && facts.some(f => f.id === i.sightFactId));
  // A known object is not necessarily reachable. Don't drop the very evidence a route/access check needs.
  const bypassFacts = facts.filter(f => danger?.bypassFactIds?.includes(f.id) || otherTriggers.some(h => h.bypassFactIds?.includes(f.id)));
  const anchors = facts.filter(f => bypassFacts.includes(f) || visible.some(i => i.sightFactId === f.id));
  const known = t.items.filter(i => facts.some(f => f.text.includes(i.id))).map(i => i.id);
  return { title: r.offer.title, facts: [...new Set([...anchors, ...facts.slice(-8)])],
    items: [...new Set([...holdings, ...visible.map(i => i.id), ...known, ...(focus ? [focus] : [])])],
    focus, mustHold: !following && rule.kind === 'challenge' ? rule.requiresItem : undefined, danger, otherTriggers, bypassFacts,
    reuseRuling: !following && (!!attached || !danger),
    trigger: danger?.trigger ?? (danger && lineage.get(danger.decisionId)),
    fixed: !following && rule.kind === 'challenge' && (!!rule.certain || rule.victory) };
}
export const shortText = (s: unknown, max: number): s is string =>
  typeof s === 'string' && s.trim().length > 0 && s.length <= max;

export function readTerms(raw: string, scene: ReturnType<typeof planningScene>, threshold: number): ApproachTerms {
  const p = JSON.parse(raw);
  if (p && Object.keys(p).length === 1 && shortText(p.clarify, 180))
    throw new Error('还需要说清：' + p.clarify);
  if (!p || !['basis,effort,goal,item','access,basis,effort,goal,item'].includes(Object.keys(p).sort().join()) ||
      (p.access !== undefined && !['touch','sight','none','unknown'].includes(p.access)) ||
      !shortText(p.goal, 100) || ![-1, 0, 1].includes(p.effort) ||
      !Number.isInteger(p.basis) || p.basis < 0 || p.basis > scene.facts.length ||
      !(p.item === null || scene.items.includes(p.item)))
    throw new Error('Invalid proposed conditions; original words retained');
  return { id: crypto.randomUUID(), goal: p.goal.trim(), basisId: scene.facts[p.basis - 1]?.id ?? null,
    item: p.item, ticks: p.effort + 2, threshold: Math.min(6, Math.max(1, threshold + p.effort)) };
}

export function bindMethod(t: Table, seat: Seat, words: string, p: ApproachTerms, scene: ReturnType<typeof planningScene>,
  audit?: { path: string; access: string; evidence: string | null; target: string | null; crosses?: string | null }, proposedAccess?: string) {
  if (audit && (!['same','bypass','independent','unknown'].includes(audit.path) ||
    !['touch','sight','none'].includes(audit.access) ||
    !(audit.target === null || scene.items.includes(audit.target)))) throw new Error('还需要说清：这个办法作用在哪里？');
  const named = t.items.map(i => i.id).filter(id => words.includes(id) || p.goal.includes(id));
  if (named.some(id => !scene.items.includes(id))) throw new Error('还需要说清：在这里凭什么完成这一步？');
  const targets = new Set([...named, ...(p.item ? [p.item] : []), ...(audit?.target ? [audit.target] : []),
    ...(scene.mustHold ? [scene.mustHold] : [])]);
  if (targets.size > 1) throw new Error('还需要说清：这一步先对哪件物品做什么？');
  p.item = [...targets][0] ?? scene.focus ?? null;
  const method: NonNullable<ApproachTerms['method']> = { path: 'alternative',
    access: scene.mustHold ? 'hold' : p.item ? 'touch' : 'none' };
  // A literal contradiction is worth clarifying; mentioning what one explicitly won't do isn't a crossing.
  const affirms = (trigger: string) => [p.goal, words].some(text => text.split(trigger).slice(0, -1)
    .some(prefix => !/(?:不|没有|不会|不再|不打算|不准备)$/u.test(prefix)));
  if (audit?.path === 'bypass') {
    const hazards = scene.danger ? [scene.danger] : scene.otherTriggers;
    if (!audit.evidence || audit.evidence !== p.basisId || !hazards.some(h => h.bypassFactIds?.includes(p.basisId!)) ||
        !scene.bypassFacts.some(f => f.id === p.basisId)) throw new Error('还需要说清：绕行依据在哪里？');
    method.evidence = audit.evidence;
  } else if (scene.danger || scene.fixed) {
    if (audit?.path === 'same') {
      if (scene.reuseRuling) method.path = 'original';
      else { method.triggerId = scene.danger!.id; method.cue = scene.danger!.cue; }
    }
    else if (audit?.path !== 'independent' || (scene.danger?.trigger && affirms(scene.danger.trigger)))
      throw new Error('还需要说清：具体走哪条路，现场有什么依据？原话已保留。');
  }
  if (scene.otherTriggers.length && audit?.crosses !== null) {
    const h = scene.otherTriggers.find(h => h.id === audit?.crosses);
    if (!h || method.path === 'original' || method.triggerId) throw new Error('还需要说清：这条路经过哪里？');
    method.triggerId = h.id;
    method.cue = h.cue;
  }
  if (!method.triggerId && scene.otherTriggers.some(h => h.trigger && affirms(h.trigger) &&
      !(audit?.evidence === p.basisId && p.basisId && h.bypassFactIds?.includes(p.basisId))))
    throw new Error('还需要说清：这个做法与现场的既有条件是否冲突？');
  if (audit && !scene.mustHold) {
    if (audit.access === 'sight' && !p.item && !audit.target && !targets.size) {
      method.access = 'none'; // Looking at weather or light needs no registered object.
    } else if (audit.access === 'sight' && p.item) {
      const fact = t.items.find(i => i.id === p.item)?.sightFactId;
      if (proposedAccess !== 'sight' || !fact || !scene.facts.some(f => f.id === fact)) throw new Error('还需要说清：这里能看清目标吗？');
      method.access = 'sight';
    } else if (audit.access === 'none' && !targets.size && (!scene.focus || proposedAccess === 'none')) { p.item = null; method.access = 'none'; }
    else if (!p.item || (audit.access !== 'touch' && !(audit.access === 'none' && proposedAccess === 'touch' && named.includes(p.item))))
      throw new Error('还需要说清：是否需要接触目标物？'); // Disagreement never waives an explicit contact requirement.
  }
  p.method = method;
  if (!requirementsHold(t, seat, p)) throw new Error('Scene conditions changed');
  return p;
}
