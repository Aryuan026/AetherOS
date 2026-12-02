import { DB } from '../db.ts';
import { extractContent, safeFetchJson } from '../safeApi.ts';
import {
  establishDanger,
  findRound,
  offerTurn,
  pauseTable,
  reviseAgreement,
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
} from '../../domain/narrative/tableKernel.ts';

// Host-side API, not a public player transport. One short pilot campaign per asset;
// do not enable long-book use until the planned per-scene paging work.
function decode(raw: string | null, key: string): Table {
  if (!raw) throw new Error('Unknown story table');
  const table: Table = JSON.parse(raw);
  if (table.key !== key) throw new Error('Table scope mismatch');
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
export async function performForSeat(ref: TableRef, id: string, seat: Seat, api: NarratorConfig) {
  const t = await readTable(ref),
    r = findRound(t, id),
    packet = r.packets[seat];
  if (t.paused || !packet || !r.result) throw new Error('No authorized settled performance');
  if (r.prose[seat]) return { ruling: packet.ruling, prose: r.prose[seat]! };
  // This is a fresh conversation. Never pass Table, Rule, intentions, or another seat's output.
  const messages = [
    {
      role: 'system',
      content:
        'ruling 是系统将直接展示给当前玩家的判词，里面的“你”就是当前玩家。判词已经发生。只补一句贴合此刻的中文场景描写；不要安排下一步，不让人物再交接、行动或翻盘。若本局结束，就用环境收束。不必点名私密记忆。',
    },
    { role: 'user', content: JSON.stringify(packet) },
  ];
  const response = await safeFetchJson(
    api.baseUrl.replace(/\/+$/, '') + '/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(api.apiKey ? { Authorization: 'Bearer ' + api.apiKey } : {}),
      },
      body: JSON.stringify({
        model: api.model,
        messages,
        temperature: 0,
        max_tokens: 120,
        stream: false,
      }),
    },
    0,
  );
  const text = extractContent(response);
  if (!text) throw new Error('No prose returned; ruling unchanged');
  return changeTable(ref, (current) => {
    if (current.paused || current.pauseVersion !== t.pauseVersion)
      throw new Error('Presentation paused or superseded');
    const round = findRound(current, id);
    if (round.version !== r.version || !round.packets[seat]) throw new Error('Stale performance');
    if (!round.prose[seat]) {
      round.prose[seat] = text;
      current.version++;
      if (round.required.every((s) => round.prose[s])) round.status = 'performed';
    }
    return { ruling: packet.ruling, prose: round.prose[seat]! };
  });
}
