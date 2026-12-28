import type { APIConfig, Message } from '../types.ts';
import type { HistoryScope } from '../domain/historyImport/types.ts';
import {
  CHAT_CONTINUITY_PROMPT_VERSION,
  CHAT_CONTINUITY_SUMMARY_BATCH_TOKENS,
  estimateConversationMessagesTokens,
  estimateConversationTokens,
  CHAT_CONTINUITY_RECENT_TURNS,
  CHAT_EARLIER_QUOTE_MAX_CHARS,
  CHAT_EARLIER_QUOTE_REFERENCE_WRAPPER_CHARS,
  CHAT_EARLIER_QUOTE_SCAN_MAX_CHARS,
  CHAT_RECENT_PLAYER_QUOTE_REFERENCE_WRAPPER_CHARS,
  CHAT_EARLIER_QUOTE_SCAN_MAX_MESSAGES,
  CHAT_EARLIER_QUOTE_SCAN_MAX_RAW_CHARS,
  CHAT_EARLIER_QUOTE_SCAN_MAX_VISITS,
  CONVERSATION_TOKEN_ESTIMATOR_ID,
  EMPTY_EARLIER_QUOTE_SELECTION,
  buildConversationContinuitySummaryPrompt,
  createConversationContinuityId,
  earlierQuoteCutoff,
  fingerprintConversationMessages,
  groupConversationTurns,
  isConversationContinuityCapsuleValid,
  normalizeConversationContinuitySummary,
  normalizeEarlierQuoteWeeks,
  planConversationContinuity,
  renderConversationContinuityContext,
  selectEarlierConversationQuotes,
  splitConversationTurnsForSummary,
  summaryMentionsEarlierQuoteSlot,
  type ConversationContinuityCapsule,
  type ConversationTurn,
  type EarlierConversationQuoteSelection,
} from '../domain/conversationContinuity/index.ts';
import { isHistoricalContextMessage, originalChatProviderText } from './messageContext.ts';
import { isChatContextMessage } from './chatHistory.ts';
import {
  DB,
  CHAT_PREFIX_REVISION,
  type BoundedMessageScanTruncation,
} from './db.ts';
import { safeFetchJson } from './safeApi.ts';

export interface EarlierQuoteRecallWindow {
  readonly weeks: number;
  readonly turns: readonly ConversationTurn[];
  readonly scannedMessages: number;
  readonly scannedChars: number;
  readonly admittedMessages: number;
  readonly admittedChars: number;
  readonly truncatedBy: BoundedMessageScanTruncation;
  readonly windowRead: boolean;
}

type ContinuitySource = 'earlier_quotes' | 'capsule';

export interface PreparedChatConversationContinuity {
  readonly recentMessages: Message[];
  readonly capsule?: ConversationContinuityCapsule;
  readonly markdown: string;
  /** Optional older verbatim turns. Empty when disabled, unmatched, or skipped. */
  readonly earlierQuoteMarkdown: string;
  /** Optional verbatim recent player correction attached beside the question. */
  readonly recentPlayerQuote: string;
  readonly diagnostic: {
    readonly estimatorId: string;
    readonly trigger: 'message_limit' | 'estimated_token_budget' | 'none';
    readonly estimatedInputTokens: number;
    readonly rawMessageCount: number;
    readonly deliveredMessageCount: number;
    readonly summaryPasses: number;
    readonly compactedThroughMessageId?: number;
    readonly usedExistingCapsule: boolean;
    readonly fallback: boolean;
    readonly unavailableSources: readonly ContinuitySource[];
    readonly earlierQuoteWeeks: number;
    readonly earlierQuoteWindowRead: boolean;
    readonly earlierQuoteScannedMessages: number;
    readonly earlierQuoteScannedChars: number;
    readonly earlierQuoteAdmittedMessages: number;
    readonly earlierQuoteAdmittedChars: number;
    readonly earlierQuoteTruncatedBy: BoundedMessageScanTruncation;
    readonly earlierQuoteTurns: number;
    readonly earlierQuoteChars: number;
    readonly recentPlayerQuoteChars: number;
  };
}

