import type { Message } from '../types';
import type { HistoryScope } from '../domain/historyImport/types';
import { messageMatchesRelationshipScope } from './messageContext';

export function dateSessionIdOf(message: Message): string | undefined {
    const id = message.metadata?.dateSessionId;
    return typeof id === 'string' && id.trim() ? id : undefined;
}

const byTime = (a: Message, b: Message) => a.timestamp - b.timestamp || a.id - b.id;
const belongsToDate = (m: Message, scope: HistoryScope) =>
    !m.groupId && m.metadata?.source === 'date' && messageMatchesRelationshipScope(m, scope);

// A live meeting always has an explicit identity. Never infer its transcript from a time gap.
export function matchesDateSession(m: Message, scope: HistoryScope, id: string) {
    return !!id && belongsToDate(m, scope) && dateSessionIdOf(m) === id;
}

export function currentDateTurns(rows: Message[], scope: HistoryScope, id: string) {
    return rows.filter(m => matchesDateSession(m, scope, id)).sort(byTime);
}

export function groupDateHistory(rows: Message[], scope: HistoryScope): Message[][] {
    const groups: Message[][] = [];
    const known = new Map<string, Message[]>();
    let legacy: Message[] | undefined;
    for (const m of rows.filter(m => belongsToDate(m, scope)).sort(byTime)) {
        const id = dateSessionIdOf(m);
        if (id) {
            legacy = undefined;
            let group = known.get(id);
            if (!group) { group = []; known.set(id, group); groups.push(group); }
            group.push(m);
        } else {
            if (!legacy || m.metadata?.isOpening || m.timestamp - legacy[legacy.length - 1].timestamp > 30 * 60_000) {
                legacy = []; groups.push(legacy);
            }
            legacy.push(m);
        }
    }
    return groups.sort((a, b) => byTime(b[b.length - 1], a[a.length - 1]));
}

export const dateSceneContinuity = '接着这次见面最后演到的地方。现实中隔了多久，不代表场景已经结束或时间已经跳过；跟随玩家此刻的行动或明确转场。';

export function datePromptHistory(turns: Message[], limit: number) {
    return turns.slice(-limit).map(m => ({
        role: m.role, content: m.type === 'image' ? '[User sent an image]' : m.content,
    }));
}
