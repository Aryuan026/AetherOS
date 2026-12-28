import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import type { CharacterProfile, Message, MessageRelationshipScope, UserProfile } from '../types.ts';
import {
    buildChatReplyModePrompt,
    DEFAULT_CHAT_REPLY_MODE,
    splitChatReplyText,
} from '../utils/chatReplyMode.ts';
import {
    getChatRelationshipSettingsAssetId,
    loadChatRelationshipSettings,
    saveChatRelationshipSettings,
} from '../utils/chatReplySettings.ts';
import { ChatPrompts } from '../utils/chatPrompts.ts';
import { chatNarrationLines, splitChatBubbles, splitChatNarration } from '../utils/chatNarration.ts';
import { chatAsideTone } from '../components/chat/asideContrast.ts';
import { DB } from '../utils/db.ts';
import {
    getPresentationSourceMessageIds,
    mergeAssistantRepliesForPresentation,
} from '../utils/chatPresentation.ts';

const scopeA: MessageRelationshipScope = {
    progressBundleId: 'bundle-chat-a',
    personaMaskId: 'mask-chat-a',
    charId: 'char-shared',
};
const scopeB: MessageRelationshipScope = {
    ...scopeA,
    personaMaskId: 'mask-chat-b',
};

assert.equal(DEFAULT_CHAT_REPLY_MODE, 'preserve');

const preservePrompt = buildChatReplyModePrompt('preserve');
const textingPrompt = buildChatReplyModePrompt('texting');
const proactivePrompt = buildChatReplyModePrompt('preserve', 'proactive');
assert.match(preservePrompt, /跟随玩家格式/);
assert.match(preservePrompt, /纯对白.*括号动作.*叙述/);
assert.match(preservePrompt, /按内容自然分段/);
assert.match(preservePrompt, /不要模仿玩家的语气、措辞/);
assert.match(preservePrompt, /角色卡/);
assert.doesNotMatch(preservePrompt, /模仿玩家的语言|学习玩家|必须.*动作|强制.*动作|一个完整文本气泡/);
assert.match(textingPrompt, /远程文字聊天/);
assert.match(textingPrompt, /换行分隔/);
assert.equal(proactivePrompt, textingPrompt);

const originalReply = '（抬眼看过来）先别急。\n\n窗外的雨还没停，等我把这句说完。';
assert.deepEqual(splitChatReplyText(originalReply, 'preserve'), [originalReply]);
assert.ok(splitChatReplyText('第一条\n第二条', 'texting').length >= 2);

const fixtureMessage = (
    id: number,
    role: Message['role'],
    content: string,
    timestamp: number,
    metadata: Message['metadata'] = {},
): Message => ({
    id,
    charId: scopeA.charId,
    role,
    type: 'text',
    content,
    timestamp,
    metadata,
});

const legacySplitMessages = [
    fixtureMessage(1, 'user', '宝宝你在吗', 1_000),
    fixtureMessage(2, 'assistant', '在', 2_000),
    fixtureMessage(3, 'assistant', '刚还想着你应该早睡了', 3_500),
    fixtureMessage(4, 'assistant', '结果你比我还不老实', 5_000),
];
const preservedLegacy = mergeAssistantRepliesForPresentation(legacySplitMessages, 'preserve');
assert.equal(preservedLegacy.length, 2);
assert.equal(preservedLegacy[1].content, '在\n刚还想着你应该早睡了\n结果你比我还不老实');
assert.deepEqual(getPresentationSourceMessageIds(preservedLegacy[1]), [2, 3, 4]);
assert.equal(mergeAssistantRepliesForPresentation(legacySplitMessages, 'texting').length, 4);

const explicitResponses = [
    fixtureMessage(5, 'assistant', '第一段', 10_000, { assistantResponseId: 'response-a' }),
    fixtureMessage(6, 'assistant', '第二段', 40_000, { assistantResponseId: 'response-a' }),
    fixtureMessage(7, 'assistant', '另一轮', 40_100, { assistantResponseId: 'response-b' }),
];
const preservedExplicit = mergeAssistantRepliesForPresentation(explicitResponses, 'preserve');
assert.equal(preservedExplicit.length, 2);
assert.equal(preservedExplicit[0].content, '第一段\n第二段');
assert.equal(preservedExplicit[1].content, '另一轮');

const sourcedMessages = [
    fixtureMessage(8, 'assistant', '见面结束', 50_000, { source: 'date' }),
    fixtureMessage(9, 'assistant', '回到聊天', 50_100),
];
assert.equal(mergeAssistantRepliesForPresentation(sourcedMessages, 'preserve').length, 2);

const messageItemSource = readFileSync(new URL('../components/chat/MessageItem.tsx', import.meta.url), 'utf8');
assert.match(messageItemSource, /prev\.msg\.replyTo === next\.msg\.replyTo/);
assert.match(messageItemSource, /avatarMode === 'every_message' \|\| isFirstInGroup/);
assert.doesNotMatch(messageItemSource, /avatarMode === 'every_message' \|\| isLastInGroup/);

Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: new IDBFactory(),
});

