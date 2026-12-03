import { currentSeatState, findRound, offerDanger, requirementsHold, type ApproachTerms, type Seat, type Table } from './tableKernel.ts';

// Only the addressed scene, an object already offered to this seat, and its own recent witnesses.
export function planningScene(t: Table, id: string, seat: Seat) {
  const r = findRound(t, id);
  if (!r.required.includes(seat)) throw new Error('Wrong seat');
  const { facts, holdings } = currentSeatState(t, seat);
  const rule = r.offer.rule;
  const focus = 'item' in rule ? rule.item : rule.requiresItem;
  const danger = offerDanger(t, r.offer);
  const otherTriggers = t.hazards.slice(0, r.hazardCount ?? 0).filter(h => h.trigger && h.id !== danger?.id);
  const visible = t.items.filter(i => i.sightFactId && facts.some(f => f.id === i.sightFactId));
  // A known object is not necessarily reachable. Don't drop the very evidence a route/access check needs.
  const anchors = facts.filter(f => danger?.bypassFactIds?.includes(f.id) || visible.some(i => i.sightFactId === f.id));
  return { title: r.offer.title, facts: [...new Set([...anchors, ...facts.slice(-8)])],
    items: [...new Set([...holdings, ...visible.map(i => i.id), ...(focus ? [focus] : [])])],
    focus, mustHold: rule.kind === 'challenge' ? rule.requiresItem : undefined, danger, otherTriggers,
    fixed: rule.kind === 'challenge' && (!!rule.certain || rule.victory) };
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
  if (scene.danger || scene.fixed) {
    if (audit?.path === 'same') method.path = 'original';
    else if (audit?.path === 'bypass' && audit.evidence && audit.evidence === p.basisId && scene.danger?.bypassFactIds?.includes(audit.evidence) &&
      scene.facts.some(f => f.id === audit.evidence)) method.evidence = audit.evidence;
    else if (scene.danger || audit?.path !== 'independent') throw new Error('还需要说清：具体走哪条路，现场有什么依据？原话已保留。');
  }
  if (scene.otherTriggers.length && audit?.crosses !== null) {
    const h = scene.otherTriggers.find(h => h.id === audit?.crosses);
    if (!h || method.path === 'original') throw new Error('还需要说清：这条路经过哪里？');
    method.triggerId = h.id;
    method.cue = h.cue;
  }
  if (!method.triggerId && scene.otherTriggers.some(h => h.trigger && p.goal.includes(h.trigger) &&
      !(audit?.evidence === p.basisId && p.basisId && h.bypassFactIds?.includes(p.basisId))))
    throw new Error('还需要说清：这个做法与现场的既有条件是否冲突？');
  if (audit && !scene.mustHold) {
    if (audit.access === 'sight' && p.item) {
      const fact = t.items.find(i => i.id === p.item)?.sightFactId;
      if (proposedAccess !== 'sight' || !fact || !scene.facts.some(f => f.id === fact)) throw new Error('还需要说清：这里能看清目标吗？');
      method.access = 'sight';
    } else if (audit.access === 'none' && !targets.size && (!scene.focus || proposedAccess === 'none')) { p.item = null; method.access = 'none'; }
    else if (!p.item || audit.access !== 'touch') throw new Error('还需要说清：是否需要接触目标物？');
  }
  p.method = method;
  if (!requirementsHold(t, seat, p)) throw new Error('Scene conditions changed');
  return p;
}
