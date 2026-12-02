import { currentSeatState, findRound, type ApproachTerms, type Seat, type Table } from './tableKernel.ts';

// Only the addressed scene, an object already offered to this seat, and its own recent witnesses.
export function planningScene(t: Table, id: string, seat: Seat) {
  const r = findRound(t, id);
  if (!r.required.includes(seat)) throw new Error('Wrong seat');
  const { facts, holdings } = currentSeatState(t, seat);
  const rule = r.offer.rule;
  return { title: r.offer.title, facts: facts.slice(-8), items: [...new Set([
    ...holdings, ...('item' in rule && t.items.some(i => i.id === rule.item && i.holder === null) ? [rule.item] : []),
  ])] };
}
export const shortText = (s: unknown, max: number): s is string =>
  typeof s === 'string' && s.trim().length > 0 && s.length <= max;

export function readTerms(raw: string, scene: ReturnType<typeof planningScene>, threshold: number): ApproachTerms {
  const p = JSON.parse(raw);
  if (p && Object.keys(p).length === 1 && shortText(p.clarify, 180))
    throw new Error('还需要说清：' + p.clarify);
  if (!p || Object.keys(p).sort().join() !== 'basis,effort,goal,item' ||
      !shortText(p.goal, 100) || ![-1, 0, 1].includes(p.effort) ||
      !Number.isInteger(p.basis) || p.basis < 0 || p.basis > scene.facts.length ||
      !(p.item === null || scene.items.includes(p.item)))
    throw new Error('Invalid proposed conditions; original words retained');
  return { id: crypto.randomUUID(), goal: p.goal.trim(), basisId: scene.facts[p.basis - 1]?.id ?? null,
    item: p.item, ticks: p.effort + 2, threshold: Math.min(6, Math.max(1, threshold + p.effort)) };
}

export function requirementsHold(t: Table, seat: Seat, p: ApproachTerms) {
  return (!p.basisId || t.facts.some(f => f.id === p.basisId && (f.audience === seat || f.audience === 'public'))) &&
    (!p.item || t.items.some(i => i.id === p.item && (i.holder === null || i.holder === seat)));
}
