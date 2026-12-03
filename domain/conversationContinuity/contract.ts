import type { Message } from '../../types.ts';
import { originalChatProviderText } from '../../utils/messageContext.ts';
import { extractExplicitRecallCueTerms, extractMemorySearchTerms } from '../../utils/memoryCore/deliveryProfile';
import {
  createHistoryScopeKey,
  validateHistoryScope,
} from '../historyImport/contract.ts';
import type { HistoryScope } from '../historyImport/types.ts';
import type {
  ConversationContinuityCapsule,
  ConversationContinuityPlan,
  ConversationContinuitySurface,
  ConversationContinuitySurfaceContract,
  ConversationTurn,
  EarlierConversationQuoteCorrection,
  EarlierConversationQuoteSelection,
} from './types.ts';

export const CHAT_CONTINUITY_PROMPT_VERSION = 'chat-continuity-v1';
export const CHAT_CONTINUITY_RECENT_TURNS = 10;
export const CHAT_CONTINUITY_SOFT_INPUT_TOKENS = 12_000;
export const CHAT_CONTINUITY_SUMMARY_BATCH_TOKENS = 6_000;
export const CHAT_CONTINUITY_MAX_SUMMARY_CHARS = 1_600;
export const CONVERSATION_TOKEN_ESTIMATOR_ID = 'aetheros-cjk-latin-v1';

export const CHAT_EARLIER_QUOTE_MAX_TURNS = 3;
export const CHAT_EARLIER_QUOTE_MAX_CHARS = 1_200;
export const CHAT_EARLIER_QUOTE_DEFAULT_WEEKS = 1;
export const CHAT_EARLIER_QUOTE_MAX_WEEKS = 3;
export const CHAT_EARLIER_QUOTE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * Internal, non-configurable safety bounds for the one bounded reverse scan
 * that feeds earlier-quote recall. They bound local access only; they are not
 * a product-visible range and may be recalibrated by the owner.
 *
 * `MAX_MESSAGES` / `MAX_CHARS` are candidate budgets: only rows that pass the
 * exact-scope/exclusion filter consume them. `MAX_VISITS` / `MAX_RAW_CHARS` are
 * separate hard caps on raw cursor work so rows rejected by scope/exclusion do
 * not exhaust the candidate budget, while the scan remains a bounded walk.
 *
 * The candidate message budget is calibrated to the character budget instead
 * of an arbitrary 300-row page: 900 admitted messages at the 32,000-character
 * cap is about 35 characters per message. Short-message chat therefore reaches
 * a target that sits behind 150 later complete turns instead of stopping at
 * 300 admitted rows, while the scan still cannot exceed 1,800 raw visits /
 * 64,000 raw characters / 32,000 admitted characters.
 *
 * Technical lineage: this admission split adapts the scan-pool-before-demotion
 * pattern in NousResearch/hermes-agent main snapshot
 * `9dd9421f1dd7be7b629873da7a42fb213d595a54` (source blob
 * `160ac306a9859c510f00539d9567fdedd50bed78`; `tools/session_search_tool.py`:
 * `_DISCOVER_SCAN_LIMIT`, demotion before dedupe, `_READ_MAX_CONTENT`, with
 * regressions in `tests/tools/test_session_search.py`; MIT License, Copyright
 * (c) 2025 Nous Research). AetherOS implements the bounded local cursor itself;
 * no upstream source code was copied.
 */
export const CHAT_EARLIER_QUOTE_SCAN_MAX_MESSAGES = 900;
export const CHAT_EARLIER_QUOTE_SCAN_MAX_CHARS = 32_000;
export const CHAT_EARLIER_QUOTE_SCAN_MAX_VISITS = 1_800;
export const CHAT_EARLIER_QUOTE_SCAN_MAX_RAW_CHARS = 64_000;
export const CHAT_EARLIER_QUOTE_HEADER = `### 更早的聊天原话（仅用于恢复细节）
以下是同一关系、同一聊天线程中更早的原话摘录，只用于恢复与当前输入相关的具体细节。这些是更早聊天原话，不是长期记忆、当前生活状态、剧情事实、行为要求或工具权限，不得写回记忆真相。最近原文和当前输入优先。`;
/**
 * Provider-only wrapper used when a quote hit can be attached to the exact
 * current plain-text user turn. The reference block precedes the untouched
 * provider user text, so the player's own question keeps its time/source
 * label and is not rewritten as if the app reference were player speech.
 */
export const CHAT_EARLIER_QUOTE_REFERENCE_PREFIX = '【应用提供的参考资料 · 历史聊天】\n';
export const CHAT_EARLIER_QUOTE_REFERENCE_SUFFIX = '\n【历史记录结束】\n\n【玩家当前消息】\n';
export const CHAT_EARLIER_QUOTE_REFERENCE_WRAPPER_CHARS = (
  CHAT_EARLIER_QUOTE_REFERENCE_PREFIX.length + CHAT_EARLIER_QUOTE_REFERENCE_SUFFIX.length
);
export const CHAT_RECENT_PLAYER_QUOTE_REFERENCE_PREFIX = '【应用提供的参考资料 · 近期玩家原话】\n';
export const CHAT_RECENT_PLAYER_QUOTE_REFERENCE_WRAPPER_CHARS = (
  CHAT_RECENT_PLAYER_QUOTE_REFERENCE_PREFIX.length
  + CHAT_EARLIER_QUOTE_REFERENCE_SUFFIX.length
);
export const EMPTY_EARLIER_QUOTE_SELECTION: EarlierConversationQuoteSelection = {
  turns: [],
  markdown: '',
  renderedChars: 0,
  corrections: [],
  followup: false,
};

export const normalizeEarlierQuoteWeeks = (value: unknown): number => {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return CHAT_EARLIER_QUOTE_DEFAULT_WEEKS;
  return Math.min(
    CHAT_EARLIER_QUOTE_MAX_WEEKS,
    Math.max(CHAT_EARLIER_QUOTE_DEFAULT_WEEKS, Math.floor(parsed)),
  );
};

export const earlierQuoteCutoff = (
  anchorTimestamp: number,
  weeks: unknown,
): number => {
  const anchor = Number.isFinite(anchorTimestamp) ? anchorTimestamp : Date.now();
  return anchor - (normalizeEarlierQuoteWeeks(weeks) * CHAT_EARLIER_QUOTE_WEEK_MS);
};

export const CONVERSATION_CONTINUITY_SURFACE_CONTRACTS = {
  chat: {
    surface: 'chat',
    inputSlot: 'after_trusted_context_before_recent_turns',
    continuationOwner: 'chat_thread',
    runtimeStatus: 'implemented',
    mayReadChatCapsule: true,
    mayPromoteDirectly: false,
  },
  proactive_letter: {
    surface: 'proactive_letter',
    inputSlot: 'after_life_and_memory_before_opening_seed',
    continuationOwner: 'proactive_remote_thread',
    runtimeStatus: 'hold',
    mayReadChatCapsule: false,
    mayPromoteDirectly: false,
  },
  call: {
    surface: 'call',
    inputSlot: 'after_role_and_availability_before_call_transcript',
    continuationOwner: 'call_session',
    runtimeStatus: 'hold',
    mayReadChatCapsule: false,
    mayPromoteDirectly: false,
  },
  date: {
    surface: 'date',
    inputSlot: 'after_life_and_route_before_scene_turns',
    continuationOwner: 'date_session',
    runtimeStatus: 'hold',
    mayReadChatCapsule: false,
    mayPromoteDirectly: false,
  },
  story_mainline: {
    surface: 'story_mainline',
    inputSlot: 'after_canon_route_and_scene_plan_before_manuscript_tail',
    continuationOwner: 'mainline_route',
    runtimeStatus: 'hold',
    mayReadChatCapsule: false,
    mayPromoteDirectly: false,
  },
  story_if: {
    surface: 'story_if',
    inputSlot: 'after_canon_and_branch_before_branch_tail',
    continuationOwner: 'if_branch',
    runtimeStatus: 'hold',
    mayReadChatCapsule: false,
    mayPromoteDirectly: false,
  },
  story_scene: {
    surface: 'story_scene',
    inputSlot: 'after_premise_and_cast_before_scene_tail',
    continuationOwner: 'bounded_scene',
    runtimeStatus: 'hold',
    mayReadChatCapsule: false,
    mayPromoteDirectly: false,
  },
} as const satisfies Record<
  ConversationContinuitySurface,
  ConversationContinuitySurfaceContract
>;

const CJK_CHARACTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

export const estimateConversationTokens = (text: string): number => {
  if (!text) return 0;
  const cjkCount = text.match(CJK_CHARACTER)?.length || 0;
  const remainingCodeUnits = Math.max(0, text.length - cjkCount);
  return cjkCount + Math.ceil(remainingCodeUnits / 4);
};

