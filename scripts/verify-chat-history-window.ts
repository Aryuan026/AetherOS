import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import type { Message, MessageRelationshipScope } from '../types.ts';
import {
    chatHistoryStart, chatScopeKey, chatHistoryStartsAfterSelection, countChatHistory, isVisibleChatMessage,
    isChatContextMessage, isRelationshipContextMessage, readRecentRelationshipMessages, mergeChatReplyTail, readChatWindow, visibleChatRows,
} from '../utils/chatHistory.ts';
import { DB } from '../utils/db.ts';

const scope = { charId: 'c', personaMaskId: 'p', progressBundleId: 'b' };
const mask = { ...scope, personaMaskId: 'second' };
const bundle = { ...scope, progressBundleId: 'other' };
const other = { ...scope, charId: 'different' };
assert.equal(new Set([scope, mask, bundle, other].map(chatScopeKey)).size, 4);

function row(id: number, relationshipScope: MessageRelationshipScope = scope, meta: Message['metadata'] = {}): Message {
    return {
        id, timestamp: 1_700_000_000_000 + id, charId: relationshipScope.charId, role: 'user',
        content: String(id), type: 'text', metadata: { relationshipScope, temporalClass: 'live', ...meta },
    };
}

const excluded = [
    row(200, mask), row(201, bundle), row(202, other), row(203, scope, { relationshipScope: null }),
    row(204, scope, { source: 'date' }), row(205, scope, { source: 'call' }),
    row(206, scope, { hidden: true }), row(207, scope, { proactiveHint: true }),
    { ...row(208), groupId: 'group' }, { ...row(209), charId: other.charId },
];
const quoted = { ...row(30), replyTo: { id: 29, content: '不该看到', name: '甲' } };
assert.equal(visibleChatRows([quoted], scope, false, 30)[0].replyTo, undefined);
assert.equal(visibleChatRows([quoted], scope)[0].replyTo?.content, '不该看到');
const character = { id: scope.charId, hideBeforeMessageId: 30 };
assert.equal(isRelationshipContextMessage(row(29), scope, character), false);
assert.equal(isRelationshipContextMessage(row(30), mask, character), false);
assert.equal(isRelationshipContextMessage(row(30), scope, character), true);
assert.equal(isRelationshipContextMessage(row(29, scope, { source: 'call' }), scope, character), true);
const scoped = { ...character, chatHistoryStarts: chatHistoryStartsAfterSelection(character, scope, row(87)) };
const withBoth = { ...scoped, chatHistoryStarts: chatHistoryStartsAfterSelection(scoped, mask, row(200, mask)) };
const restored = { ...withBoth, chatHistoryStarts: chatHistoryStartsAfterSelection(withBoth, scope) };
assert.equal(chatHistoryStart(character, scope), 30);
assert.equal(chatHistoryStart(withBoth, scope), 87);
assert.equal(chatHistoryStart(withBoth, mask), 200);
assert.equal(chatHistoryStart(withBoth, bundle), 30);
assert.equal(chatHistoryStart(restored, scope), undefined);
assert.equal(chatHistoryStart(restored, mask), 200);
assert.equal(chatHistoryStart(restored, bundle), 30);
assert.equal(chatHistoryStartsAfterSelection(character, other), undefined);
for (const item of excluded) {
    assert.equal(isVisibleChatMessage(item, scope), false);
    assert.equal(chatHistoryStartsAfterSelection(character, scope, item), undefined);
}

const starter = (id: number): Message => ({ ...row(id, scope, { source: 'starter' }), content: 'welcome' });
const score: Message = { ...row(105), role: 'system', type: 'score_card' };
const notice: Message = { ...row(106, scope, { source: 'chat_connection_error' }), role: 'system' };
const messages = [
    ...Array.from({ length: 100 }, (_, i) => row(i + 1)),
    starter(101), row(102), starter(103), row(104), score, notice,
    ...excluded, ...Array.from({ length: 1100 }, (_, i) => row(300 + i, mask)),
];
const ids = (rows: Message[]) => rows.map(m => m.id);
const seed = async (rows: Message[]) => DB.importFullData({
    version: 1, timestamp: Date.now(), characters: [], messages: rows,
});
await seed(messages);

