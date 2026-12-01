import type { APIConfig, Message } from '../types.ts';
import type { HistoryScope } from '../domain/historyImport/types.ts';
import {
  CHAT_CONTINUITY_PROMPT_VERSION,
  CHAT_CONTINUITY_RECENT_TURNS,
  CHAT_EARLIER_QUOTE_SCAN_MAX_CHARS,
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
  type ConversationContinuityCapsule,
  type ConversationTurn,
  type EarlierConversationQuoteSelection,
} from '../domain/conversationContinuity/index.ts';
import {
  isHistoricalContextMessage,
  messageMatchesRelationshipScope,
} from './messageContext.ts';
import {
  DB,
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

export interface PreparedChatConversationContinuity {
  readonly recentMessages: Message[];
  readonly capsule?: ConversationContinuityCapsule;
  readonly markdown: string;
  /** Optional older verbatim turns. Empty when disabled, unmatched, or skipped. */
  readonly earlierQuoteMarkdown: string;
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
    readonly earlierQuoteWeeks: number;
    readonly earlierQuoteWindowRead: boolean;
    readonly earlierQuoteScannedMessages: number;
    readonly earlierQuoteScannedChars: number;
    readonly earlierQuoteAdmittedMessages: number;
    readonly earlierQuoteAdmittedChars: number;
    readonly earlierQuoteTruncatedBy: BoundedMessageScanTruncation;
    readonly earlierQuoteTurns: number;
    readonly earlierQuoteChars: number;
  };
}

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
  && !message.groupId
  && messageMatchesRelationshipScope(message, scope)
  && message.metadata?.hidden !== true
  && message.metadata?.proactiveHint !== true
  && message.metadata?.source !== 'date'
  && message.metadata?.source !== 'call'
  && (!hideBeforeMessageId || message.id >= hideBeforeMessageId)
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

