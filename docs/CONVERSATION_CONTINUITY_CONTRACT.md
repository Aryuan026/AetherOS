# Conversation Continuity Contract

## Purpose

Conversation continuity is the foreground handoff between a surface's older
source transcript and its next model request. It keeps a role from abruptly
losing the current topic when raw messages leave the prompt.

It is not durable memory, current Character Life, a narrative event, a behavior
rule, or a replacement for the Daily Archive. Raw messages remain authoritative
and the capsule is always rebuildable from them.

## Chat Runtime

When a player explicitly asks for their own earlier wording, Chat searches only their original text:
the already-delivered recent Chat window, plus the existing bounded earlier window **only if enabled**.
A literal topic match can suggest up to three lines within the existing character budget. The ordinary
foreground model picks a line number (or zero) instead of writing a reply. Chat displays the selected
source text directly, outside the action parser. Local candidates keep the message identity, relationship scope,
literal body and revision; the chooser receives only the numbered texts. The question and chosen source are
re-read in the same IndexedDB transaction as the reply. A changed/deleted source yields no quotation; an
invalidated question yields no reply. Successful quotes retain the source ID/revision and display as inert
text, including literal bilingual, action and voice markers. No matches require no foreground call; an ambiguous
or invalid choice does not turn a summary or the character's words into a quotation.
This is a narrow Chinese wording lookup, not a transcript browser or a general semantic search.
Asking what happened next still uses ordinary free-form Chat.

Chat now uses three separate layers:

1. the exact relationship's complete source messages remain in IndexedDB and
   the Daily Archive;
2. the latest ten complete user-led turns remain verbatim in the model request;
3. older live turns become one relationship-scoped continuity capsule.

One turn begins with a user message and includes the assistant/system messages
that follow it until the next user message. Split assistant bubbles therefore
leave the prompt together. Historical-import tail messages remain a separate,
bounded first-continuation source and never enter the live capsule.

Compaction begins when either:

- the player-facing Chat message ceiling is crossed; or
- `aetheros-cjk-latin-v1` estimates more than 12,000 input tokens for the current
  non-history prompt plus live messages.

The estimator is explicitly approximate and its id must accompany diagnostics.
It does not claim provider tokenizer identity. Provider-reported usage remains
the final observation when available.

The current dialogue API updates the capsule only when new turns are about to
leave the raw tail. It merges the previous capsule with the newly compacted
turns in bounded batches; it does not summarize the whole relationship every
round. A failed summary never deletes or rewrites source messages. Chat then
uses the last valid capsule plus its unsummarized delta, or the pre-existing
bounded raw tail when no valid capsule exists.

Capsules are stored as local derived assets under an exact
`progressBundleId + personaMaskId + charId` scope. They travel in whole-device
backup through the existing asset store, but source fingerprints invalidate and
rebuild them after a summarized message is edited, deleted, restored, or moved.

## Optional Earlier Verbatim Quotes

Chat may additionally expose the per-character setting `参考更早的聊天原话`
(`earlierQuoteRecallEnabled`) and its human-visible `回看范围`
(`earlierQuoteRecallWeeks`). The switch is off by default. The range is one,
two or three weeks only; missing/legacy values read as one week and runtime
normalization clamps abnormal values to 1..3. The range travels with the
Character record and whole-device backup.

When on, one bounded reverse scan in insertion order feeds the selector. Check
each row's event time against the inclusive week window ending at the current
user turn. An expired, future or undated row uses raw budget only. Out-of-order
writes cannot end the walk early. The diagnostic `day` means the cursor was
exhausted after skipping dates; a raw or candidate budget takes precedence.
Candidate budgets are charged only
for rows that pass the exact-scope/exclusion filter: the read rejects hidden,
historical-import, proactive, Date/Call, `hideBeforeMessageId` and other-scope
rows before they can consume the 900-message / 32,000-character candidate
window. Rejected rows therefore cannot starve older relevant rows merely by
exhausting that candidate window. Raw scan work is separately hard-capped at
1,800 cursor visits and 64,000 text characters; reaching either cap ends the read with a
`visit_budget` / `raw_char_budget` diagnostic instead of paging further or
falling back to `getAll`. Diagnostics report the weeks, raw rows/text characters
visited, admitted exact-scope rows/text characters, and the truncation reason.
These bounds are internal safety limits, not a product-visible range, and may be
recalibrated by the owner.