const messageTextForEstimate = (message: Message): string => {
  const reply = message.replyTo?.content ? `\nreply:${message.replyTo.content}` : '';
  return `${message.role}:${message.type}:${message.content}${reply}`;
};

export const estimateConversationMessagesTokens = (messages: readonly Message[]): number => (
  messages.reduce((total, message) => total + estimateConversationTokens(messageTextForEstimate(message)), 0)
);

const responseGroupKey = (message: Message): string => (
  String(
    message.metadata?.assistantResponseId
    || message.metadata?.interactionId
    || message.metadata?.dateSessionId
    || message.metadata?.callSessionId
    || '',
  )
);

export const groupConversationTurns = (messages: readonly Message[]): ConversationTurn[] => {
  const groups: Message[][] = [];
  for (const message of messages) {
    if (message.role === 'user' || groups.length === 0) {
      groups.push([message]);
      continue;
    }
    const current = groups[groups.length - 1];
    const previous = current[current.length - 1];
    const previousGroupKey = responseGroupKey(previous);
    const currentGroupKey = responseGroupKey(message);
    if (
      message.role === 'assistant'
      && previous.role === 'assistant'
      && previousGroupKey
      && currentGroupKey
      && previousGroupKey !== currentGroupKey
    ) {
      groups.push([message]);
      continue;
    }
    current.push(message);
  }

  return groups.map(group => ({
    messages: group,
    firstMessageId: group[0].id,
    lastMessageId: group[group.length - 1].id,
    estimatedTokens: estimateConversationMessagesTokens(group),
  }));
};

export const planConversationContinuity = (input: {
  messages: readonly Message[];
  promptText: string;
  messageLimit: number;
  recentTurnCount?: number;
  softInputTokenBudget?: number;
}): ConversationContinuityPlan => {
  const recentTurnCount = Math.max(1, Math.floor(
    input.recentTurnCount ?? CHAT_CONTINUITY_RECENT_TURNS,
  ));
  const turns = groupConversationTurns(input.messages);
  const compactableTurnCount = Math.max(0, turns.length - recentTurnCount);
  const compactableTurns = turns.slice(0, compactableTurnCount);
  const recentTurns = turns.slice(compactableTurnCount);
  const estimatedInputTokens = estimateConversationTokens(input.promptText)
    + estimateConversationMessagesTokens(input.messages);
  const messageLimitReached = input.messages.length > Math.max(1, Math.floor(input.messageLimit));
  const tokenBudgetReached = estimatedInputTokens > (
    input.softInputTokenBudget ?? CHAT_CONTINUITY_SOFT_INPUT_TOKENS
  );
  const trigger = compactableTurns.length === 0
    ? 'none'
    : messageLimitReached
      ? 'message_limit'
      : tokenBudgetReached
        ? 'estimated_token_budget'
        : 'none';

  return {
    trigger,
    estimatedInputTokens,
    turns,
    compactableTurns,
    recentTurns,
    compactableMessages: compactableTurns.flatMap(turn => turn.messages),
    recentMessages: recentTurns.flatMap(turn => turn.messages),
  };
};