const summaryCorrectionNote = (
  summary: string,
  selection: EarlierConversationQuoteSelection,
): string => {
  if (!summary || !selection.markdown || selection.corrections.length === 0) return '';
  const correction = [...selection.corrections].reverse().find(item => (
    summaryMentionsEarlierQuoteSlot({
      summary,
      entity: item.entity,
      time: item.time,
      differentFrom: item.value,
    })
  ));
  if (!correction) return '';
  const note = `〔原话核对〕${correction.entity}：${correction.value}。`
    + `这是旧聊天当时说定的${correction.time ? '时间' : '位置'}，更晚的原话优先。`;
  // The newline that joins the note to the summary counts against the same
  // 1,200-character quote budget; if it does not fit, keep the quote intact.
  if (
    selection.markdown.length
    + CHAT_EARLIER_QUOTE_REFERENCE_WRAPPER_CHARS
    + note.length
    + 1
    > CHAT_EARLIER_QUOTE_MAX_CHARS
  ) return '';
  return note;
};

const recentPlayerQuoteFor = (
  selection: EarlierConversationQuoteSelection,
  deliveredMessages: readonly Message[],
): string => {
  if (!selection.followup || selection.turns.length > 0) return '';
  const messageId = selection.suppressedByRecentPlayerMessageId;
  if (messageId === undefined) return '';
  const message = deliveredMessages.find(item => item.id === messageId);
  if (
    !message
    || message.role !== 'user'
    || message.type !== 'text'
    || typeof message.content !== 'string'
  ) return '';
  const content = originalChatProviderText(message.content).trim();
  if (
    !content
    || content.length + CHAT_RECENT_PLAYER_QUOTE_REFERENCE_WRAPPER_CHARS
      > CHAT_EARLIER_QUOTE_MAX_CHARS
  ) return '';
  return content;
};

const continuityProjection = (
  capsule: ConversationContinuityCapsule | undefined,
  selection: EarlierConversationQuoteSelection,
): string => {
  if (!capsule) return '';
  const markdown = renderConversationContinuityContext(capsule);
  const note = summaryCorrectionNote(capsule.summary, selection);
  return note ? `${markdown}\n${note}` : markdown;
};

const capsuleAssetId = (scope: HistoryScope): string => (
  createConversationContinuityId(scope, 'chat')
);

const loadChatContinuityCapsule = async (
  scope: HistoryScope,
): Promise<ConversationContinuityCapsule | null> => {
  const value = await DB.getAssetRaw(capsuleAssetId(scope));
  return value && typeof value === 'object'
    ? value as ConversationContinuityCapsule
    : null;
};

const saveChatContinuityCapsule = async (
  capsule: ConversationContinuityCapsule,
): Promise<void> => {
  await DB.saveAssetRaw(capsule.id, capsule);
};

const deleteChatContinuityCapsule = async (scope: HistoryScope): Promise<void> => {
  await DB.deleteAsset(capsuleAssetId(scope));
};

const responseText = (data: any): string => {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map(item => typeof item === 'string' ? item : String(item?.text || ''))
    .join('\n');
};