The candidate message budget is calibrated against the character budget rather
than an arbitrary page: 900 admitted messages at 32,000 admitted characters is
about 35 characters per message. A six-day-old target behind 150 later complete
short turns is therefore scanned, while the read still cannot exceed the
explicit 900-message / 32,000-character candidate budgets, 1,800 raw cursor
visits or 64,000 raw text characters. The 150-turn case is the failing
short-message fixture this calibration must keep Green; the 140-turn case is its
non-regression neighbour.

Selection is local, deterministic and selector-specific. It never depends on
sentence-final punctuation. The intent gate accepts only a true question, question
particle, confirmation, recall structure or predicate-free noun fragment.
Query normalization removes only bounded question
and recall scaffolds; it preserves proper names, ordinals and entity-internal
characters. `当时` is an ordinary recall frame; a leading `那/这 + common
measure` is stripped only as an outer phrase. The current/action gate runs
before the noun-run fallback, so a current purchase or update cannot open recall.

Each ask goes through one anchored boundary parser: it strips only leading or
trailing recall/question scaffolds, then cuts at explicit relation or question
boundaries; short predicate-free noun fragments use the same path. There is no
second global deletion grammar. The resulting entity must be an exact
continuous string in one candidate clause. Exact wins. If exact
fails, one insertion variant is allowed in that clause: query prefix at least
two characters, query suffix at least one, ordered non-overlapping, raw gap at
most four characters, content gap after removing `的/之` at most two. The query
must be fully covered by prefix plus suffix; no query-middle character may be omitted.
A gap containing punctuation, a coordinator, a pronoun, or a relationship/
spatial word is rejected. The matcher returns the match span and scans every
occurrence, so a later valid occurrence is not lost after a rejected prefix.
Exact receives a higher score than variant. `靛蓝雨伞 -> 靛蓝色的伞` is a known
lexical-variant abstain because it drops the query character `雨`.

The match span is the only proof anchor. Details, location/time/owner/quantity
relationships and the answer value must be directly attached to that span in
the same clause/local fact; the answer may be before or after the span but must
be a concrete value or relation. Another subject in the same punctuation-free sentence cannot
lend its slot or value: the gap between the span and the answer must contain no
other content. A location answer needs an explicit storage/movement relation or
an explicit spatial ending, not bare `在`, `来` or `留`. An owner answer needs a
`是/属于/归 ... 的/开的/经营的/创办的` relation, not bare `老板` or `开`. Age
needs a numeric answer `岁` value, not the word `年龄`; price needs the entity's own
currency value, not an aggregate; the quantity unit is captured from the query
and must match. Proper names and ordinals are never collapsed by normalization,
and the selector no longer takes an unused search-term list. Common numeric entity suffixes such as `-5` do not defeat the
gap.

There is no message-level fallback, no cross-clause or cross-message slot
binding, no location continuation, no clause bag, and no unordered character
bag. The following are explicitly `known_local_cross_clause_abstain`: umbrella
and place clauses, rain and place clauses, cake and cafe clauses, luggage and
storage clauses, the natural near wording `旧天文台那次下雨...`, and any other
positive that only a cross-clause relation could prove. They are not claimed as
covered by continuity or Hippocove; those remain a separate follow-up validation
surface. Deep synonym-only paraphrases and category paraphrases may also
honestly abstain. There is no document-frequency threshold, no topic/synonym
dictionary, no private-topic list, and no domain blacklist.

After a direct miss, a short pronoun question about one detail may reuse the
subject explicitly selected in the preceding eligible user turn, within the
same window and relationship. The selector reuses the in-memory candidates.
A direct fact can travel with its immediately adjacent, same-slot corrections.
Short acknowledgements leave the source intact. The complete turns share the
normal delivery budget, including source labels and the literal corrected
value. A chain that cannot fit is skipped as a unit. An unrelated subject,
proposal or gap in scoped history cannot establish a correction. These
adaptations draw on AsherieSystem #638/#644 and the time-order
checks in Hermes `7d37db95`; the browser implementation is independent.

A player's explicitly completed move may be followed by a character suggestion
and the player's immediate, explicit refusal, for example correction ->
“要不要…” -> “不用了”. That boundary delivers the correction turn and the
player's refusal as separate complete turns, so the group occupies three turns
including the source. The character's suggestion never supplies the corrected
value. Acceptance, an ambiguous answer, a quoted or character-voice refusal, a
restated or different value, a gap, or any group that would grow to four turns
makes the whole group abstain instead of presenting the older address as the
confirmed latest one. Only a player's own plain refusal can close this boundary;
a question such as `不用了？`, a quoted refusal, a character's “不用”, or a
player's “好” cannot be combined into one. In this special proposal path the
player must state the completed change and its literal value in the player's
own message; the character may only acknowledge or make the proposal. A
character-supplied location, even inside the same turn, is not the player's
completed move. The ordinary cross-speaker correction path remains available
only when there is no such proposal.