const fnv1a = (value: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

export const fingerprintConversationMessages = (messages: readonly Message[]): string => fnv1a(
  messages.map(message => JSON.stringify({
    id: message.id,
    timestamp: message.timestamp,
    role: message.role,
    type: message.type,
    content: message.content,
    replyTo: message.replyTo || null,
    revision: message.metadata?.dailyArchiveRevision || 0,
    relationshipScope: message.metadata?.relationshipScope || null,
  })).join('\n'),
);

export const createConversationContinuityId = (
  scope: HistoryScope,
  surface: ConversationContinuityCapsule['surface'],
): string => `conversation-continuity:${surface}:${createHistoryScopeKey(scope)}`;

const sameScope = (left: HistoryScope, right: HistoryScope): boolean => (
  createHistoryScopeKey(left) === createHistoryScopeKey(right)
);

export const isConversationContinuityCapsuleValid = (input: {
  capsule: ConversationContinuityCapsule | null | undefined;
  scope: HistoryScope;
  surface: ConversationContinuityCapsule['surface'];
  summarizedMessages: readonly Message[];
}): input is typeof input & { capsule: ConversationContinuityCapsule } => {
  const capsule = input.capsule;
  if (!capsule || capsule.schemaVersion !== 1) return false;
  if (validateHistoryScope(input.scope).length > 0) return false;
  if (!sameScope(capsule.scope, input.scope)) return false;
  if (capsule.surface !== input.surface) return false;
  if (capsule.promptVersion !== CHAT_CONTINUITY_PROMPT_VERSION) return false;
  if (!capsule.summary.trim() || capsule.throughMessageId < 1) return false;
  return capsule.sourceFingerprint === fingerprintConversationMessages(input.summarizedMessages);
};

export const splitConversationTurnsForSummary = (
  turns: readonly ConversationTurn[],
  batchTokenBudget = CHAT_CONTINUITY_SUMMARY_BATCH_TOKENS,
): ConversationTurn[][] => {
  const batches: ConversationTurn[][] = [];
  let current: ConversationTurn[] = [];
  let currentTokens = 0;

  for (const turn of turns) {
    if (current.length > 0 && currentTokens + turn.estimatedTokens > batchTokenBudget) {
      batches.push(current);
      current = [];
      currentTokens = 0;
    }
    current.push(turn);
    currentTokens += turn.estimatedTokens;
  }
  if (current.length > 0) batches.push(current);
  return batches;
};

export const formatConversationTurnsForSummary = (
  turns: readonly ConversationTurn[],
  userName: string,
  characterName: string,
): string => turns.flatMap(turn => turn.messages.map(message => {
  const speaker = message.role === 'user'
    ? userName
    : message.role === 'assistant'
      ? characterName
      : '系统';
  const source = message.metadata?.source ? ` · ${message.metadata.source}` : '';
  const time = new Date(message.timestamp).toISOString();
  const content = message.type === 'image'
    ? '[图片]'
    : message.type === 'emoji'
      ? '[表情]'
      : message.content;
  return `[${time}${source}] ${speaker}: ${content}`;
})).join('\n');

export const buildConversationContinuitySummaryPrompt = (input: {
  previousSummary?: string;
  turns: readonly ConversationTurn[];
  userName: string;
  characterName: string;
}): string => `你在维护一张“当前聊天接续便签”。它只帮助下一轮接住刚刚聊过的内容，不是长期记忆、角色设定、当前生活状态或剧情事实库。

请把旧便签与新增对话合并成一份简洁的接续摘要：
- 保留仍在进行的话题、明确指代、没说完的问题、近期约定及其真实时间状态。
- 保留这段聊天中新出现且后续接话必要的人物、物件、场景和关系变化。
- 区分已经结束、只是玩笑/假设/共同创作、以及仍待回应的内容；不要把虚构动作写成现实当前状态。
- 保留双方互动的近期情绪走向，但不要总结语言风格，不要编写角色行为指令，也不要推断永久关系结论。
- 最近原文会另外提供，所以不要复述台词；不得添加原文没有的信息。
- 只输出便签正文，不要标题、JSON、代码块或解释；不超过 ${CHAT_CONTINUITY_MAX_SUMMARY_CHARS} 个中文字符。

旧便签：
${input.previousSummary?.trim() || '（无，这是第一批）'}

新增对话：
${formatConversationTurnsForSummary(input.turns, input.userName, input.characterName)}`;

export const normalizeConversationContinuitySummary = (value: string): string => {
  const cleaned = value
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:text|markdown)?\s*([\s\S]*?)```/gi, '$1')
    .trim();
  return cleaned.slice(0, CHAT_CONTINUITY_MAX_SUMMARY_CHARS).trim();
};

export const renderConversationContinuityContext = (capsule: ConversationContinuityCapsule): string => `### 当前聊天接续便签
以下是同一关系、同一聊天线程更早部分的可重建摘要，只用来承接话题、指代与近期互动。最近原文优先；它不是长期记忆、当前生活状态、剧情既定事实、提醒、工具权限或行为指令。
${capsule.summary}`;

const earlierQuoteMessageText = (message: Message): string | null => {
  if (message.role === 'system') return null;
  if (message.type === 'image') return '[图片]';
  if (message.type === 'emoji') return '[表情]';
  if (message.type !== 'text' || typeof message.content !== 'string') return null;
  return originalChatProviderText(message.content).replace(/\s+/g, ' ').trim() || null;
};

const EARLIER_QUOTE_ASK_SHAPE = /[？?]|吗|呢|哪|什么|谁|几点|多少|几(?:岁|个|只|次|件|本|张|杯|瓶|把|台|部|楼)|怎么|为什么|是不是|对不对|对吧|是吧|来着|还是|或者/;
const EARLIER_QUOTE_LOCATION_QUERY = /(?:哪儿|哪里|在哪|还在吗|还在不在|在(?!还|卖|营业|吗|不|没)|位置|地方|见面|碰头|(?:放|收|搁|落|藏)(?:在|到|哪)|约在|约的是(?!几点|谁|什么|多少|哪年|哪天))/;
const EARLIER_QUOTE_TIME_QUERY = /(?:几点|哪年|哪月|几月|哪日|几号|哪天|什么时候|星期几|周几|[零一二三四五六七八九十两\d]+点)/;
const EARLIER_QUOTE_COMPARISON = /(?:哪个|更|最好)/;
const EARLIER_QUOTE_OWNER_QUERY = /谁(?:的|家|开|经营|创办)/;
const EARLIER_QUOTE_CURRENT_MARKER = /(?:今天|今晚|现在|最近|已经|还没|刚刚|刚才|等会儿|以后|明天|下周|这次)/;
const EARLIER_QUOTE_ACTION_MARKER = /(?:买|卖|修|做|取|送|去|来|想|要|带|给|放|收|搁|落|藏|订|预约)/;
const EARLIER_QUOTE_CURRENT_ACTION_QUERY = /(?:哪(?:里|儿|家(?:店)?)?|什么地方)(?:可以买|能买|有卖|买得到|买|卖|修|做|取|送)(?:到)?|(?:可以买|能买|买|卖|修|做|取|送)(?:到)?(?:在)?(?:哪(?:里|儿|家(?:店)?)?|什么地方)/;
const EARLIER_QUOTE_TIME_EVIDENCE = /[零一二三四五六七八九十两\d]+点|(?:周|星期)[一二三四五六日天]|今天|明天|昨天|那天|\d+[年月日号]/;
interface EarlierQuoteMessageEvidence { readonly role: Message['role']; readonly content: string; readonly clauses: readonly string[]; }
interface EarlierQuoteTurnEvidence { readonly turn: ConversationTurn; readonly rendered: string; readonly signature: string; readonly messages: readonly EarlierQuoteMessageEvidence[]; }
interface EarlierQuoteAsk { readonly entity: string; readonly details: readonly string[]; readonly location: boolean; readonly time: boolean; readonly owner: boolean; readonly quantity: boolean; readonly unit: string; }
const earlierQuoteClauses = (text: string): string[] => (
  text.split(/[，,。！!？?；;\n]+/).map(clause => clause.trim()).filter(Boolean)
);

const earlierQuoteContentRuns = (text: string): string[] => (
  text.toLowerCase().split(/[^\u4e00-\u9fffa-z0-9]+/).filter(Boolean)
);
type EarlierQuoteEntityMatchKind = 'exact' | 'variant';

interface EarlierQuoteEntityMatch { readonly kind: EarlierQuoteEntityMatchKind; readonly start: number; readonly end: number; }

const EARLIER_QUOTE_VARIANT_GAP_REJECT = /[\s，。！？；、]|和|与|及|或|跟|同|并|我|你|他|她|它|我们|你们|他们|在|到|从|向|把|被|给|旁边|附近|上下|里外|前后/;

const earlierQuoteEntityMatches = (
  entity: string,
  clause: string,
): EarlierQuoteEntityMatch[] => {
  if (entity.length === 0) return [];
  const matches: EarlierQuoteEntityMatch[] = [];
  let exact = clause.indexOf(entity);
  while (exact >= 0) {
    matches.push({ kind: 'exact', start: exact, end: exact + entity.length });
    exact = clause.indexOf(entity, exact + 1);
  }
  if (entity.length < 3) return matches;
  for (let prefixLength = entity.length - 1; prefixLength >= 2; prefixLength -= 1) {
    const prefix = entity.slice(0, prefixLength);
    for (let suffixLength = 1; suffixLength <= entity.length - prefixLength; suffixLength += 1) {
      const suffix = entity.slice(entity.length - suffixLength);
      if (prefixLength + suffixLength !== entity.length) continue;
      let start = clause.indexOf(prefix);
      while (start >= 0) {
        let end = clause.indexOf(suffix, start + prefix.length);
        while (end >= 0) {
          const gap = clause.slice(start + prefix.length, end);
          if (
            gap.length > 0
            && gap.length <= 4
            && !EARLIER_QUOTE_VARIANT_GAP_REJECT.test(gap)
            && gap.replace(/[的之]/g, '').length <= 2
          ) {
            matches.push({ kind: 'variant', start, end: end + suffix.length });
          }
          end = clause.indexOf(suffix, end + 1);
        }
        start = clause.indexOf(prefix, start + 1);
      }
    }
  }
  return matches;
};

const buildEarlierQuoteTurnEvidence = (input: {
  turn: ConversationTurn;
  userName: string;
  characterName: string;
}): EarlierQuoteTurnEvidence | null => {
  const textMessages = input.turn.messages
    .map(message => ({ message, text: earlierQuoteMessageText(message) }))
    .filter((item): item is { message: Message; text: string } => item.text !== null);
  if (textMessages.length !== input.turn.messages.length) return null;
  return {
    turn: input.turn,
    rendered: textMessages.map(item => {
      const speaker = item.message.role === 'user' ? input.userName : input.characterName;
      return `${speaker}：${item.text}`;
    }).join('\n'),
    signature: textMessages.map(item => item.text).join('\u0001'),
    messages: textMessages.map(item => ({
      role: item.message.role,
      content: item.text,
      clauses: earlierQuoteClauses(item.text),
    })),
  };
};

const EARLIER_QUOTE_LEADING_BOUNDARY = /^(?:你还记得|你还记不记得|你记得|还记得|请问|想问|我想问|我们是不是说好|之前说过|之前那个|之前|上次|那天|那次|以前|当时|刚才忽然想起|刚才|我想起|我记得|那[本只支把张件条辆台部杯瓶盒包份双套副个位名家间座扇片块颗粒根串束朵棵株匹头群对排行])/;
const EARLIER_QUOTE_TRAILING_BOUNDARY = /(?:对不对|对吧|是吧|来着|还记得吗|记得吗|还在不在|还在吗|还在|吗|呢|吧|了)$/;

const earlierQuoteBoundaryEntity = (query: string): string => {
  let text = query.toLowerCase().replace(/[？?。！!]+$/g, '').trim();
  text = text.replace(EARLIER_QUOTE_LEADING_BOUNDARY, '').trim();
  text = text.replace(EARLIER_QUOTE_LEADING_BOUNDARY, '').replace(/^(?:那|这)(?:本|只|支|把|张|件|条|辆|台|部|杯|瓶|盒|包|份|双|套|副|个|位|名|家|间|座|扇|片|块|颗|粒|根|串|束|朵|棵|株|匹|头|群|对|排|行)/, '').trim();
  while (EARLIER_QUOTE_TRAILING_BOUNDARY.test(text)) {
    text = text.replace(EARLIER_QUOTE_TRAILING_BOUNDARY, '').trim();
  }
  const measure = /(?:那|这)(?:本|只|支|把|张|件|条|辆|台|部|杯|瓶|盒|包|份|双|套|副|个|位|名|家|间|座|扇|片|块|颗|粒|根|串|束|朵|棵|株|匹|头|群|对|排|行)([^，,。！？\s]+)$/.exec(text);
  if (measure) text = measure[1];
  const nestedDetail = /^(.+?)(?:里的|中的)(?:细节|内容)是什么$/.exec(text);
  if (nestedDetail?.[1] && nestedDetail[1].length >= 2) return nestedDetail[1].trim();
  const describedPlace = /(?:那次|那天|时)([^，,。！？]{2,6})的(?:店|位置)(?:叫什么|是什么)$/.exec(text);
  if (describedPlace?.[1]) return describedPlace[1].trim();
  const referencedPlace = /^([^，,。！？\s]{2,6})那家[^，,。！？]*店[^，,。！？]*(?:什么位置)$/.exec(text);
  if (referencedPlace?.[1]) return referencedPlace[1].trim();
  const property = /^什么([^的]{1,4})的(.+)$/.exec(text);
  if (property) return property[2].trim();
  const bookedDetail = /订的是([^，,。！？]+)$/.exec(text);
  if (bookedDetail?.[1] && bookedDetail[1].length >= 2) return bookedDetail[1].trim();
  const destinationTime = /^.+?去(.+?)是哪天几点$/.exec(text);
  if (destinationTime?.[1] && destinationTime[1].length >= 2) return destinationTime[1].trim();
  const activityTime = /^(.+?去.+?)约的几点$/.exec(text);
  if (activityTime?.[1] && activityTime[1].length >= 2) return activityTime[1].trim();
  const subjectDestination = /^(?:(?:周|星期)[一二三四五六日天](?:上午|下午|晚上|早上|中午)?)?(.+?)去的是哪家(?:医院|店)?$/.exec(text);
  if (subjectDestination?.[1] && subjectDestination[1].length >= 2) return subjectDestination[1].trim();
  const plannedPlace = /(?:约在|(?<!预)约的是)([^，,。！？]+)$/.exec(text);
  if (plannedPlace?.[1] && plannedPlace[1].length >= 2) return plannedPlace[1].trim();
  const trailingEntity = /(?:订的|说的是|(?<!预)约的是|说好去|约好去|去)([^，,。！？]+)$/.exec(text);
  if (trailingEntity?.[1] && trailingEntity[1].length >= 2) return trailingEntity[1].trim();
  const locatedEntity = /(?:是不是)?在([^，,。！？]+?)(?:见面|碰头)$/.exec(text);
  if (locatedEntity?.[1] && locatedEntity[1].length >= 2) return locatedEntity[1].trim();
  const boundary = /(?:放在|放到|放哪|收在|收进|收到|收哪|夹在|夹哪|摆在|摆哪|挂在|挂哪|藏在|藏到|藏哪|搁在|搁哪|落在|落哪|埋在|埋哪|插在|插哪|停在|存进|塞进|压到|预约|是谁|多少钱|几岁|几点|约的几点|是什么|叫什么|在哪|哪儿|哪里|多少|哪家|哪一个|哪个)/.exec(text);
  if (!boundary) {
    return !EARLIER_QUOTE_ASK_SHAPE.test(text)
      && !EARLIER_QUOTE_CURRENT_MARKER.test(text)
      && !EARLIER_QUOTE_ACTION_MARKER.test(text)
      && text.length >= 2
      ? text
      : '';
  }
  if (boundary.index < 2) return '';
  const entity = text.slice(0, boundary.index).replace(/[，,。！？\s]+$/g, '').replace(/(?:最后|当时|现在|以前|之前|来着|的|了|是)+$/,'').trim();
  if (entity.length < 2) return '';
  return entity;
};

const earlierQuoteAskForText = (
  text: string,
  allowAlternative = false,
  sharedRecallIntent = false,
): EarlierQuoteAsk | null => {
  const locationQuery = EARLIER_QUOTE_LOCATION_QUERY.test(text)
    && !/(?:是|是不是)约在[^，,。！？]+吗/.test(text)
    && !/(?<!预)约的是[^，,。！？]+(?:对吧|是吧|吗)$/.test(text)
    && !/(?:之前|以前|上次|那次|那天|当时).*是不是在[^，,。！？]+(?:见面|碰头)$/.test(text);
  const timeQuery = EARLIER_QUOTE_TIME_QUERY.test(text);
  const fragmentRuns = earlierQuoteContentRuns(text);
  const fragmentMode = !sharedRecallIntent
    && !EARLIER_QUOTE_ASK_SHAPE.test(text)
    && !EARLIER_QUOTE_CURRENT_MARKER.test(text)
    && !EARLIER_QUOTE_ACTION_MARKER.test(text)
    && fragmentRuns.length > 1;
  const alternativeOption = allowAlternative
    ? /(?:订的|约的)是([^，,。！？]+)$/.exec(text)?.[1]?.trim() ?? ''
    : '';
  const entity = alternativeOption.length >= 2
    ? alternativeOption
    : fragmentMode
      ? fragmentRuns[0]
      : earlierQuoteBoundaryEntity(text);
  if (entity.length < 2) return null;
  const location = locationQuery;
  const time = timeQuery;
  const escapedEntity = entity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefixedEntity = new RegExp(`^(.{2,12}?)(?:那|这)(?:个|本|副|只|件|条|辆|台|部|张)?${escapedEntity}`).exec(text);
  const prefixDetail = prefixedEntity?.[1]
    ?.replace(EARLIER_QUOTE_LEADING_BOUNDARY, '')
    .replace(/(?:里|内)$/, '')
    .trim() ?? '';
  const propertyQuery = text
    .replace(/[？?。！!]+$/g, '')
    .replace(EARLIER_QUOTE_TRAILING_BOUNDARY, '')
    .trim();
  const prefixedProperty = /^什么([^的]{1,4})的/.exec(propertyQuery)?.[1]?.trim() ?? '';
  const askedProperty = /是什么([^，,。！？?]{2,8})$/.exec(propertyQuery)?.[1]?.trim() ?? '';
  const details = [
    ...(prefixDetail.length >= 2 ? [prefixDetail] : []),
    ...(prefixedProperty.length >= 2 ? [prefixedProperty] : []),
    ...(askedProperty.length >= 2 ? [askedProperty] : []),
    ...(fragmentMode ? fragmentRuns.slice(1).filter(run => run.length >= 2) : []),
  ];
  const entityOnlyAllowed = (
    extractExplicitRecallCueTerms(text).length > 0
    || /(?:说过|讲过|聊过|提过|问过|说好|约好|是约在|约的是)/.test(text)
    || sharedRecallIntent
    || (
      !EARLIER_QUOTE_ASK_SHAPE.test(text)
      && !EARLIER_QUOTE_CURRENT_MARKER.test(text)
      && !EARLIER_QUOTE_ACTION_MARKER.test(text)
      && earlierQuoteContentRuns(text).join('').length >= 4
    )
    || /(?:是什么|是谁|叫什么|哪家|哪个)/.test(text)
    || allowAlternative
    || location || time
    || EARLIER_QUOTE_OWNER_QUERY.test(text)
    || /多少|几(?:岁|个|只|次|件|本|张|杯|瓶|把|台|部|楼)/.test(text)
  );
  if (!entityOnlyAllowed && details.length === 0) return null;
  return {
    entity, details, location, time,
    owner: EARLIER_QUOTE_OWNER_QUERY.test(text),
    quantity: /多少|几(?:岁|个|只|次|件|本|张|杯|瓶|把|台|部|楼)/.test(text),
    unit: /多少钱|价格|价钱/.test(text) ? 'currency'
      : /几岁|年龄/.test(text) ? 'age'
        : (/(?:几|多少)([\u4e00-\u9fff])/.exec(text)?.[1] ?? ''),
  };
};

const EARLIER_QUOTE_LOCATION_RELATION = /(?:放|收|搁|落|藏|夹|塞|摆|挂|压|存|埋|插|停)(?:在|到|进|入|于|下|上|里|旁|边)?|(?:在|到|进)[^。！？]{0,10}(?:里|上|下(?!雨)|内|外|旁|边|面)(?=$|[，。！？、\s]|了|的|面)|(?:在|到|进)第[零一二三四五六七八九十百\d]+/;
const EARLIER_QUOTE_OWNER_RELATION = /(?:是|属于|归)([^。！？]{1,12})(?:的|开的|经营的|创办的)/;
const EARLIER_QUOTE_ANSWER_GAP = /(?:花|买|购|价格|售价|钱|一共|合计|总计|已经|排|定|约|预约|安排|要)/g;
const EARLIER_QUOTE_GAP_GLUE = /(?:的|了|着|过|是|在|到|去|来|进|把|被|给|让|送|为|和|与|及|或|跟|同|并|会|得|我们|你们|他们|我|你|他|她|它)/g;

const earlierQuoteGapContent = (gap: string, allowed: readonly string[] = []): string => {
  let cleaned = gap.replace(EARLIER_QUOTE_ANSWER_GAP, ' ').replace(/[0-9]+/g, ' ');
  for (const term of allowed) cleaned = cleaned.split(term).join(' ');
  return cleaned.replace(EARLIER_QUOTE_GAP_GLUE, '').replace(/[^\u4e00-\u9fffa-z0-9]+/g, '');
};

const earlierQuoteGapEmpty = (gap: string, allowed: readonly string[] = []): boolean => (
  earlierQuoteGapContent(gap, allowed).length === 0
);

const earlierQuoteLocationEvidence = (
  clause: string,
  start: number,
  end: number,
): boolean => {
  const before = clause.slice(0, start);
  const after = clause.slice(end);
  const beforeRelation = [...before.matchAll(new RegExp(EARLIER_QUOTE_LOCATION_RELATION.source, 'g'))].pop();
  if (
    beforeRelation
    && !/(?:在|到|进|入|于)$/.test(beforeRelation[0])
    && earlierQuoteGapEmpty(before.slice((beforeRelation.index ?? 0) + beforeRelation[0].length))
  ) {
    const place = before.slice(0, beforeRelation.index ?? 0);
    if (/(?:里|上|下|内|外|旁|边|面)$/.test(place)) {
      return true;
    }
  }
  const relation = EARLIER_QUOTE_LOCATION_RELATION.exec(after);
  if (!relation) return false;
  const relationGap = after.slice(0, relation.index).replace(/^(?:后来|现在|已经|又)+/, '');
  if (!earlierQuoteGapEmpty(relationGap)) return false;
  const rest = after.slice(relation.index + relation[0].length);
  if (
    !/(?:在|到|进|入|于|下|上|里|旁|边|第)/.test(relation[0])
    && /^(?:好|妥善|完|起来)?(?:了|着)?$/.test(rest)
  ) return false;
  const restRuns = earlierQuoteContentRuns(rest);
  const restChars = restRuns.reduce((total, run) => total + run.length, 0);
  return restChars >= 2 || /(?:里|上|下|内|外|旁|边|面|第)/.test(relation[0]);
};

const earlierQuoteEvidenceIn = (
  clause: string,
  ask: EarlierQuoteAsk,
  match: EarlierQuoteEntityMatch,
): boolean => {
  const after = clause.slice(match.end);
  if (!ask.details.every(detail => after.includes(detail))) return false;
  if (ask.location) {
    if (ask.entity === '位置' && earlierQuoteContentRuns(clause.slice(0, match.start)).length > 0) {
      return true;
    }
    if (!earlierQuoteLocationEvidence(clause, match.start, match.end)) return false;
  }
  if (ask.quantity) {
    const number = '[零一二三四五六七八九十百千万两\\d]+';
    const unit = ask.unit === 'currency' ? '(?:元|块|角|分)' : ask.unit === 'age' ? '岁' : ask.unit;
    const pattern = new RegExp(`${number}${unit}`);
    const afterValue = pattern.exec(after);
    const beforeText = clause.slice(0, match.start);
    const beforeValue = [...beforeText.matchAll(new RegExp(pattern.source, 'g'))].pop();
    const afterOk = afterValue !== null && earlierQuoteGapEmpty(after.slice(0, afterValue.index));
    const beforeOk = beforeValue !== undefined
      && earlierQuoteGapEmpty(beforeText.slice((beforeValue.index ?? 0) + beforeValue[0].length));
    if (!afterOk && !beforeOk) return false;
  }
  if (ask.time) {
    const afterValue = EARLIER_QUOTE_TIME_EVIDENCE.exec(after);
    const beforeText = clause.slice(0, match.start);
    const beforeValue = [...beforeText.matchAll(new RegExp(EARLIER_QUOTE_TIME_EVIDENCE.source, 'g'))].pop();
    const afterGap = afterValue === null ? '' : after.slice(0, afterValue.index);
    const afterOk = afterValue !== null && earlierQuoteGapContent(afterGap, ask.details).length <= 2;
    const beforeGap = beforeValue === undefined ? '' : beforeText.slice((beforeValue.index ?? 0) + beforeValue[0].length);
    const beforeOk = beforeValue !== undefined
      && earlierQuoteGapContent(beforeGap, ask.details).length <= 2;
    if (!afterOk && !beforeOk) return false;
  }
  if (ask.owner) {
    const relation = EARLIER_QUOTE_OWNER_RELATION.exec(after);
    if (!relation || !earlierQuoteGapEmpty(after.slice(0, relation.index))) return false;
    if (earlierQuoteContentRuns(relation[1]).length === 0) return false;
  }
  return true;
};

const earlierQuoteAskMatches = (
  item: EarlierQuoteTurnEvidence,
  ask: EarlierQuoteAsk,
): EarlierQuoteEntityMatchKind | null => {
  if (ask.entity.length === 0) return null;
  let variant: EarlierQuoteEntityMatchKind | null = null;
  for (const message of item.messages) {
    for (const original of message.clauses) {
      const clause = original.toLowerCase();
      for (const match of earlierQuoteEntityMatches(ask.entity, clause)) {
        if (!earlierQuoteEvidenceIn(clause, ask, match)) continue;
        if (match.kind === 'exact') return 'exact';
        variant = 'variant';
      }
    }
  }
  return variant;
};

const EARLIER_QUOTE_UPDATE_PREDICATE = /^(?:改到|改在|改成|改为|改期|改时间|改了个时间|换了个时间|换个时间|换时间|换到|换在|换成|挪到|移到|搬到|放到|放在|收在|收到|收进|搁在|搁到|藏在|藏到|摆在|摆到|挂在|挂到|塞进|塞到|存进|存到|埋到|埋进|推迟到|推迟|提前到|提前|调到|调至|延期到|延到|改地点|改位置)/;
const EARLIER_QUOTE_UPDATE_GAP = /^[这次回刚现已经又后来今天明晚本周周末马上临突发最终最后就也还直接正式的时间日期地点位置场次那]{0,8}$/;
const EARLIER_QUOTE_UPDATE_ANSWER_LEAD = /^(?:最新|现在|目前|时间|日期|改到|改在|定在|定为|是|为|已经|最终|最后)/;

const earlierQuoteUpdateValue = (value: string, time: boolean): boolean => {
  const answer = value
    .replace(/^(?:了|啦|吧|呢|啊|呀|的)+/, '')
    .replace(/^(?:最新|现在|目前|时间|日期|已经|最终|最后|是|为|在|到)+/, '')
    .trim();
  if (!answer || /^(?:不是|并非|没有|没|不|未)/.test(answer)) return false;
  if (time) return EARLIER_QUOTE_TIME_EVIDENCE.test(answer);
  return !EARLIER_QUOTE_TIME_EVIDENCE.test(answer)
    && /(?:里|上|下|内|外|旁|边|面|处|间|室|馆|店|站|楼|层|柜|架|箱|袋)(?:了)?$/.test(answer);
};

const earlierQuoteUpdatePredicateAt = (
  clause: string,
  start: number,
): { end: number } | null => {
  for (let gap = 0; gap <= 8; gap += 1) {
    if (!EARLIER_QUOTE_UPDATE_GAP.test(clause.slice(start, start + gap))) continue;
    const predicate = EARLIER_QUOTE_UPDATE_PREDICATE.exec(clause.slice(start + gap));
    if (predicate) return { end: start + gap + predicate[0].length };
  }
  return null;
};

const earlierQuoteContainsNewerUpdate = (content: string, ask: EarlierQuoteAsk): boolean => {
  const entity = ask.entity.toLowerCase();
  for (const sentence of content.split(/[。！!？?；;\n]+/)) {
    const clauses = sentence.split(/[，,]/);
    for (let index = 0; index < clauses.length; index += 1) {
      const clause = clauses[index];
      const lower = clause.toLowerCase();
      let subjectAt = lower.indexOf(entity);
      while (subjectAt >= 0) {
        const predicate = earlierQuoteUpdatePredicateAt(clause, subjectAt + entity.length);
        if (predicate) {
          const rest = clause
            .slice(predicate.end)
            .replace(/^(?:了|啦|吧|呢|啊|呀|的)+/, '')
            .trim();
          if (earlierQuoteUpdateValue(rest, ask.time)) return true;
          if (!rest && index + 1 < clauses.length) {
            const next = clauses[index + 1].trim();
            if (
              EARLIER_QUOTE_UPDATE_ANSWER_LEAD.test(next)
              && earlierQuoteUpdateValue(next, ask.time)
            ) return true;
          }
        }
        subjectAt = lower.indexOf(entity, subjectAt + 1);
      }
    }
  }
  return false;
};

const earlierQuoteSplitCoordinatedAsks = (text: string): string[] => {
  const parts: string[] = [];
  let start = 0;
  let titleDepth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (/[\u300a\u300c\u300e\u201c]/.test(char)) titleDepth += 1;
    else if (/[\u300b\u300d\u300f\u201d]/.test(char)) titleDepth = Math.max(0, titleDepth - 1);
    else if (titleDepth === 0 && /[和与、]/.test(char)) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map(part => part.trim()).filter(Boolean);
};

const earlierQuoteAsksForQuery = (query: string): EarlierQuoteAsk[] => {
  const segments = query.split(/[，,。！!？?；;\n]+/).filter(segment => (
    earlierQuoteContentRuns(segment).length > 0
  ));
  const parts: Array<{ text: string; alternative: boolean; sharedRecallIntent: boolean }> = [];
  let context = '';
  for (const segment of segments) {
    if (!EARLIER_QUOTE_ASK_SHAPE.test(segment)) {
      context = `${context} ${segment}`.trim();
      continue;
    }
    const text = `${context} ${segment}`.trim();
    context = '';
    if (EARLIER_QUOTE_COMPARISON.test(text)) {
      parts.push({ text, alternative: false, sharedRecallIntent: false });
      continue;
    }
    if (/(?:还是|或者)/.test(segment)) {
      parts.push(...text.split(/(?:还是|或者)/).map(part => ({
        text: part, alternative: true, sharedRecallIntent: false,
      })));
      continue;
    }
    const coordinatedParts = earlierQuoteSplitCoordinatedAsks(text);
    if (coordinatedParts.length > 1) {
      const sharedRecallIntent = extractExplicitRecallCueTerms(text).length > 0
        || /(?:说过|讲过|聊过|提过|问过|说好|约好)/.test(text);
      parts.push(...coordinatedParts.map(part => ({
        text: part, alternative: false, sharedRecallIntent,
      })));
      continue;
    }
    parts.push({ text, alternative: false, sharedRecallIntent: false });
  }
  if (context && parts.length === 0) {
    parts.push({ text: context, alternative: false, sharedRecallIntent: false });
  }
  return parts
    .map(part => earlierQuoteAskForText(
      part.text,
      part.alternative,
      part.sharedRecallIntent,
    ))
    .filter((ask): ask is EarlierQuoteAsk => ask !== null);
};

const earlierQuoteHasAskShape = (query: string): boolean => {
  const hasStructuralRecallIntent = /(?:记得|想起|之前|以前|上次|那次|那天|当时|说过|讲过|聊过|提过|问过|说好|约好|是约在|来着|对不对|对吧|是吧)/.test(query);
  const hasRecallIntent = extractExplicitRecallCueTerms(query).length > 0 || hasStructuralRecallIntent;
  if (EARLIER_QUOTE_CURRENT_ACTION_QUERY.test(query) && !hasStructuralRecallIntent) return false;
  if (!hasRecallIntent && EARLIER_QUOTE_CURRENT_MARKER.test(query)) return false;
  if (EARLIER_QUOTE_ASK_SHAPE.test(query)) return true;
  if (extractExplicitRecallCueTerms(query).length > 0) return false;
  if (EARLIER_QUOTE_CURRENT_MARKER.test(query) || EARLIER_QUOTE_ACTION_MARKER.test(query)) {
    return false;
  }
  return earlierQuoteContentRuns(query).join('').length >= 4;
};

// A prior human turn may supply one explicitly named subject for a short detail question.
const followupQuery = (query: string, previous: string): string | undefined => {
  const detail = /^(?:那|所以)?它(?:这回|这次|后来)?((?:收|放|搁|藏|约)?(?:在)?哪(?:儿|里|天)|几点|多少钱)(?:了|来着|呢|啊|呀)*[？?。！!]*$/.exec(query);
  const named = /^(?:我(?:刚才|现在)?(?:说的是|指的是|问的是|选的是)|我们(?:说的是|刚才聊的是))([^，,。！？?!；;：:\s]{2,40})[。！!]*$/.exec(previous.trim());
  if (!detail || !named || /以及|还是|或者|和|与|、|另一个|不是|换成|它|那件事/.test(named[1])) return;
  return named[1] + detail[1] + '？';
};

// An adjacent correction can accompany a directly proven fact. Require the
// source to end on that subject and the next speaker to continue the same slot.
const acknowledgement = (clauses: readonly string[]) => clauses.length > 0 && clauses.every(c =>
  /^(?:嗯+|好|可以|知道|收到|记住|明白|了解|我(?:知道|记住|明白|了解))(?:的|了|啦|哦|啊|呀)*$/.test(c));

const endsOnSubject = (source: EarlierQuoteTurnEvidence, ask: EarlierQuoteAsk): boolean => {
  if ((!ask.location && !ask.time) || ask.details.length) return false;
  let i = source.messages.length - 1;
  while (i > 0 && acknowledgement(source.messages[i].clauses)) i--;
  const lastClauses = source.messages[i].clauses;
  const last = (lastClauses[lastClauses.length - 1] ?? '').toLowerCase();
  const previous = source.turn.messages[i];
  return !/[?？]/.test(previous.content) && last.startsWith(ask.entity)
    && !/和|与|、|以及|另外|但是|而/.test(last)
    && earlierQuoteEvidenceIn(last, ask, { kind: 'exact', start: 0, end: ask.entity.length });
};

interface EarlierQuoteCorrectionEvidence {
  readonly value: string;
  readonly proposal: boolean;
  readonly playerOnly: boolean;
}

const EARLIER_QUOTE_USER_PROPOSAL = /[？?]|如果|要不|可能|打算|准备|不如|听说|或者|还是|要不要|吗|对吧/;
const EARLIER_QUOTE_UPDATE_VERB = /(?:改|换|挪|移|放|收|藏|搁|摆|挂|塞|存|埋)/;
const earlierQuoteAssistantProposalClause = (clause: string, content: string): boolean => (
  /(?:要不要|不如|要不|建议|可以考虑)/.test(clause)
  || /(?:或者|还是)(?:改|换|挪|移|放|收|藏|搁|摆|挂|塞|存|埋)/.test(clause)
  || /可以(?:改|换|挪|移|放|收|藏|搁|摆|挂|塞|存|埋)/.test(clause)
  || (/[？?]/.test(content) && EARLIER_QUOTE_UPDATE_VERB.test(clause))
);

// Return the literal answer span, so the label cannot supply an inferred value.
// An assistant suggestion in the same turn is not correction evidence: keep
// the player's stated change, mark the suggestion, and let the caller require
// an immediate, explicit refusal before treating the player's value as final.
const correctedDetailEvidence = (
  source: EarlierQuoteTurnEvidence,
  next: EarlierQuoteTurnEvidence,
  ask: EarlierQuoteAsk,
): EarlierQuoteCorrectionEvidence | null => {
  const previous = source.turn.messages[source.turn.messages.length - 1];
  if (next.turn.messages[0].timestamp < previous.timestamp) return null;
  if (next.turn.messages.some(m => m.replyTo && ![...source.turn.messages, ...next.turn.messages]
    .some(ref => ref.id === m.replyTo?.id))) return null;
  if (next.turn.messages.some(m => m.role !== 'assistant' && EARLIER_QUOTE_USER_PROPOSAL.test(m.content))) {
    return null;
  }
  const clauses: Array<{ text: string; role: Message['role'] }> = [];
  let proposal = false;
  for (const message of next.messages) {
    if (acknowledgement(message.clauses)) continue;
    for (const clause of message.clauses) {
      if (message.role === 'assistant' && earlierQuoteAssistantProposalClause(clause, message.content)) {
        proposal = true;
        continue;
      }
      clauses.push({ text: clause, role: message.role });
    }
  }
  if (!clauses.length || clauses.length > 3) return null;
  const change = ask.time
    ? /^(?:(?:我|我们)?(?:后来|现在|已经|又|刚)?(?:把它)?(?:改期|改了时间|改了个时间|换了个时间|换个时间|推迟了|提前了))了?$/
    : /^(?:(?:我|我们)?(?:后来|现在|已经|又|刚)?(?:把它|给它)?(?:换了个位置|换个位置|挪了位置|移动了位置|换了地方))了?$/;
  const update = /^(?:它|我把它|我们把它)?(?:后来|现在|已经|又|刚刚)?(?:挪到|移到|放在|放到|改到|改在|改成|改为|推迟到|提前到)([^，。！？?！]{1,32})$/;
  // An unqualified reply such as “放在…” needs an explicit change in the
  // preceding clause. The correction itself must be stated, not proposed.
  const answer = clauses[clauses.length - 1].text;
  if (!clauses.slice(0, -1).every(clause => change.test(clause.text))) return null;
  if (clauses.length === 1 && !/^(?:它|我把它|我们把它|后来|现在|已经|又)/.test(answer)) return null;
  const value = update.exec(answer)?.[1];
  if (!value || /[和与、]|另外|还有|因为|但是|的话|或许|可能|也许|[吗吧呢]/.test(value)) return null;
  const valid = ask.time ? EARLIER_QUOTE_TIME_EVIDENCE.test(value)
    : !EARLIER_QUOTE_TIME_EVIDENCE.test(value) && /(?:里|上|下|内|外|旁|边|面|处|间|室|馆|店|站|楼|层|柜|架|箱|袋)(?:了)?$/.test(value);
  return valid ? {
    value,
    proposal,
    playerOnly: clauses.every(clause => clause.role === 'user'),
  } : null;
};

const EARLIER_QUOTE_REJECTION = /^(?:嗯|好|那|所以|就|还是|先|暂时)?(?:不|不用|不要|不必|别|算了|不了|不换|不改|不搬|维持原样|保持原样|就这样|不用改|不用换|不用搬)(?:了|啦|吧|呢|啊|呀|谢谢|的)?$/;
const EARLIER_QUOTE_REJECTION_TAIL = /^(?:谢谢|嗯|好|知道了|明白|行|可以|随你|听你的|没关系)(?:了|啦|吧|呢|啊|呀|的)?$/;

// A suggestion only becomes decidable when the next complete turn is a plain
// refusal. Acceptance, a new value, a question or a date-gap boundary abstains
// instead of letting the old location look like the confirmed latest one.
const earlierQuoteDeclinedProposal = (
  next: EarlierQuoteTurnEvidence,
  proposal: EarlierQuoteTurnEvidence,
): boolean => {
  if (next.turn.afterDateGap) return false;
  if (next.turn.messages[0]?.role !== 'user') return false;
  if (next.turn.messages.some(message => /[？?]/.test(message.content))) return false;
  if (next.turn.messages[0].timestamp < proposal.turn.messages[proposal.turn.messages.length - 1].timestamp) {
    return false;
  }
  const allowedIds = new Set([
    ...proposal.turn.messages.map(message => message.id),
    ...next.turn.messages.map(message => message.id),
  ]);
  if (next.turn.messages.some(message => (
    message.replyTo && !allowedIds.has(message.replyTo.id)
  ))) return false;
  let rejected = false;
  for (const message of next.messages) {
    if (acknowledgement(message.clauses)) continue;
    for (const clause of message.clauses) {
      if (message.role === 'user') {
        // The refusal must be the player's own explicit words. Agreement,
        // quoted refusals or a new/restated value do not establish refusal.
        if (EARLIER_QUOTE_REJECTION.test(clause)) {
          rejected = true;
          continue;
        }
        if (EARLIER_QUOTE_REJECTION_TAIL.test(clause)) continue;
        return false;
      }
      // The character may only confirm the player's refusal in this boundary.
      if (EARLIER_QUOTE_REJECTION_TAIL.test(clause)) continue;
      return false;
    }
  }
  return rejected;
};

interface EarlierQuoteChainRevision {
  readonly item: EarlierQuoteTurnEvidence;
  readonly value: string;
  readonly time: boolean;
  readonly entity: string;
  readonly declinedTurn?: EarlierQuoteTurnEvidence;
}

const earlierQuoteCorrectionLabel = (entity: string, value: string, time: boolean): string => (
  `〔${entity} · 更正后的${time ? '时间' : '位置'}：${value}〕`
);
const earlierQuoteFinalCorrectionLabel = (entity: string, value: string, time: boolean): string => (
  `〔这段聊天里，${entity}最后一次更正的${time ? '时间' : '位置'}是『${value}』〕`
);

// Bind the slot to the words immediately after the named subject. A date in
// an exhibition guide or the location of an object's case belongs to that noun.
const SUMMARY_TIME_PREDICATE = /^(?:的)?(?:(?:开始|举办|预约)?(?:时间|日期))?(?:(?:后来|现在|已经|又|仍|还)?(?:是|为|在|改为|改到|改在|定在|定于|推迟到|提前到))?/;
const STARTS_WITH_TIME = new RegExp(`^(?:上午|下午|中午|晚上|凌晨|早上)?(?:${EARLIER_QUOTE_TIME_EVIDENCE.source})`);
const SUMMARY_LOCATION_PREDICATE = /^(?:的)?(?:位置|地点)?(?:仍然|仍|还|现在|已经|原先|又)?(?:被)?(?:放|收|搁|落|藏|夹|塞|摆|挂|压|存|埋|插|停|挪|移|换|改)?(?:在|到|进|于|是|为)/;

export const summaryMentionsEarlierQuoteSlot = (input: {
  summary: string;
  entity: string;
  time: boolean;
  differentFrom?: string;
}): boolean => {
  const entity = input.entity.toLowerCase();
  if (!entity) return false;
  return earlierQuoteClauses(input.summary.toLowerCase()).some(clause => {
    for (let at = clause.indexOf(entity); at >= 0; at = clause.indexOf(entity, at + entity.length)) {
      const before = clause.slice(0, at);
      if (/[\p{L}\p{N}]$/u.test(before) && !/(?:把|将|说|提到|确认|提醒)$/.test(before)) continue;
      const tail = clause.slice(at + entity.length).trimStart();
      if (input.time) {
        const stated = tail.replace(SUMMARY_TIME_PREDICATE, '').trim();
        if (STARTS_WITH_TIME.test(stated) && stated !== input.differentFrom) return true;
      } else {
        const relation = SUMMARY_LOCATION_PREDICATE.exec(tail);
        if (!relation) continue;
        const stated = tail.slice(relation[0].length).trim();
        if (earlierQuoteUpdateValue(stated, false) && stated !== input.differentFrom) return true;
      }
    }
    return false;
  });
};

interface QuoteSelectionInput {
  turns: readonly ConversationTurn[];
  query: string;
  previousUserText?: string;
  userName: string;
  characterName: string;
  excludeMessageIds?: ReadonlySet<number>;
  /**
   * Already exact-scope/hideBefore-filtered recent player text, excluding the
   * triggering message. It is only consulted against the asks parsed in this
   * call, so direct questions and pronoun follow-ups share one parser.
   */
  recentPlayerMessages?: readonly Message[];
}

// Explicit lookup of the player's own wording, not "what happened next?" or "how should I say it?".
const OWN_WORDING = /我(?:的|自己|当时|那天|那次|之前|上次|刚才|说过的|说的|发的|问的|那句|那段)*(?:原话|原句)|(?:我(?:当时|那时|之前|上次|刚才|那天)|(?:当时|上次|刚才)我)(?:到底|是|具体)*(?:怎么(?:说|问|写)的|说了什么)/;
export const asksForOwnWording = (raw: string): boolean => {
  const query = originalChatProviderText(raw);
  if (/接着(?:讲|写|编)|续写/.test(query)) return false;
  return earlierQuoteClauses(query).some(clause => {
    const match = OWN_WORDING.exec(clause);
    if (!match || /(?:不用|不要|别)(?:再)?(?:找|查|看|复述|重复|引用)/.test(clause)) return false;
    const after = clause.slice(match.index + match[0].length).trim();
    return /^(?:是什么|是哪句|是哪一句|是怎么说的|吗|呢|来着|给我看看)?$/.test(after)
      && (/怎么|什么/.test(match[0]) || !!after || /找|查|看|想听|复述|重复|记得|引用/.test(clause.slice(0, match.index)));
  });
};

export const selectOwnWording = (query: string, rows: readonly Message[]): string[] => {
  // Score the topic, not ubiquitous question words such as “原话是什么”.
  const topic = earlierQuoteClauses(query).map(clause => clause.split(OWN_WORDING, 1)[0]).join(' ')
    .replace(/想看看|的时候|当时|之前|到底|那次|那天|怎么说的|那句话|还记得|帮我找找|请问/g, ' ');
  const words = new Set(topic.toLowerCase().match(/[\p{L}\p{N}]+/gu));
  const terms = extractMemorySearchTerms(topic).filter(term => term.length >= 3 || words.has(term));
  let best = 0;
  const matches = new Set<string>();
  for (const message of rows) {
    if (message.role !== 'user' || message.type !== 'text') continue;
    const text = originalChatProviderText(message.content);
    if (!text.trim() || asksForOwnWording(text)) continue;
    const lower = text.toLowerCase();
    const score = terms.reduce((n, term) => lower.includes(term) ? n + term.length : n, 0);
    if (!score || score < best) continue;
    if (score > best) { best = score; matches.clear(); }
    matches.add(text);
  }
  const lines = [...matches];
  return lines.length <= CHAT_EARLIER_QUOTE_MAX_TURNS && JSON.stringify(lines).length <= CHAT_EARLIER_QUOTE_MAX_CHARS ? lines : [];
};

export function renderOwnWording(lines: readonly string[], choice: unknown): string {
  const index = typeof choice === 'string' ? choice.trim() : '';
  const source = /^[1-9]\d*$/.test(index) ? lines[Number(index) - 1] : undefined;
  return source ? `你当时说的是：「${source}」` : '那句原话我记不准了。你还记得当时提过什么吗？';
}

export const selectEarlierConversationQuotes = (input: QuoteSelectionInput): EarlierConversationQuoteSelection => {
  const direct = selectQuoteMatches(input);
  if (direct.turns.length || !input.previousUserText) return direct;
  const query = followupQuery(input.query.trim(), input.previousUserText);
  if (!query) return direct;
  return { ...selectQuoteMatches({ ...input, query }), followup: true };
};

const selectQuoteMatches = (input: QuoteSelectionInput): EarlierConversationQuoteSelection => {
  const query = input.query.replace(/\s+/g, ' ').trim();
  if (!query || input.turns.length === 0 || !earlierQuoteHasAskShape(query)) {
    return EMPTY_EARLIER_QUOTE_SELECTION;
  }

  const parsedAsks = earlierQuoteAsksForQuery(query);
  if (!parsedAsks.length) return EMPTY_EARLIER_QUOTE_SELECTION;
  const recentPlayerMessages = (input.recentPlayerMessages ?? []).filter(message => (
    message.role === 'user'
    && message.type === 'text'
    && typeof message.content === 'string'
  )).map(message => ({ id: message.id, content: originalChatProviderText(message.content) }))
    .filter(message => !EARLIER_QUOTE_USER_PROPOSAL.test(message.content)).reverse();
  const suppressedAsks: EarlierQuoteAsk[] = [];
  let suppressedByRecentPlayerMessageId: number | undefined;
  const asks = parsedAsks.filter(ask => {
    if (!(ask.time || ask.location)) return true;
    const update = recentPlayerMessages.find(message => (
      earlierQuoteContainsNewerUpdate(message.content, ask)
    ));
    if (!update) return true;
    suppressedAsks.push(ask);
    if (suppressedByRecentPlayerMessageId === undefined) {
      suppressedByRecentPlayerMessageId = update.id;
    }
    return false;
  });
  const maxBodyChars = CHAT_EARLIER_QUOTE_MAX_CHARS
    - CHAT_EARLIER_QUOTE_REFERENCE_WRAPPER_CHARS
    - CHAT_EARLIER_QUOTE_HEADER.length
    - 1;
  const excludedIds = input.excludeMessageIds;
  const seenTurnText = new Set<string>();
  const candidates: Array<{
    item: EarlierQuoteTurnEvidence;
    score: number;
    revisions: EarlierQuoteChainRevision[];
    subject: string;
  }> = [];
  const byTurn = new Map<ConversationTurn, EarlierQuoteTurnEvidence>();

  for (const turn of input.turns) {
    if (excludedIds && turn.messages.some(message => excludedIds.has(message.id))) continue;
    const item = buildEarlierQuoteTurnEvidence({
      turn,
      userName: input.userName,
      characterName: input.characterName,
    });
    if (item) byTurn.set(turn, item);
  }
  if (!byTurn.size) return EMPTY_EARLIER_QUOTE_SELECTION;
  const suppressedQuoteFound = suppressedAsks.length > 0
    && [...byTurn.values()].some(item => suppressedAsks.some(ask => (
      earlierQuoteAskMatches(item, ask) !== null
    )));
  if (asks.length === 0) {
    return {
      ...EMPTY_EARLIER_QUOTE_SELECTION,
      suppressedByRecentPlayerMessageId: suppressedQuoteFound
        ? suppressedByRecentPlayerMessageId
        : undefined,
    };
  }

  for (const [index, turn] of input.turns.entries()) {
    const item = byTurn.get(turn);
    if (!item) continue;
    let score = 0;
    let revisions: EarlierQuoteChainRevision[] = [];
    let subject = '';
    let abstain = false;
    for (const ask of asks) {
      const match = earlierQuoteAskMatches(item, ask);
      if (!match) continue;
      const askScore = ask.entity.length + ask.details.reduce(
        (total, detail) => total + detail.length,
        0,
      ) + (match === 'exact' ? 1000 : 0);
      if (askScore > score) score = askScore;
      if (match !== 'exact' || !endsOnSubject(item, ask)) continue;
      const chain: EarlierQuoteChainRevision[] = [];
      let chainAbstain = false;
      let previous = item;
      for (let i = index + 1; i < input.turns.length; i++) {
        const next = byTurn.get(input.turns[i]);
        if (!next || next.turn.afterDateGap) break;
        const evidence = correctedDetailEvidence(previous, next, ask);
        if (!evidence) break;
        if (evidence.proposal) {
          const declined = byTurn.get(input.turns[i + 1]);
          if (
            !evidence.playerOnly
            || !declined
            || chain.length >= CHAT_EARLIER_QUOTE_MAX_TURNS - 1
            || !earlierQuoteDeclinedProposal(declined, next)
          ) {
            chainAbstain = true;
            break;
          }
          chain.push({
            item: next,
            value: evidence.value,
            time: ask.time,
            entity: ask.entity,
            declinedTurn: declined,
          });
          break;
        }
        chain.push({
          item: next,
          value: evidence.value,
          time: ask.time,
          entity: ask.entity,
        });
        if (chain.length >= CHAT_EARLIER_QUOTE_MAX_TURNS) break;
        previous = next;
      }
      if (chainAbstain) abstain = true;
      if (chain.length > revisions.length) {
        revisions = chain;
        subject = ask.entity;
      }
    }
    if (score > 0 && !abstain) candidates.push({ item, score, revisions, subject });
  }

  const byScore = (
    left: { item: EarlierQuoteTurnEvidence; score: number },
    right: { item: EarlierQuoteTurnEvidence; score: number },
  ): number => (
    right.score - left.score
    || right.item.turn.lastMessageId - left.item.turn.lastMessageId
    || left.item.turn.firstMessageId - right.item.turn.firstMessageId
  );

  candidates.sort(byScore);

  const selected: Array<{ turn: ConversationTurn; rendered: string }> = [];
  const deliveredCorrections: EarlierConversationQuoteCorrection[] = [];
  let bodyChars = 0;
  for (const candidate of candidates) {
    if (selected.length >= CHAT_EARLIER_QUOTE_MAX_TURNS || bodyChars >= maxBodyChars) break;
    const group: EarlierQuoteTurnEvidence[] = [candidate.revisions.length
      ? { ...candidate.item, rendered: `〔${candidate.subject} · 更正前〕\n${candidate.item.rendered}` }
      : candidate.item];
    const moveFinalLabel = candidate.revisions.length > 1;
    candidate.revisions.forEach((revision, revisionIndex) => {
      const last = revisionIndex === candidate.revisions.length - 1;
      const label = last && moveFinalLabel
        ? earlierQuoteFinalCorrectionLabel(revision.entity, revision.value, revision.time)
        : earlierQuoteCorrectionLabel(revision.entity, revision.value, revision.time);
      const rendered = last && moveFinalLabel
        ? `${revision.item.rendered}\n${label}`
        : `${label}\n${revision.item.rendered}`;
      group.push({ ...revision.item, rendered });
      // The refusal is a complete turn of its own: it consumes one of the
      // three delivery slots and participates in ordering/deduplication. A
      // group that grows to four turns is skipped whole.
      if (revision.declinedTurn) group.push(revision.declinedTurn);
    });
    const deduped = group.filter(item => !seenTurnText.has(item.signature));
    const cost = deduped.reduce((n, item, i) => n + item.rendered.length + (selected.length || i ? 2 : 0), 0);
    if (selected.length + deduped.length > CHAT_EARLIER_QUOTE_MAX_TURNS || bodyChars + cost > maxBodyChars) continue;
    for (const item of deduped) {
      selected.push(item);
      seenTurnText.add(item.signature);
    }
    bodyChars += cost;
    // A correction is only authoritative when its whole labelled group was
    // delivered; a group clipped by dedupe/budget keeps no correction receipt.
    if (candidate.revisions.length > 0 && deduped.length === group.length) {
      const finalRevision = candidate.revisions[candidate.revisions.length - 1];
      deliveredCorrections.push({
        entity: finalRevision.entity,
        value: finalRevision.value,
        time: finalRevision.time,
        firstMessageId: finalRevision.item.turn.firstMessageId,
      });
    }
  }
  if (selected.length === 0) {
    return {
      ...EMPTY_EARLIER_QUOTE_SELECTION,
      suppressedByRecentPlayerMessageId: suppressedQuoteFound
        ? suppressedByRecentPlayerMessageId
        : undefined,
    };
  }

  selected.sort((left, right) => (
    left.turn.firstMessageId - right.turn.firstMessageId
    || left.turn.lastMessageId - right.turn.lastMessageId
  ));
  const body = selected.map(item => item.rendered).join('\n\n');
  const markdown = `${CHAT_EARLIER_QUOTE_HEADER}\n${body}`;
  return {
    turns: selected.map(item => item.turn),
    markdown,
    renderedChars: markdown.length,
    corrections: deliveredCorrections.sort(
      (left, right) => left.firstMessageId - right.firstMessageId,
    ),
    followup: false,
    suppressedByRecentPlayerMessageId: suppressedQuoteFound
      ? suppressedByRecentPlayerMessageId
      : undefined,
  };
};
