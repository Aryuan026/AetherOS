import type { CharacterProfile, Message, MessageRelationshipScope, UserProfile } from '../types';
import { DB } from './db';
import { isChatFailureNotice, messageMatchesRelationshipScope, strictRelationshipScopeForProfile } from './messageContext';

type Cutoffs = Pick<CharacterProfile, 'hideBeforeMessageId' | 'chatHistoryStarts'>;

export const chatScopeKey = (scope: MessageRelationshipScope) =>
    JSON.stringify([scope.progressBundleId, scope.personaMaskId, scope.charId]);

// Never remove a previous global cutoff when changing another relationship.
// A deliberate "restore all" overrides the inherited value for this scope only.
export function chatHistoryStart(char: Cutoffs, scope?: MessageRelationshipScope): number | undefined {
    const value = scope && char.chatHistoryStarts?.[chatScopeKey(scope)];
    if (value === null) return undefined;
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
        ? value : char.hideBeforeMessageId;
}

export function chatHistoryStartsAfterSelection(
    char: Pick<CharacterProfile, 'id' | 'chatHistoryStarts' | 'hideSystemLogs'>,
    scope: MessageRelationshipScope,
    message?: Message,
) {
    if (char.id !== scope.charId || (message && (
        !Number.isSafeInteger(message.id) || message.id < 1 ||
        !isVisibleChatMessage(message, scope, char.hideSystemLogs)
    ))) return;
    return { ...char.chatHistoryStarts, [chatScopeKey(scope)]: message?.id ?? null };
}

export function belongsToChat(message: Message, scope: MessageRelationshipScope) {
    return !message.groupId && messageMatchesRelationshipScope(message, scope)
        && message.metadata?.source !== 'date' && message.metadata?.source !== 'call';
}

export function isVisibleChatMessage(
    message: Message, scope: MessageRelationshipScope, hideSystemLogs?: boolean, fromId?: number,
) {
    return belongsToChat(message, scope)
        && (!fromId || message.id >= fromId)
        && !message.metadata?.proactiveHint && !message.metadata?.hidden
        && !(hideSystemLogs && message.role === 'system' && message.type !== 'score_card');
}

// UI log visibility must not hide genuine system events from summaries.
export function isChatContextMessage(message: Message, scope: MessageRelationshipScope, fromId?: number) {
    return isVisibleChatMessage(message, scope, false, fromId) && !isChatFailureNotice(message);
}

// Calls and dates retain their own history. Private chat used alongside
// them must still respect the same relationship and Chat cutoff.
export function isRelationshipContextMessage(message: Message, scope: MessageRelationshipScope, char: Cutoffs) {
    if (!scope) return false;
    if (message.metadata?.source === 'date' || message.metadata?.source === 'call') {
        return !message.groupId && !message.metadata.hidden && messageMatchesRelationshipScope(message, scope);
    }
    return isChatContextMessage(message, scope, chatHistoryStart(char, scope));
}

// Other surfaces that already consume private conversation must use the
// captured mask and cutoff too. Never refill an empty result by character id.
export async function readRecentRelationshipMessages(char: CharacterProfile, user: UserProfile, limit: number) {
    const scope = strictRelationshipScopeForProfile(char.id, user);
    if (!scope) return [];
    const start = chatHistoryStart(char, scope);
    const rows = await DB.getRecentMessagesByCharId(char.id, limit,
        message => isRelationshipContextMessage(message, scope, char));
    return rows.map(m => projectChatReply(m, start));
}

export function projectChatReply(message: Message, start?: number): Message {
    return start && message.replyTo && !(message.replyTo.id >= start)
        ? { ...message, replyTo: undefined } : message;
}

function acceptStarter(seen: Set<string>, message: Message) {
    if (message.metadata?.source !== 'starter' && typeof message.metadata?.seedId !== 'string') return true;
    const key = JSON.stringify([message.metadata?.seedId || 'starter', message.role, message.type, message.content.trim()]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
}

export function visibleChatRows(
    messages: Message[], scope: MessageRelationshipScope, hideSystemLogs?: boolean, fromId?: number,
) {
    const seen = new Set<string>();
    // Match the newest-first cursor even for a freshly delivered model reply.
    const visible: Message[] = [];
    for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index];
        if (isVisibleChatMessage(message, scope, hideSystemLogs, fromId) && acceptStarter(seen, message)) {
            visible.push(projectChatReply(message, fromId));
        }
    }
    return visible.reverse();
}

// An incoming reply can refresh a shorter tail than the user has scrolled
// through. Keep only a connected prefix, including the "load more" sentinel.
export function mergeChatReplyTail(previous: Message[], rows: Message[], visibleCount: number) {
    if (!rows.length || rows.length > visibleCount) return rows;
    const overlap = previous.findIndex(message => message.id === rows[0].id);
    if (overlap <= 0) return rows;
    return [...previous.slice(Math.max(0, overlap + rows.length - visibleCount - 1), overlap), ...rows];
}

export async function readChatWindow(
    scope: MessageRelationshipScope,
    limit: number,
    options: {
        hideSystemLogs?: boolean;
        fromId?: number;
        beforeId?: number;
        signal?: AbortSignal;
        // The manager pages real records. Only the conversation deduplicates starter rows.
        displayed?: readonly Message[];
    } = {},
) {
    if (!(limit > 0)) return { messages: [], hasMore: false };
    const seen = new Set<string>();
    options.displayed?.forEach(message => acceptStarter(seen, message));
    const rows = await DB.getRecentMessagesByCharId(scope.charId, limit + 1, message =>
        isVisibleChatMessage(message, scope, options.hideSystemLogs, options.fromId)
        && (!options.displayed || acceptStarter(seen, message)), options);
    return { messages: rows.slice(-limit), hasMore: rows.length > limit };
}

// Only the open management sheet requests a total. Count in the background
// without retaining old message bodies, and stop as soon as the sheet closes.
export async function countChatHistory(
    scope: MessageRelationshipScope, hideSystemLogs: boolean | undefined, signal: AbortSignal,
) {
    let count = 0;
    await DB.getRecentMessagesByCharId(scope.charId, 1, message => {
        if (isVisibleChatMessage(message, scope, hideSystemLogs)) count++;
        return false;
    }, { signal });
    return count;
}