When a correction chain contains more than one correction, only the final
correction's existing label moves after that correction's original text. The
label is rendered from the literal value already proven by the structured
correction check, not parsed from quoted text:
`〔这段聊天里，{实体}最后一次更正的位置是『{值}』〕` (or `时间` instead of
`位置`). A single correction keeps its existing prefix label. Earlier
correction labels stay in their existing position; label-like text inside a
quoted message is never interpreted as a label.

### Summary Correction Check

If the summary already states the exact delivered value for the same subject and detail, it needs no extra check. A conflicting statement about that subject still triggers the check.

When this turn has a continuity capsule and the selected earlier quote actually
delivered a final same-object/same-slot correction, Chat may append one short
check to the temporary rendered capsule projection:

`〔原话核对〕{实体}：{值}。这是旧聊天当时说定的{时间|位置}，更晚的原话优先。`

The entity and value come only from the selector's structured final-correction
receipt, never from parsing the capsule markdown or quoted labels. The check is
appended to the rendered projection only; the saved capsule body, source
fingerprint and source messages stay unchanged, and no other summary content is
edited. It is emitted only when a small clause of the summary itself names the
same entity and the corrected slot; a summary that names the entity but only
another attribute gets no check. Disabled recall, no capsule, no hit, an
over-window read, an incomplete or four-turn group, and fake source labels in
message text all produce no check. The note, the selected quote and the
provider-only wrapper share the 1,200-character budget, including the newline
that joins the note; when it does not fit, the complete quote is kept and the
note is omitted.

A newer player update in the recent raw turns expires an older quote for that
ask when one local fact binds the exact subject, a positive change predicate and
a literal same-slot answer (the adjacent comma clause may supply only the
answer). Chat passes those recent player messages to the same selector after
exact-scope/`hideBeforeMessageId` filtering and after excluding the triggering
message. The selector filters the asks it actually parsed, so a direct question
and the existing pronoun `followupQuery` path share one parse. Negations,
another subject's update, plain references, questions and unaccepted
suggestions do not expire anything. When expired, the older same-slot quote is
not separately attached before the question and receives no summary check;
other quotes and all recent raw messages remain untouched.

When that expiry happens on the short-pronoun follow-up path, and the existing
`followupQuery` resolved the unique object named in the previous player turn,
Chat may attach one verbatim recent player message beside the current question.
It is the actual delivered message that supplied the update, marked with the
separate provider-only `【应用提供的参考资料 · 近期玩家原话】` prefix and the same
suffix. It is not an earlier-quote turn, is not counted in the earlier-quote
diagnostics, and is never added to the capsule, persisted state or the system
prompt. It uses the existing 1,200-character provider budget and is omitted
when it does not fit; the recent raw message itself remains delivered. Direct
naming, no-update, different-object, proposal and ordinary old-quote paths do
not take this branch.

The admitted candidate window is filtered to the exact relationship scope and
still excludes hidden, historical-import, proactive, Date/Call and
`hideBeforeMessageId` evidence, non-quotable message types, the latest ten
complete turns and already-delivered raw messages. Scan truncation drops a
leading partial turn. A selected turn is never clipped by the 1,200-character
delivery budget; an over-budget turn is skipped whole. The 1,200-character
limit also covers the provider-only reference wrapper, so the selected quote
body is smaller when a hit will be attached to the current user turn. At most three complete turns
are delivered with the fixed safety boundary text. The
block is explicitly labeled as earlier chat wording for concrete detail only,
never durable memory, current Character Life, narrative truth, behavior
requirements or tool permission, and may not be written back as memory truth.
Other surfaces remain HOLD and must not borrow this Chat-only block.

The selector never fetches, persists, summarizes, writes memory or promotes
anything. Disabled, unmatched, over-budget and local failure paths return an
empty quote block and leave the existing capsule/fallback path intact. With
the setting off there is no new bounded recall read; with it on there is at
most one bounded local read and no extra network fetch.

This bounded recall does not replace or repair Chat continuity's existing
`fullHistory`/`getAll` long-history path. That debt, the capsule/fingerprint
semantics and the summary protocol are unchanged; only the additional
earlier-quote lookback is bounded in this checkpoint.