const profile = {
    activePersonaMaskId: scope.personaMaskId, activeProgressBundleId: scope.progressBundleId,
    personaMasks: [{ id: scope.personaMaskId, progressBundleId: scope.progressBundleId }],
    progressBundles: [{ id: scope.progressBundleId, maskId: scope.personaMaskId }],
} as import('../types').UserProfile;
const companion = { ...character, hideBeforeMessageId: 104 } as import('../types').CharacterProfile;
assert.deepEqual(ids(await readRecentRelationshipMessages(companion, profile, 8)), [104, 105, 204, 205]);
assert.deepEqual(ids(await readRecentRelationshipMessages(companion, profile, 1)), [205]);
assert.deepEqual(await readRecentRelationshipMessages(companion, { ...profile, activePersonaMaskId: 'missing' }, 8), []);

const shown = await readChatWindow(scope, 4, { displayed: [], hideSystemLogs: true });
assert.deepEqual(ids(shown.messages), [102, 103, 104, 105]);
assert.equal(shown.hasMore, true);
const older = await readChatWindow(scope, 30, {
    beforeId: shown.messages[0].id, displayed: shown.messages, fromId: chatHistoryStart(scoped, scope),
});
assert.deepEqual(ids(older.messages), Array.from({ length: 14 }, (_, i) => 87 + i));
assert.equal(older.hasMore, false);
const visible = visibleChatRows(messages, scope, true);
assert.equal(visible.length, 104);
assert.deepEqual(ids(visible.slice(-4)), ids(shown.messages));
assert.deepEqual(ids(messages.filter(m => isChatContextMessage(m, scope, 104))), [104, 105]);
assert.deepEqual(ids(mergeChatReplyTail(visible, [score, notice], 104)), [...ids(visible), notice.id]);
assert.deepEqual(ids(mergeChatReplyTail(visible, [notice], 104)), [notice.id]);
assert.equal((await readChatWindow(scope, 1)).messages[0].id, notice.id);
assert.equal(await countChatHistory(scope, true, new AbortController().signal), 105);
const first = await readChatWindow(scope, 50);
const second = await readChatWindow(scope, 50, { beforeId: first.messages[0].id });
const third = await readChatWindow(scope, 50, { beforeId: second.messages[0].id });
assert.deepEqual(ids([...third.messages, ...second.messages, ...first.messages]), Array.from({ length: 106 }, (_, i) => i + 1));
assert.equal(first.hasMore && second.hasMore && !third.hasMore, true);
assert.deepEqual(ids((await readChatWindow(bundle, 50)).messages), [201]);
assert.deepEqual(ids((await readChatWindow(other, 50)).messages), [202]);

// The same cursor must seek by primary key, stop at a page + sentinel and never getAll.
await seed(Array.from({ length: 10_000 }, (_, i) => row(i + 1)));
const originalGetAll = IDBIndex.prototype.getAll;
const originalContinue = IDBCursor.prototype.continue;
let advances = 0;
IDBIndex.prototype.getAll = () => { throw new Error('Full read in Chat page'); };
IDBCursor.prototype.continue = function (...args) {
    advances++;
    originalContinue.apply(this, args);
};
try {
    const latest = await readChatWindow(scope, 30);
    assert.equal(latest.messages[0].id, 9971);
    assert.equal(latest.hasMore, true);
    assert.equal(advances, 30);
    advances = 0;
    const deep = await readChatWindow(scope, 30, { beforeId: 101 });
    assert.deepEqual(ids(deep.messages), Array.from({ length: 30 }, (_, i) => i + 71));
    assert.equal(advances, 30);
    advances = 0;
    assert.equal((await DB.getRecentMessagesByCharId(scope.charId, 200, m => isVisibleChatMessage(m, scope))).length, 200);
    assert.equal(advances, 199);
    const closing = new AbortController();
    let visited = 0;
    const aborted = await DB.getRecentMessagesByCharId(scope.charId, 30, () => {
        if (++visited === 3) closing.abort();
        return true;
    }, { signal: closing.signal });
    assert.deepEqual(aborted, []);
    assert.equal(visited, 3);
    const closed = await readChatWindow(scope, 50, { signal: closing.signal });
    assert.deepEqual(closed, { messages: [], hasMore: false });
} finally {
    IDBIndex.prototype.getAll = originalGetAll;
    IDBCursor.prototype.continue = originalContinue;
}
console.log('Chat history window OK (scope, cutoffs, visibility, 10k seek, cancellation)');