const summarizeTurns = async (input: {
  apiConfig: APIConfig;
  turns: readonly ConversationTurn[];
  previousSummary?: string;
  userName: string;
  characterName: string;
}): Promise<{ summary: string; promptTokens?: number; completionTokens?: number }> => {
  const baseUrl = input.apiConfig.baseUrl.replace(/\/+$/, '');
  const prompt = buildConversationContinuitySummaryPrompt({
    previousSummary: input.previousSummary,
    turns: input.turns,
    userName: input.userName,
    characterName: input.characterName,
  });
  if (estimateConversationTokens(prompt) > CHAT_CONTINUITY_SUMMARY_BATCH_TOKENS) {
    throw new Error('聊天接续请求超过整理预算');
  }
  const data = await safeFetchJson(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${input.apiConfig.apiKey || 'sk-none'}`,
    },
    body: JSON.stringify({
      model: input.apiConfig.model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.25,
      max_tokens: 1800,
      stream: false,
    }),
  });
  const summary = normalizeConversationContinuitySummary(responseText(data));
  if (!summary) throw new Error('聊天接续整理没有返回可用内容');
  return {
    summary,
    promptTokens: Number.isFinite(data?.usage?.prompt_tokens)
      ? data.usage.prompt_tokens
      : undefined,
    completionTokens: Number.isFinite(data?.usage?.completion_tokens)
      ? data.usage.completion_tokens
      : undefined,
  };
};

const messagesThrough = (messages: readonly Message[], throughMessageId: number): Message[] => (
  messages.filter(message => message.id <= throughMessageId)
);

const turnsAfter = (turns: readonly ConversationTurn[], throughMessageId: number): ConversationTurn[] => (
  turns.filter(turn => turn.lastMessageId > throughMessageId)
);

const isEarlierQuoteRecallMessage = (
  message: Message,
  scope: HistoryScope,
  hideBeforeMessageId?: number,
): boolean => (
  !isHistoricalContextMessage(message)
  && isChatContextMessage(message, scope, hideBeforeMessageId)
);

export const buildEarlierQuoteRecallTurns = (input: {
  messages: readonly Message[];
  dateGaps?: ReadonlyMap<number, boolean>;
  scope: HistoryScope;
  hideBeforeMessageId?: number;
}): ConversationTurn[] => {
  const scopedLiveMessages = input.messages.filter(message => (
    isEarlierQuoteRecallMessage(message, input.scope, input.hideBeforeMessageId)
  ));
  const completeTurns: ConversationTurn[] = [];
  let start = 0;
  let afterDateGap = false;
  const finishSegment = (end: number, missingAssistant: boolean) => {
    const segment = groupConversationTurns(scopedLiveMessages.slice(start, end));
    if (missingAssistant) segment.pop();
    const whole = segment.filter(turn => turn.messages[0]?.role === 'user');
    if (afterDateGap && whole.length) whole[0] = { ...whole[0], afterDateGap: true };
    completeTurns.push(...whole);
    start = end;
    afterDateGap = true;
  };
  if (input.dateGaps?.size) scopedLiveMessages.forEach((message, i) => {
    const interrupted = input.dateGaps?.get(message.id);
    if (interrupted !== undefined) finishSegment(i, interrupted);
  });
  finishSegment(scopedLiveMessages.length, input.dateGaps?.get(Infinity) === true);
  return completeTurns.slice(
    0,
    Math.max(0, completeTurns.length - CHAT_CONTINUITY_RECENT_TURNS),
  );
};

export const readEarlierQuoteRecallWindow = async (input: {
  scope: HistoryScope;
  weeks?: unknown;
  anchorTimestamp: number;
  throughMessageId?: number;
  hideBeforeMessageId?: number;
}): Promise<EarlierQuoteRecallWindow> => {
  const weeks = normalizeEarlierQuoteWeeks(input.weeks);
  const scan = await DB.getBoundedRecentMessagesByCharId({
    charId: input.scope.charId,
    since: earlierQuoteCutoff(input.anchorTimestamp, weeks),
    until: input.anchorTimestamp,
    maxMessages: CHAT_EARLIER_QUOTE_SCAN_MAX_MESSAGES,
    maxChars: CHAT_EARLIER_QUOTE_SCAN_MAX_CHARS,
    maxVisits: CHAT_EARLIER_QUOTE_SCAN_MAX_VISITS,
    maxRawChars: CHAT_EARLIER_QUOTE_SCAN_MAX_RAW_CHARS,
    accept: message => isEarlierQuoteRecallMessage(
      message,
      input.scope,
      input.hideBeforeMessageId,
    ) && (input.throughMessageId === undefined || message.id <= input.throughMessageId),
  });
  return {
    weeks,
    turns: buildEarlierQuoteRecallTurns({
      messages: scan.messages,
      dateGaps: scan.dateGaps,
      scope: input.scope,
      hideBeforeMessageId: input.hideBeforeMessageId,
    }),
    scannedMessages: scan.scannedMessages,
    scannedChars: scan.scannedChars,
    admittedMessages: scan.admittedMessages,
    admittedChars: scan.admittedChars,
    truncatedBy: scan.truncatedBy,
    windowRead: true,
  };
};

// Only metadata for the last successfully validated prefix. Cold loads and
// any non-append write go through the full source fingerprint again.
let lastPrefix: {
  id: string;
  cutoff?: number;
  revision: string | null;
  through: number;
  fingerprint: string;
  count: number;
  tokens: number;
} | undefined;

export const prepareChatConversationContinuity = async (input: {
  scope: HistoryScope;
  messages?: readonly Message[];
  promptText: string;
  messageLimit: number;
  apiConfig: APIConfig;
  userName: string;
  characterName: string;
  /** Chat-only opt-in. Off by default; no fetch and no persistence. */
  earlierQuoteRecall?: boolean;
  /** Captured by the initiating Chat send, even if a backfill lands concurrently. */
  currentUserMessageId?: number;
  /** Human-visible lookback range; normalized to 1..3 here, not only in UI. */
  earlierQuoteWeeks?: unknown;
  /** Prefetched bounded window; production lets this function read it once. */
  earlierQuoteWindow?: EarlierQuoteRecallWindow;
  hideBeforeMessageId?: number;
  now?: number;
}): Promise<PreparedChatConversationContinuity> => {
  const accept = (message: Message) => isEarlierQuoteRecallMessage(message, input.scope, input.hideBeforeMessageId);
  const revision = input.messages ? undefined : await DB.getAssetRaw(CHAT_PREFIX_REVISION).catch(() => undefined);
  const cached = lastPrefix;
  let prefix: typeof lastPrefix;
  let storedCapsule: ConversationContinuityCapsule | null = null;
  let scopedLiveMessages: Message[] = [];
  const planFor = () => planConversationContinuity({
    messages: scopedLiveMessages, promptText: input.promptText, messageLimit: input.messageLimit, prefix,
  });
  if (cached && revision !== undefined && revision === cached.revision
      && cached.id === capsuleAssetId(input.scope) && cached.cutoff === input.hideBeforeMessageId) {
    storedCapsule = await loadChatContinuityCapsule(input.scope).catch(() => null);
    if (storedCapsule?.throughMessageId === cached.through && storedCapsule.sourceFingerprint === cached.fingerprint
        && storedCapsule.schemaVersion === 1 && storedCapsule.surface === 'chat'
        && storedCapsule.promptVersion === CHAT_CONTINUITY_PROMPT_VERSION && storedCapsule.summary?.trim()
        && capsuleAssetId(storedCapsule.scope) === cached.id) {
      scopedLiveMessages = await DB.getRecentMessagesByCharId(
        input.scope.charId, Number.MAX_SAFE_INTEGER, accept, { fromId: cached.through + 1 },
      );
      if (revision === await DB.getAssetRaw(CHAT_PREFIX_REVISION).catch(() => undefined)) prefix = cached;
    }
  }
  let plan = prefix && planFor();
  if (!plan || plan.trigger === 'none' || plan.turns.length < CHAT_CONTINUITY_RECENT_TURNS) {
    prefix = undefined;
    scopedLiveMessages = (input.messages ?? await DB.getMessagesByCharId(input.scope.charId)).filter(accept);
    plan = planFor();
  }
  const earlierQuoteEnabled = input.earlierQuoteRecall === true;
  const earlierQuoteWeeks = normalizeEarlierQuoteWeeks(input.earlierQuoteWeeks);
  let latestUserMessage: Message | undefined;
  let priorUser: Message | undefined;
  for (let i = scopedLiveMessages.length - 1; earlierQuoteEnabled && i >= 0; i--) {
    const message = scopedLiveMessages[i];
    if (message.role !== 'user') continue;
    if (!latestUserMessage && input.currentUserMessageId !== undefined && message.id !== input.currentUserMessageId) continue;
    if (!latestUserMessage) latestUserMessage = message;
    else {
      priorUser = message;
      break;
    }
  }
  const earlierQuoteQuery = latestUserMessage?.type === 'text'
    && typeof latestUserMessage.content === 'string'
      ? originalChatProviderText(latestUserMessage.content)
      : '';
  const earlierQuoteAnchor = latestUserMessage
    && Number.isFinite(latestUserMessage.timestamp)
    ? latestUserMessage.timestamp
    : (input.now ?? Date.now());
  const earlierQuotePreviousUserText = priorUser?.type === 'text'
    && !latestUserMessage?.replyTo
    && priorUser.timestamp >= earlierQuoteCutoff(earlierQuoteAnchor, earlierQuoteWeeks)
    && priorUser.timestamp <= earlierQuoteAnchor
    && isEarlierQuoteRecallMessage(priorUser, input.scope, input.hideBeforeMessageId)
    ? originalChatProviderText(priorUser.content) : undefined;
  const latestRecentUserIndex = latestUserMessage
    ? plan.recentMessages.findIndex(message => message.id === latestUserMessage.id)
    : -1;
  const recentBeforeCurrent = latestRecentUserIndex > 0
    ? plan.recentMessages.slice(0, latestRecentUserIndex)
    : [];
  const recentPlayerMessages = earlierQuoteEnabled
    ? recentBeforeCurrent.filter(message => (
      message.role === 'user'
      && message.type === 'text'
      && typeof message.content === 'string'
      && isEarlierQuoteRecallMessage(message, input.scope, input.hideBeforeMessageId)
    ))
    : [];
  const unavailableSources: ContinuitySource[] = [];
  let earlierQuoteWindow = earlierQuoteEnabled ? input.earlierQuoteWindow : undefined;
  let earlierQuoteWindowRead = Boolean(earlierQuoteWindow?.windowRead);
  if (earlierQuoteEnabled && !earlierQuoteWindow && earlierQuoteQuery.trim()) {
    earlierQuoteWindowRead = true;
    try {
      earlierQuoteWindow = await readEarlierQuoteRecallWindow({
        scope: input.scope,
        weeks: earlierQuoteWeeks,
        anchorTimestamp: earlierQuoteAnchor,
        throughMessageId: input.currentUserMessageId,
        hideBeforeMessageId: input.hideBeforeMessageId,
      });
    } catch (error) {
      unavailableSources.push('earlier_quotes');
      console.warn(
        '[Chat Continuity] Earlier quote window unavailable; keeping the normal path:',
        error,
      );
    }
  }
  const earlierQuoteCandidates = earlierQuoteWindow?.turns ?? [];
  const earlierQuoteTruncatedBy: BoundedMessageScanTruncation = (
    earlierQuoteWindow?.truncatedBy ?? 'none'
  );
  const earlierQuoteDiagnostic = {
    earlierQuoteWeeks,
    earlierQuoteWindowRead,
    earlierQuoteScannedMessages: earlierQuoteWindow?.scannedMessages ?? 0,
    earlierQuoteScannedChars: earlierQuoteWindow?.scannedChars ?? 0,
    earlierQuoteAdmittedMessages: earlierQuoteWindow?.admittedMessages ?? 0,
    earlierQuoteAdmittedChars: earlierQuoteWindow?.admittedChars ?? 0,
    earlierQuoteTruncatedBy,
  };
  const earlierQuoteFor = (
    deliveredMessages: readonly Message[],
  ): EarlierConversationQuoteSelection => {
    if (!earlierQuoteEnabled || !earlierQuoteQuery.trim() || earlierQuoteCandidates.length === 0) {
      return EMPTY_EARLIER_QUOTE_SELECTION;
    }
    try {
      return selectEarlierConversationQuotes({
        turns: earlierQuoteCandidates,
        query: earlierQuoteQuery,
        previousUserText: earlierQuotePreviousUserText,
        userName: input.userName,
        characterName: input.characterName,
        excludeMessageIds: new Set(deliveredMessages.map(message => message.id)),
        recentPlayerMessages,
      });
    } catch (error) {
      console.warn(
        '[Chat Continuity] Earlier quote selection skipped; keeping the normal path:',
        error,
      );
      return EMPTY_EARLIER_QUOTE_SELECTION;
    }
  };
  const earlierQuoteResult = (selection: EarlierConversationQuoteSelection) => ({
    ...earlierQuoteDiagnostic,
    unavailableSources,
    earlierQuoteTurns: selection.turns.length,
    earlierQuoteChars: selection.renderedChars,
  });
  const withoutCapsule = (recentMessages: Message[], fallback: boolean): PreparedChatConversationContinuity => {
    const earlierQuote = earlierQuoteFor(recentMessages);
    const recentPlayerQuote = recentPlayerQuoteFor(earlierQuote, recentMessages);
    return {
      recentMessages,
      markdown: '',
      earlierQuoteMarkdown: earlierQuote.markdown,
      recentPlayerQuote,
      diagnostic: {
        estimatorId: CONVERSATION_TOKEN_ESTIMATOR_ID,
        trigger: plan.trigger,
        estimatedInputTokens: plan.estimatedInputTokens,
        rawMessageCount: scopedLiveMessages.length + (prefix?.count ?? 0),
        deliveredMessageCount: recentMessages.length,
        summaryPasses: 0,
        usedExistingCapsule: false,
        fallback,
        recentPlayerQuoteChars: recentPlayerQuote.length,
        ...earlierQuoteResult(earlierQuote),
      },
    };
  };

  try {
    if (!prefix) storedCapsule = await loadChatContinuityCapsule(input.scope);
  } catch (error) {
    unavailableSources.push('capsule');
    console.warn('[Chat Continuity] Capsule read failed; using the bounded tail and available quotes:', error);
    return withoutCapsule(scopedLiveMessages.slice(-Math.max(1, input.messageLimit)), true);
  }
  if (plan.trigger === 'none') {
    if (storedCapsule) await deleteChatContinuityCapsule(input.scope);
    return withoutCapsule(scopedLiveMessages, false);
  }
  const targetMessages = plan.compactableMessages;
  const targetThroughMessageId = targetMessages[targetMessages.length - 1]?.id ?? prefix?.through;
  if (!targetThroughMessageId) return withoutCapsule(scopedLiveMessages, false);

  const storedSourceMessages = storedCapsule
    ? messagesThrough(scopedLiveMessages, storedCapsule.throughMessageId)
    : [];
  // A deletion at the tail can move the ten-turn boundary backwards.
  // Never relabel the old note as covering fewer turns than it actually saw.
  const storedCapsuleIsValid = !!prefix || (plan.compactableTurns.some(
    turn => turn.lastMessageId === storedCapsule?.throughMessageId,
  ) && isConversationContinuityCapsuleValid({
    capsule: storedCapsule,
    scope: input.scope,
    surface: 'chat',
    summarizedMessages: storedSourceMessages,
  }));
  const validStoredCapsule = storedCapsuleIsValid ? storedCapsule! : undefined;

  let summary = validStoredCapsule?.summary || '';
  const deltaTurns = validStoredCapsule
    ? turnsAfter(plan.compactableTurns, validStoredCapsule.throughMessageId)
    : [...plan.compactableTurns];
  let summaryPasses = 0;

  const batches = splitConversationTurnsForSummary(deltaTurns, summary, input.userName, input.characterName);
  try {
    if (!batches) throw new Error('单轮超出接续预算，保留原记录和最近完整轮次');
    for (const batch of batches) {
      const result = await summarizeTurns({
        apiConfig: input.apiConfig,
        turns: batch,
        previousSummary: summary,
        userName: input.userName,
        characterName: input.characterName,
      });
      summary = result.summary;
      summaryPasses += 1;
      console.log(
        `🧶 [Chat Continuity] summary pass=${summaryPasses}`
        + ` prompt_tokens=${result.promptTokens ?? 'unknown'}`
        + ` completion_tokens=${result.completionTokens ?? 'unknown'}`,
      );
    }

    if (!summary) throw new Error('聊天接续便签为空');
    const fingerprint = fingerprintConversationMessages(targetMessages, prefix?.fingerprint);
    const reuse = summaryPasses === 0 && validStoredCapsule?.throughMessageId === targetThroughMessageId
      && validStoredCapsule.sourceFingerprint === fingerprint;
    const capsule: ConversationContinuityCapsule = reuse ? validStoredCapsule : {
      schemaVersion: 1,
      id: capsuleAssetId(input.scope),
      scope: { ...input.scope },
      surface: 'chat',
      summary,
      throughMessageId: targetThroughMessageId,
      sourceFingerprint: fingerprint,
      promptVersion: CHAT_CONTINUITY_PROMPT_VERSION,
      updatedAt: input.now ?? Date.now(),
    };
    if (!reuse) await saveChatContinuityCapsule(capsule);
    if (revision !== undefined) {
      lastPrefix = {
        id: capsuleAssetId(input.scope), cutoff: input.hideBeforeMessageId, revision,
        through: targetThroughMessageId, fingerprint,
        count: (prefix?.count ?? 0) + targetMessages.length,
        tokens: (prefix?.tokens ?? 0) + estimateConversationMessagesTokens(targetMessages),
      };
    }
    const earlierQuote = earlierQuoteFor(plan.recentMessages);
    const recentPlayerQuote = recentPlayerQuoteFor(earlierQuote, plan.recentMessages);
    return {
      recentMessages: [...plan.recentMessages],
      capsule,
      markdown: continuityProjection(capsule, earlierQuote),
      earlierQuoteMarkdown: earlierQuote.markdown,
      recentPlayerQuote,
      diagnostic: {
        estimatorId: CONVERSATION_TOKEN_ESTIMATOR_ID,
        trigger: plan.trigger,
        estimatedInputTokens: plan.estimatedInputTokens,
        rawMessageCount: scopedLiveMessages.length + (prefix?.count ?? 0),
        deliveredMessageCount: plan.recentMessages.length,
        summaryPasses,
        compactedThroughMessageId: targetThroughMessageId,
        usedExistingCapsule: storedCapsuleIsValid,
        fallback: false,
        recentPlayerQuoteChars: recentPlayerQuote.length,
        ...earlierQuoteResult(earlierQuote),
      },
    };
  } catch (error) {
    console.warn('[Chat Continuity] Could not refresh the continuity capsule:', error);
    const fallbackCapsule = validStoredCapsule;
    const fallbackMessages = !batches ? [...plan.recentMessages] : fallbackCapsule
      ? scopedLiveMessages.filter(message => message.id > fallbackCapsule.throughMessageId)
      : scopedLiveMessages.slice(-Math.max(1, input.messageLimit));
    const earlierQuote = earlierQuoteFor(fallbackMessages);
    const recentPlayerQuote = recentPlayerQuoteFor(earlierQuote, fallbackMessages);
    return {
      recentMessages: fallbackMessages,
      capsule: fallbackCapsule,
      markdown: continuityProjection(fallbackCapsule, earlierQuote),
      earlierQuoteMarkdown: earlierQuote.markdown,
      recentPlayerQuote,
      diagnostic: {
        estimatorId: CONVERSATION_TOKEN_ESTIMATOR_ID,
        trigger: plan.trigger,
        estimatedInputTokens: plan.estimatedInputTokens,
        rawMessageCount: scopedLiveMessages.length + (prefix?.count ?? 0),
        deliveredMessageCount: fallbackMessages.length,
        summaryPasses,
        compactedThroughMessageId: fallbackCapsule?.throughMessageId,
        usedExistingCapsule: Boolean(fallbackCapsule),
        fallback: true,
        recentPlayerQuoteChars: recentPlayerQuote.length,
        ...earlierQuoteResult(earlierQuote),
      },
    };
  }
};