export const prepareChatConversationContinuity = async (input: {
  scope: HistoryScope;
  messages: readonly Message[];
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
  const scopedLiveMessages = input.messages.filter(message => (
    !isHistoricalContextMessage(message)
    && messageMatchesRelationshipScope(message, input.scope)
    && message.metadata?.hidden !== true
    && message.metadata?.proactiveHint !== true
    && message.metadata?.source !== 'date'
    && message.metadata?.source !== 'call'
  ));
  const plan = planConversationContinuity({
    messages: scopedLiveMessages,
    promptText: input.promptText,
    messageLimit: input.messageLimit,
  });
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
      ? latestUserMessage.content
      : '';
  const earlierQuoteAnchor = latestUserMessage
    && Number.isFinite(latestUserMessage.timestamp)
    ? latestUserMessage.timestamp
    : (input.now ?? Date.now());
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
        previousUserText: priorUser?.type === 'text'
          && !latestUserMessage?.replyTo
          && priorUser.timestamp >= earlierQuoteCutoff(earlierQuoteAnchor, earlierQuoteWeeks)
          && priorUser.timestamp <= earlierQuoteAnchor
          && isEarlierQuoteRecallMessage(priorUser, input.scope, input.hideBeforeMessageId)
          ? priorUser.content : undefined,
        userName: input.userName,
        characterName: input.characterName,
        excludeMessageIds: new Set(deliveredMessages.map(message => message.id)),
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
    earlierQuoteTurns: selection.turns.length,
    earlierQuoteChars: selection.renderedChars,
  });
  const storedCapsule = await loadChatContinuityCapsule(input.scope);
  const storedSourceMessages = storedCapsule
    ? messagesThrough(scopedLiveMessages, storedCapsule.throughMessageId)
    : [];
  const storedCapsuleIsValid = isConversationContinuityCapsuleValid({
    capsule: storedCapsule,
    scope: input.scope,
    surface: 'chat',
    summarizedMessages: storedSourceMessages,
  });
  const validStoredCapsule = storedCapsuleIsValid ? storedCapsule! : undefined;

  if (plan.trigger === 'none') {
    if (storedCapsule) await deleteChatContinuityCapsule(input.scope);
    const earlierQuote = earlierQuoteFor(scopedLiveMessages);
    return {
      recentMessages: [...scopedLiveMessages],
      markdown: '',
      earlierQuoteMarkdown: earlierQuote.markdown,
      diagnostic: {
        estimatorId: CONVERSATION_TOKEN_ESTIMATOR_ID,
        trigger: 'none',
        estimatedInputTokens: plan.estimatedInputTokens,
        rawMessageCount: scopedLiveMessages.length,
        deliveredMessageCount: scopedLiveMessages.length,
        summaryPasses: 0,
        usedExistingCapsule: false,
        fallback: false,
        ...earlierQuoteResult(earlierQuote),
      },
    };
  }

  const targetMessages = [...plan.compactableMessages];
  const targetThroughMessageId = targetMessages[targetMessages.length - 1]?.id;
  if (!targetThroughMessageId) {
    const earlierQuote = earlierQuoteFor(scopedLiveMessages);
    return {
      recentMessages: [...scopedLiveMessages],
      markdown: '',
      earlierQuoteMarkdown: earlierQuote.markdown,
      diagnostic: {
        estimatorId: CONVERSATION_TOKEN_ESTIMATOR_ID,
        trigger: plan.trigger,
        estimatedInputTokens: plan.estimatedInputTokens,
        rawMessageCount: scopedLiveMessages.length,
        deliveredMessageCount: scopedLiveMessages.length,
        summaryPasses: 0,
        usedExistingCapsule: false,
        fallback: false,
        ...earlierQuoteResult(earlierQuote),
      },
    };
  }

  let summary = validStoredCapsule?.summary || '';
  const deltaTurns = validStoredCapsule
    ? turnsAfter(plan.compactableTurns, validStoredCapsule.throughMessageId)
    : [...plan.compactableTurns];
  let summaryPasses = 0;

  try {
    for (const batch of splitConversationTurnsForSummary(deltaTurns)) {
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
    const capsule: ConversationContinuityCapsule = {
      schemaVersion: 1,
      id: capsuleAssetId(input.scope),
      scope: { ...input.scope },
      surface: 'chat',
      summary,
      throughMessageId: targetThroughMessageId,
      sourceFingerprint: fingerprintConversationMessages(targetMessages),
      promptVersion: CHAT_CONTINUITY_PROMPT_VERSION,
      updatedAt: input.now ?? Date.now(),
    };
    await saveChatContinuityCapsule(capsule);
    const earlierQuote = earlierQuoteFor(plan.recentMessages);
    return {
      recentMessages: [...plan.recentMessages],
      capsule,
      markdown: renderConversationContinuityContext(capsule),
      earlierQuoteMarkdown: earlierQuote.markdown,
      diagnostic: {
        estimatorId: CONVERSATION_TOKEN_ESTIMATOR_ID,
        trigger: plan.trigger,
        estimatedInputTokens: plan.estimatedInputTokens,
        rawMessageCount: scopedLiveMessages.length,
        deliveredMessageCount: plan.recentMessages.length,
        summaryPasses,
        compactedThroughMessageId: targetThroughMessageId,
        usedExistingCapsule: storedCapsuleIsValid,
        fallback: false,
        ...earlierQuoteResult(earlierQuote),
      },
    };
  } catch (error) {
    console.warn('[Chat Continuity] Could not refresh the continuity capsule:', error);
    const fallbackCapsule = validStoredCapsule;
    const fallbackMessages = fallbackCapsule
      ? scopedLiveMessages.filter(message => message.id > fallbackCapsule.throughMessageId)
      : scopedLiveMessages.slice(-Math.max(1, input.messageLimit));
    const earlierQuote = earlierQuoteFor(fallbackMessages);
    return {
      recentMessages: fallbackMessages,
      capsule: fallbackCapsule,
      markdown: fallbackCapsule ? renderConversationContinuityContext(fallbackCapsule) : '',
      earlierQuoteMarkdown: earlierQuote.markdown,
      diagnostic: {
        estimatorId: CONVERSATION_TOKEN_ESTIMATOR_ID,
        trigger: plan.trigger,
        estimatedInputTokens: plan.estimatedInputTokens,
        rawMessageCount: scopedLiveMessages.length,
        deliveredMessageCount: fallbackMessages.length,
        summaryPasses,
        compactedThroughMessageId: fallbackCapsule?.throughMessageId,
        usedExistingCapsule: Boolean(fallbackCapsule),
        fallback: true,
        ...earlierQuoteResult(earlierQuote),
      },
    };
  }
};