const char: CharacterProfile = {
    id: scopeA.charId,
    name: '测试角色',
    avatar: '',
    description: '',
    systemPrompt: '你谨慎、好奇，会根据相处过程逐渐改变看法。',
    memories: [],
};
const user: UserProfile = {
    name: '测试用户',
    avatar: '',
    bio: '',
};
const fullPreservePrompt = await ChatPrompts.buildSystemPrompt(
    char,
    user,
    [],
    [],
    [],
    [],
    undefined,
    undefined,
    { replyMode: 'preserve', delivery: 'interactive' },
);
assert.match(fullPreservePrompt, new RegExp(char.systemPrompt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
assert.match(fullPreservePrompt, /跟随玩家格式/);
assert.match(fullPreservePrompt, /只对齐玩家当前消息的文本结构/);
assert.match(fullPreservePrompt, /自然分段/);
assert.match(fullPreservePrompt, /不模仿玩家的语言风格/);
assert.doesNotMatch(fullPreservePrompt, /本轮表达路由|聊天内轻共演|攻略中、失忆、重逢|必须深爱|默认恋人/);

const fullTextingPrompt = await ChatPrompts.buildSystemPrompt(
    char,
    user,
    [],
    [],
    [],
    [],
    undefined,
    undefined,
    { replyMode: 'texting', delivery: 'interactive' },
);
assert.match(fullTextingPrompt, /只发消息/);
assert.match(fullTextingPrompt, /远程文字聊天/);

assert.notEqual(getChatRelationshipSettingsAssetId(scopeA), getChatRelationshipSettingsAssetId(scopeB));
assert.equal((await loadChatRelationshipSettings(scopeA)).replyMode, 'preserve');
assert.equal((await loadChatRelationshipSettings(scopeA)).actionNarration, false);
await DB.saveAssetRaw(getChatRelationshipSettingsAssetId(scopeA), {
    scope: scopeA, version: 1, replyMode: 'texting', updatedAt: 123,
});
assert.equal((await loadChatRelationshipSettings(scopeA)).splitBubbles, false);
assert.equal((await loadChatRelationshipSettings(scopeA)).actionNarration, false);
assert.equal((await loadChatRelationshipSettings(scopeA)).replyMode, 'texting');
await saveChatRelationshipSettings(scopeA, { replyMode: 'texting', actionNarration: true, splitBubbles: true });
assert.equal((await loadChatRelationshipSettings(scopeA)).splitBubbles, true);
assert.equal((await loadChatRelationshipSettings(scopeB)).splitBubbles, false);
assert.equal((await loadChatRelationshipSettings(scopeA)).actionNarration, true);
assert.equal((await loadChatRelationshipSettings(scopeB)).actionNarration, false);
assert.equal((await loadChatRelationshipSettings(scopeB)).replyMode, 'preserve');
await saveChatRelationshipSettings(scopeA, { replyMode: 'texting', actionNarration: false, splitBubbles: false });
assert.equal((await loadChatRelationshipSettings(scopeA)).splitBubbles, false);
assert.equal((await loadChatRelationshipSettings(scopeA)).actionNarration, false);

assert.deepEqual(splitChatNarration('我在（伸手）过来呀 (眨眼) 🌙'), [
    { text: '我在', aside: false }, { text: '伸手', aside: true },
    { text: '过来呀', aside: false }, { text: '眨眼', aside: true }, { text: '🌙', aside: false },
]);
assert.deepEqual(splitChatNarration('**（抬手）**'), [{ text: '**抬手**', aside: true }]);
for (const cue of ['轻轻笑了笑', '叹了口气', '沉默了一会儿', '窗外下起了雨', '笑', '**抬手**', '看了看手表']) {
    assert.deepEqual(splitChatNarration(`（${cue}）我在呀。`), [
        { text: cue, aside: true }, { text: '我在呀。', aside: false },
    ]);
}
for (const line of [
    '这本书（读了两遍）挺好。', '我喜欢《小王子》（看了两遍）。', '书上说（第二版）。',
    '（按住电源键，等几秒）', '（抬手', '（抬手（慢慢地））', '好呀 (◕‿◕)',
    '按钮（点头）表示同意。', '“我在（抬手）这里。”', '`（抬手）`', '原文（抬手）未改。',
    '**我在（抬手）这里**', '（沉默的羔羊）影评', '（笑话集）上册',
]) assert.equal(splitChatNarration(line), undefined, line);

// Interpret a cue in context, never just from the presence of brackets or a
// possible verb. Reuse the same examples for inline and split-bubble rendering.
for (const [source, expected] of [
    ['（闭上双眼）猜猜看。', ['闭上双眼']],
    ['（深吸一口气）好了。', ['深吸一口气']],
    ['（摊手）好吧。', ['摊手']],
    ['（轻轻咬住嘴唇）没关系。', ['轻轻咬住嘴唇']],
    ['（拿起信封）这是你的。', ['拿起信封']],
    ['（踮脚）够到了。', ['踮脚']],
    ['（双臂交叉）等你。', ['双臂交叉']],
    ['（给小猫系好围巾）走吧。', ['给小猫系好围巾']],
    ['（轻声）**你听。**', ['轻声']],
    ['（挑眉）是你呀。', ['挑眉']],
    ['（点了点头）是明天上午九点。', ['点了点头']],
    ['嗯（蹭袖口）不冷。', ['蹭袖口']],
    ['（从树后钻出来）再猜猜。', ['从树后钻出来']],
    ['（撅嘴）(๑˘³˘๑)💗', ['撅嘴']],
    ['好！（停顿0.75秒）**（掩面）**我来。', ['停顿0.75秒', '**掩面**']],
    ['“第一行\n（伸手）另一行。”我（抬眼）回应。', ['抬眼']],
    ['（微微挑眉）我在。（晃了晃手里的票）', ['微微挑眉', '晃了晃手里的票']],
    ['（抬手）这个词怎么读？', []],
    ['（摊手）是他的招牌动作。', []],
    ['示例：（摇头）可以表达不同意。', []],
    ['（回头）意思是以后再说。', []],
    ['（掩面）是动宾结构。', []],
    ['（小声）**是形容词还是副词？**', []],
    ['（双臂交叉）是这个姿势的名字。', []],
    ['（带图）**是筛选条件。**', []],
    ['（入口）为图例，箭头朝东。', []],
    ['（我在）是这首诗的题目。', []],
    ['（按住录音键，再抬手）开始发送。', []],
    ['（掩面照）两张。', []],
    ['（挑眉笔）一支。', []],
    ['（伸手可及的目标）第一节。', []],
    ['（停顿0.5秒后继续播放）说明。', []],
    ['fn(嘟嘴)', []],
    ['**请（点头）示意**', []],
    ['[问候（挥手）](https://example.org)', []],
    ['标题《第一行\n（点头）第二行》原文。', []],
    ['练习题（顿一顿）在第二页。', []],
    ['第一行\n**第二行。**（入口）为**图例**。', []],
] as const) {
    const blocks = splitChatBubbles(source, true);
    const inline = chatNarrationLines(source).flatMap(line => line ?? []);
    assert.deepEqual(blocks.filter(part => part.aside).map(part => part.text), expected, source);
    assert.deepEqual(inline.filter(part => part.aside).map(part => part.text), expected, source);
    if (!expected.length) assert.deepEqual(blocks, [{ text: source, aside: false }]);
    assert.deepEqual(splitChatBubbles(source, false), [{ text: source, aside: false }]);
}
assert.deepEqual(splitChatNarration('**来呀**（**抿嘴**）*试试*'), [
    { text: '**来呀**', aside: false }, { text: '**抿嘴**', aside: true }, { text: '*试试*', aside: false },
]);

assert.equal(chatAsideTone(18, 24, 50), 'pale');
assert.equal(chatAsideTone(145, 142, 151), 'ink');
assert.equal(chatAsideTone(232, 235, 240), 'slate');

const mixed = '第一句。\n换行。\n\n等我（抬手）一起去。';
assert.deepEqual(splitChatBubbles('“第一行\n（抬手）原文。”\n\n到了（微笑）。', true), [
    { text: '“第一行\n（抬手）原文。”', aside: false }, { text: '到了', aside: false },
    { text: '微笑。', aside: true },
]);
assert.deepEqual(splitChatBubbles('“等等。\n\n（抬手）说到哪了？”\n\n（抿嘴）继续。', true), [
    { text: '“等等。', aside: false }, { text: '（抬手）说到哪了？”', aside: false },
    { text: '抿嘴', aside: true }, { text: '继续。', aside: false },
]);
assert.deepEqual(splitChatBubbles(mixed, false), [
    { text: '第一句。\n换行。', aside: false }, { text: '等我（抬手）一起去。', aside: false },
]);
assert.deepEqual(splitChatBubbles(mixed, true), [
    { text: '第一句。\n换行。', aside: false }, { text: '等我', aside: false },
    { text: '抬手', aside: true }, { text: '一起去。', aside: false },
]);
assert.deepEqual(splitChatBubbles('（笑）\r\n（眨眼）\r\n\r\n。', true), [
    { text: '笑', aside: true }, { text: '眨眼。', aside: true },
]);
const codeBlock = '```txt\n（抬手）\n\n下一行\n```';
assert.deepEqual(splitChatBubbles(codeBlock + '\n\n> （伸手）', true), [
    { text: codeBlock, aside: false }, { text: '> （伸手）', aside: false },
]);
assert.deepEqual(splitChatReplyText(mixed, 'preserve'), [mixed]);

console.log('chat reply mode contract: OK');