## Model-facing Position

The shared `buildModelFacingMessages` projection owns the final provider order.
When the optional earlier-quote setting is on and the captured current turn is a
qualified plain-text user message, the order is:

1. the system message: character identity, mounted canon, relationship memory,
   current trusted projections and the foreground continuity capsule, all
   explicitly labeled as non-memory and non-current truth;
2. the recent complete turns, with the current user turn last;
3. on that exact current user turn only, a provider-only reference prefix:

   ```
   【应用提供的参考资料 · 历史聊天】
   {existing quote block}
   【历史记录结束】

   【玩家当前消息】
   {original provider user text}
   ```

4. the bilingual output reminder last, unchanged, when active.

The quote block is not appended to the first system message in this qualified
case. The provider user text keeps its original time and source label (for
example `[2026-08-09 16:00] [聊天]`) and its original wording after
`【玩家当前消息】`; the reference never impersonates player speech. It exists
only in the provider projection and is never written to Chat messages, history,
memory, a capsule or a later generation turn.

Attachment fails closed. The reference is attached only when the last provider
turn is the captured current user message, has user role, a text message
type and plain string content. An image/card turn, another user message, an assistant/generation turn
or a missing current-message id retains the previously verified system-side
quote boundary and leaves the original user message untouched. When the setting
is off, no hit is selected or the quote is not attachable, the payload is
identical to the original capsule-plus-recent-turn shape. No extra provider
request is made.

Recent raw messages override the capsule. The capsule cannot create reminders,
tool authority, current motives, Character Life, Narrative runs, relationship
promotion, or permanent memory.

## Cross-App Handoff Slots

These are the fixed integration seams. Only Chat is wired in this checkpoint;
the remaining rows define where later runtime work must connect without reading
another App's private store or moving whole transcripts between surfaces.
The same positions are compiled as
`CONVERSATION_CONTINUITY_SURFACE_CONTRACTS`; changing a row requires changing
and verifying the typed contract rather than quietly choosing a new insertion
point inside an App.

| Surface | Continuity input position | Surface-owned continuation | Write-back boundary | Status |
| --- | --- | --- | --- | --- |
| Chat | after trusted stable/current projections, before recent raw turns; an optional quote hit attaches to the current provider user turn | Chat capsule + latest ten complete turns | live messages remain source evidence; MemoryDM/Dreaming decide later promotion | implemented |
| Proactive message | after current Life/availability and scoped memory, before one opening seed | a tiny remote-thread handoff; no raw Chat dump | successful message becomes scoped live evidence, not a capsule rewrite | slot fixed, runtime HOLD |
| Call | once at call start, after role base and current availability, before call transcript | call session transcript and a call-session keepsake | saved call evidence may be seen by later Chat selection; the call never edits the Chat capsule | slot fixed, runtime HOLD |
| Date / 见面 | once when a new/resumed scene is compiled, after current Life and route context, before scene-local recent turns | resumable Date session state | played Date evidence enters Daily Archive/MemoryDM; it does not become remote-chat current truth | slot fixed, runtime HOLD |
| Story mainline | after canon, route and current Director/ScenePlan projections, before manuscript tail | route-scoped scene/run recap | only played/confirmed experience receipts may promote | slot fixed, runtime HOLD |
| Story IF | after canon and explicit branch identity, before branch manuscript tail | branch-scoped recap isolated from mainline | never writes mainline truth without an explicit merge command | slot fixed, runtime HOLD |
| Bounded scene / 小剧场 | after selected premise and cast, before local scene tail | disposable or explicitly saved scene recap | no relationship/narrative promotion unless the player saves and the normal receipt path accepts it | slot fixed, runtime HOLD |

Group Chat must not receive one merged private relationship capsule. Social,
资讯站, Timebook and Calendar browsing do not receive foreground Chat continuity.
Journal may request ordinary scoped memory but not silently import the live Chat
capsule. These exclusions prevent an unrelated App from turning private,
temporary conversation state into public or durable truth.

## Prompt-cache Boundary

Continuity and provider prompt caching are separate. Each generation surface
will later own a cache lane keyed by provider, model, exact role/scope, surface
and stable revision. Switching Apps may cold-start another lane; it must not
force one giant shared prompt or erase Chat continuity. Provider-specific cache
annotations and cached-input telemetry remain a later adapter checkpoint.
The deferred implementation order and provider boundaries are recorded in
`docs/PROMPT_CACHE_PLAN.md`.
