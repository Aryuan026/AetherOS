
import React, { useEffect, useRef, useState } from 'react';
import Modal from '../os/Modal';
import { ChatReplyMode, CharacterProfile, Message, EmojiCategory, MessageRelationshipScope } from '../../types';
import { chatHistoryStart, chatScopeKey, countChatHistory, readChatWindow } from '../../utils/chatHistory';

const PUBLIC_EMOJI_PACK_ORDER = new Map<string, number>([
    ['theme-starry-baby', 0],
    ['theme-smiling-snowman', 1],
    ['theme-doodle-ji', 2],
    ['theme-haoqi-crow', 3],
    ['theme-sun-fruit', 4],
]);

const HISTORY_PAGE_SIZE = 50;

function HistoryManager({ scope, character, onSelect }: {
    scope: MessageRelationshipScope;
    character: CharacterProfile;
    onSelect: (message: Message) => void;
}) {
    const [cursors, setCursors] = useState<number[]>([]);
    const [page, setPage] = useState<Awaited<ReturnType<typeof readChatWindow>>>();
    const [total, setTotal] = useState<number>();
    const [needsCount, setNeedsCount] = useState(false);
    const [failed, setFailed] = useState(false);
    const beforeId = cursors[cursors.length - 1];
    const offset = cursors.length * HISTORY_PAGE_SIZE;
    const start = chatHistoryStart(character, scope);

    useEffect(() => {
        const controller = new AbortController();
        const signal = controller.signal;
        readChatWindow(scope, HISTORY_PAGE_SIZE, { beforeId, hideSystemLogs: character.hideSystemLogs, signal })
            .then(result => {
                if (signal.aborted) return;
                setPage(result);
                if (beforeId === undefined) {
                    setNeedsCount(result.hasMore);
                    if (!result.hasMore) setTotal(result.messages.length);
                }
            })
            .catch(() => { if (!signal.aborted) setFailed(true); });
        return () => controller.abort();
    }, [scope, character.hideSystemLogs, beforeId]);

    useEffect(() => {
        if (!needsCount) return;
        const controller = new AbortController();
        countChatHistory(scope, character.hideSystemLogs, controller.signal)
            .then(count => { if (!controller.signal.aborted) setTotal(count); })
            .catch(() => { /* A failed total does not prevent paging. */ });
        return () => controller.abort();
    }, [scope, character.hideSystemLogs, needsCount]);

    const changePage = (next: number[]) => {
        setPage(undefined);
        setFailed(false);
        setCursors(next);
    };

    return (
        <div className="space-y-2">
            <p className="text-xs text-slate-500 text-center">点击消息，设为当前对话的新起点。更早的消息将被隐藏且不发送给 AI。</p>
            <div className="flex items-center justify-between gap-1 text-xs">
                <button className="px-2 py-2 text-primary disabled:text-slate-300" disabled={!cursors.length}
                    onClick={() => changePage(cursors.slice(0, -1))}>上一页</button>
                <span className="text-slate-500">
                    {page?.messages.length ? `${offset + 1}–${offset + page.messages.length} 条` : ''}
                    {total !== undefined && ` 共 ${total} 条`}
                </span>
                <button className="px-2 py-2 text-primary disabled:text-slate-300" disabled={!page?.hasMore}
                    onClick={() => page?.hasMore && changePage([...cursors, page.messages[0].id])}>下一页</button>
            </div>
            <div key={beforeId ?? 'latest'} className="space-y-2 max-h-[50vh] overflow-y-auto no-scrollbar p-1">
                {!page?.messages.length && <p className="text-center text-xs text-slate-500">
                    {failed ? '读取失败，请重新打开' : page ? '暂无消息' : '正在读取…'}
                </p>}
                {page?.messages.slice().reverse().map(m => (
                    <button key={m.id} onClick={() => onSelect(m)} className={`w-full text-left p-3 rounded-xl border text-xs flex gap-2 items-start ${start === m.id ? 'bg-primary/10 border-primary ring-1 ring-primary' : 'bg-white border-slate-100 hover:bg-slate-50'}`}>
                        <span className="text-slate-400 font-mono whitespace-nowrap pt-0.5">[{new Date(m.timestamp).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}]</span>
                        <span className="flex-1 min-w-0">
                            <span className="block font-bold text-slate-600 mb-0.5">{m.role === 'user' ? '我' : m.role === 'system' ? '系统' : character.name}</span>
                            <span className="block text-slate-500 truncate">{m.content}</span>
                        </span>
                        {start === m.id && <span className="text-primary font-bold text-[10px] bg-white px-2 rounded-full border border-primary/20">起点</span>}
                    </button>
                ))}
            </div>
        </div>
    );
}

interface ChatModalsProps {
    modalType: string;
    setModalType: (v: any) => void;
    // Data Props
    transferAmt: string;
    setTransferAmt: (v: string) => void;
    emojiImportText: string;
    setEmojiImportText: (v: string) => void;
    settingsContextLimit: number;
    setSettingsContextLimit: (v: number) => void;
    settingsEarlierQuoteRecall: boolean;
    setSettingsEarlierQuoteRecall: (v: boolean) => void;
    settingsEarlierQuoteWeeks: number;
    setSettingsEarlierQuoteWeeks: (v: number) => void;
    settingsHideSysLogs: boolean;
    setSettingsHideSysLogs: (v: boolean) => void;
    settingsReplyMode: ChatReplyMode;
    setSettingsReplyMode: (v: ChatReplyMode) => void;
    settingsNarration: boolean;
    setSettingsNarration: (v: boolean) => void;
    settingsSplitBubbles: boolean;
    setSettingsSplitBubbles: (v: boolean) => void;
    preserveContext: boolean;
    setPreserveContext: (v: boolean) => void;
    editContent: string;
    setEditContent: (v: string) => void;
    
    // New Category Props
    newCategoryName: string;
    setNewCategoryName: (v: string) => void;
    onAddCategory: () => void;

    // Archive Props
    archivePrompts: {id: string, name: string, content: string}[];
    selectedPromptId: string;
    setSelectedPromptId: (id: string) => void;
    editingPrompt: {id: string, name: string, content: string} | null;
    setEditingPrompt: (p: any) => void;
    isSummarizing: boolean;

    // Selection Props
    selectedMessage: Message | null;
    selectedEmoji: {name: string, url: string, categoryId?: string, source?: string} | null;
    selectedCategory: EmojiCategory | null;
    activeCharacter: CharacterProfile;
    messages: Message[];
    historyScope?: MessageRelationshipScope;

    // Handlers
    onTransfer: () => void;
    onImportEmoji: () => void;
    onSaveSettings: () => void;
    onBgUpload: (file: File) => void;
    onRemoveBg: () => void;
    onClearHistory: () => void;
    onArchive: () => void;
    onCreatePrompt: () => void;
    onEditPrompt: () => void;
    onSavePrompt: () => void;
    onDeletePrompt: (id: string) => void;
    onSetHistoryStart: (message?: Message) => void;
    onEnterSelectionMode: () => void;
    onReplyMessage: () => void;
    onEditMessageStart: () => void;
    onConfirmEditMessage: () => void;
    onDeleteMessage: () => void;
    onCopyMessage: () => void;
    onDeleteEmoji: () => void;
    onDeleteCategory: () => void;
    // Category Visibility
    allCharacters?: CharacterProfile[];
    onSaveCategoryVisibility?: (categoryId: string, allowedCharacterIds: string[] | undefined, visibilityMode?: EmojiCategory['visibilityMode']) => void;
    emojiCategories?: EmojiCategory[];
    onTogglePublicEmojiCategory?: (categoryId: string, enabled: boolean) => void;
    // Translation
    translationEnabled?: boolean;
    onToggleTranslation?: () => void;
    translateSourceLang?: string;
    translateTargetLang?: string;
    onSetTranslateSourceLang?: (lang: string) => void;
    onSetTranslateLang?: (lang: string) => void;
    // Voice TTS
    chatVoiceEnabled?: boolean;
    onToggleChatVoice?: () => void;
    chatVoiceLang?: string;
    onSetChatVoiceLang?: (lang: string) => void;
    // Voice generation from long-press
    onGenerateVoice?: () => void;
    voiceAvailable?: boolean; // true if char has voiceProfile configured
}

const ChatModals: React.FC<ChatModalsProps> = ({
    modalType, setModalType,
    transferAmt, setTransferAmt,
    emojiImportText, setEmojiImportText,
    settingsContextLimit, setSettingsContextLimit,
    settingsEarlierQuoteRecall, setSettingsEarlierQuoteRecall,
    settingsEarlierQuoteWeeks, setSettingsEarlierQuoteWeeks,
    settingsHideSysLogs, setSettingsHideSysLogs,
    settingsReplyMode, setSettingsReplyMode,
    settingsNarration, setSettingsNarration,
    settingsSplitBubbles, setSettingsSplitBubbles,
    preserveContext, setPreserveContext,
    editContent, setEditContent,
    newCategoryName, setNewCategoryName, onAddCategory,
    archivePrompts, selectedPromptId, setSelectedPromptId,
    editingPrompt, setEditingPrompt, isSummarizing,
    selectedMessage, selectedEmoji, selectedCategory, activeCharacter, messages,
    historyScope,
    onTransfer, onImportEmoji, onSaveSettings,
    onBgUpload, onRemoveBg, onClearHistory,
    onArchive, onCreatePrompt, onEditPrompt, onSavePrompt, onDeletePrompt,
    onSetHistoryStart, onEnterSelectionMode, onReplyMessage, onEditMessageStart, onConfirmEditMessage, onDeleteMessage, onCopyMessage, onDeleteEmoji, onDeleteCategory,
    allCharacters = [], onSaveCategoryVisibility, emojiCategories = [], onTogglePublicEmojiCategory,
    translationEnabled, onToggleTranslation, translateSourceLang, translateTargetLang, onSetTranslateSourceLang, onSetTranslateLang,
    chatVoiceEnabled, onToggleChatVoice, chatVoiceLang, onSetChatVoiceLang,
    onGenerateVoice, voiceAvailable
}) => {
    const bgInputRef = useRef<HTMLInputElement>(null);
    const [visibilitySelection, setVisibilitySelection] = useState<Set<string>>(new Set());
    const publicEmojiCategories = emojiCategories
        .filter(category => category.source === 'public')
        .sort((a, b) => {
            const orderA = PUBLIC_EMOJI_PACK_ORDER.get(a.packId || '') ?? 1000;
            const orderB = PUBLIC_EMOJI_PACK_ORDER.get(b.packId || '') ?? 1000;
            return orderA - orderB || a.name.localeCompare(b.name, 'zh-Hans-CN');
        });

    const openVisibilityModal = () => {
        if (selectedCategory) {
            setVisibilitySelection(new Set(selectedCategory.allowedCharacterIds || []));
            setModalType('category-visibility');
        }
    };

    const toggleVisibilityChar = (charId: string) => {
        setVisibilitySelection(prev => {
            const next = new Set(prev);
            if (next.has(charId)) next.delete(charId);
            else next.add(charId);
            return next;
        });
    };

    const handleSaveVisibility = () => {
        if (selectedCategory && onSaveCategoryVisibility) {
            const ids = Array.from(visibilitySelection);
            const keepAllowlist = selectedCategory.visibilityMode === 'allowlist';
            onSaveCategoryVisibility(
                selectedCategory.id,
                ids.length > 0 || keepAllowlist ? ids : undefined,
                keepAllowlist || ids.length > 0 ? 'allowlist' : 'all',
            );
        }
        setModalType('none');
    };

    return (
        <>
            <Modal 
                isOpen={modalType === 'transfer'} title="Credits 转账" onClose={() => setModalType('none')}
                footer={<><button onClick={() => setModalType('none')} className="flex-1 py-3 bg-slate-100 rounded-2xl">取消</button><button onClick={onTransfer} className="flex-1 py-3 bg-orange-500 text-white rounded-2xl">确认</button></>}
            ><input type="number" value={transferAmt} onChange={e => setTransferAmt(e.target.value)} className="w-full bg-slate-100 rounded-2xl px-5 py-4 text-lg font-bold" autoFocus /></Modal>

            {/* New Category Modal */}
            <Modal 
                isOpen={modalType === 'add-category'} title="新建表情分类" onClose={() => setModalType('none')}
                footer={<button onClick={onAddCategory} className="w-full py-3 bg-primary text-white font-bold rounded-2xl">创建</button>}
            >
                <input 
                    value={newCategoryName} 
                    onChange={e => setNewCategoryName(e.target.value)} 
                    placeholder="输入分类名称..." 
                    className="w-full bg-slate-100 rounded-2xl px-5 py-4 text-base font-bold focus:outline-none focus:ring-2 focus:ring-primary/20 transition-all text-slate-700" 
                    autoFocus 
                />
            </Modal>

            <Modal 
                isOpen={modalType === 'emoji-import'} title="表情注入" onClose={() => setModalType('none')}
                footer={<button onClick={onImportEmoji} className="w-full py-4 bg-primary text-white font-bold rounded-2xl">添加至当前分类</button>}
            >
                <div className="space-y-3">
                    <p className="text-xs text-slate-400">表情将导入到你当前选中的分类。</p>
                    <textarea value={emojiImportText} onChange={e => setEmojiImportText(e.target.value)} placeholder="Name--URL (每行一个)" className="w-full h-40 bg-slate-100 rounded-2xl p-4 resize-none" />
                </div>
            </Modal>

            <Modal 
                isOpen={modalType === 'chat-settings'} title="聊天设置" onClose={() => setModalType('none')}
                footer={<button onClick={onSaveSettings} className="w-full py-3 bg-primary text-white font-bold rounded-2xl">保存设置</button>}
            >
                <div className="space-y-6">
                    <section>
                        <div className="mb-2 flex items-end justify-between gap-3">
                            <div>
                                <div className="text-xs font-bold uppercase tracking-[0.12em] text-slate-400">回复格式</div>
                                <p className="mt-1 text-[11px] leading-relaxed text-slate-400">只调整文本结构与气泡呈现，不改变角色怎么说话。</p>
                            </div>
                            <span className="shrink-0 rounded-full bg-violet-50 px-2 py-1 text-[10px] font-bold text-violet-500">关系内设置</span>
                        </div>
                        <div className="grid grid-cols-1 gap-2">
                            <button
                                type="button"
                                onClick={() => setSettingsReplyMode('preserve')}
                                aria-pressed={settingsReplyMode === 'preserve'}
                                className={`rounded-2xl border p-3 text-left transition-all ${settingsReplyMode === 'preserve' ? 'border-violet-300 bg-violet-50 shadow-sm shadow-violet-100' : 'border-slate-200 bg-white'}`}
                            >
                                <div className="flex items-center justify-between gap-3">
                                    <span className={`text-sm font-bold ${settingsReplyMode === 'preserve' ? 'text-violet-700' : 'text-slate-700'}`}>跟随玩家格式</span>
                                    <span aria-hidden="true" className={`flex h-5 w-5 items-center justify-center rounded-full border text-[11px] ${settingsReplyMode === 'preserve' ? 'border-violet-500 bg-violet-500 text-white' : 'border-slate-300 text-transparent'}`}>{settingsReplyMode === 'preserve' ? '✓' : ''}</span>
                                </div>
                                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">跟随你使用的对白、括号动作和叙述格式。整次回复默认显示在一个气泡里。</p>
                            </button>
                            <button
                                type="button"
                                onClick={() => setSettingsReplyMode('texting')}
                                aria-pressed={settingsReplyMode === 'texting'}
                                className={`rounded-2xl border p-3 text-left transition-all ${settingsReplyMode === 'texting' ? 'border-sky-300 bg-sky-50 shadow-sm shadow-sky-100' : 'border-slate-200 bg-white'}`}
                            >
                                <div className="flex items-center justify-between gap-3">
                                    <span className={`text-sm font-bold ${settingsReplyMode === 'texting' ? 'text-sky-700' : 'text-slate-700'}`}>只发消息</span>
                                    <span aria-hidden="true" className={`flex h-5 w-5 items-center justify-center rounded-full border text-[11px] ${settingsReplyMode === 'texting' ? 'border-sky-500 bg-sky-500 text-white' : 'border-slate-300 text-transparent'}`}>{settingsReplyMode === 'texting' ? '✓' : ''}</span>
                                </div>
                                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">保持微信式远程聊天；独立消息用换行分开，页面再拆成多个气泡。</p>
                            </button>
                        </div>
                        <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-[10px] leading-relaxed text-slate-400">只跟随格式，不学习你的语气、措辞或口癖；角色仍按自己的设定说话。</p>
                        <div className="mt-2 divide-y divide-slate-100">
                            {[
                                { id: 'narration', label: '动作旁白样式', checked: settingsNarration, toggle: setSettingsNarration,
                                    hint: settingsSplitBubbles ? '括号里的动作和场景单独显示在气泡外。' : '括号里的动作和场景在气泡内另起一行。' },
                                { id: 'split', label: '拆分气泡', checked: settingsSplitBubbles, toggle: setSettingsSplitBubbles,
                                    hint: '遇到空行换一个气泡。长按任一段仍可复制整条原文。' },
                            ].map(({ id, label, checked, toggle, hint }) => (
                                <button key={id} type="button" role="switch" aria-checked={checked}
                                    aria-label={label} aria-describedby={`chat-${id}-hint`}
                                    onClick={() => toggle(!checked)}
                                    className="flex w-full items-center justify-between gap-3 py-3 text-left"
                                >
                                    <span>
                                        <span className="block text-sm font-bold text-slate-700">{label}</span>
                                        <span id={`chat-${id}-hint`} className="mt-1 block text-[11px] leading-relaxed text-slate-500">{hint}</span>
                                    </span>
                                    <span aria-hidden="true" className={`flex h-6 w-10 shrink-0 items-center rounded-full p-1 transition-colors ${checked ? 'bg-primary' : 'bg-slate-200'}`}>
                                        <span className={`h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${checked ? 'translate-x-4' : ''}`} />
                                    </span>
                                </button>
                            ))}
                        </div>
                    </section>

                     <div>
                         <label className="text-xs font-bold text-slate-400 uppercase mb-2 block">聊天背景</label>
                         <div onClick={() => bgInputRef.current?.click()} className="h-24 bg-slate-100 rounded-xl border-2 border-dashed border-slate-200 flex items-center justify-center cursor-pointer hover:border-primary/50 overflow-hidden relative">
                             {activeCharacter.chatBackground ? <img src={activeCharacter.chatBackground} className="w-full h-full object-cover opacity-60" /> : <span className="text-xs text-slate-400">点击上传图片 (原画质)</span>}
                             {activeCharacter.chatBackground && <span className="absolute z-10 text-xs bg-white/80 px-2 py-1 rounded">更换</span>}
                         </div>
                         <input type="file" ref={bgInputRef} className="hidden" accept="image/*" onChange={(e) => e.target.files?.[0] && onBgUpload(e.target.files[0])} />
                         {activeCharacter.chatBackground && <button onClick={onRemoveBg} className="text-[10px] text-red-400 mt-1">移除背景</button>}
                     </div>
                     <div>
                         <label className="text-xs font-bold text-slate-400 uppercase mb-2 block">接续整理上限 ({settingsContextLimit} 条)</label>
                         <input type="range" min="20" max="5000" step="10" value={settingsContextLimit} onChange={e => setSettingsContextLimit(parseInt(e.target.value))} className="w-full h-2 bg-slate-200 rounded-full appearance-none accent-primary" />
                         <div className="flex justify-between text-[10px] text-slate-400 mt-1"><span>20（更早整理）</span><span>5000（较晚整理）</span></div>
                         <p className="mt-2 text-[10px] leading-relaxed text-slate-400">输入过长时也会提前整理：保留最近 10 轮原文，更早内容折成接续便签，聊天记录不会删除。</p>
                     </div>

                     <div className="pt-2 border-t border-slate-100">
                         <button
                             type="button"
                             aria-pressed={settingsEarlierQuoteRecall}
                             onClick={() => setSettingsEarlierQuoteRecall(!settingsEarlierQuoteRecall)}
                             className="flex w-full items-center justify-between text-left"
                         >
                             <span className="text-xs font-bold text-slate-400 uppercase">参考更早的聊天原话</span>
                             <span aria-hidden="true" className={`flex h-6 w-10 items-center rounded-full p-1 transition-colors ${settingsEarlierQuoteRecall ? 'bg-primary' : 'bg-slate-200'}`}>
                                 <span className={`h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${settingsEarlierQuoteRecall ? 'translate-x-4' : ''}`}></span>
                             </span>
                         </button>
                         <p className="text-[10px] text-slate-400 mt-2 leading-relaxed">
                             默认关闭。开启后，只在与当前话题相关时，从同一关系更早的聊天里取少量完整原话补足具体细节；不是长期记忆，也不会写回记忆。
                         </p>
                         {settingsEarlierQuoteRecall && (
                             <div className="mt-3">
                                 <div className="text-[10px] font-bold text-slate-400 uppercase mb-1.5">回看范围</div>
                                 <div className="grid grid-cols-3 gap-2">
                                     {[1, 2, 3].map(weeks => (
                                         <button
                                             key={weeks}
                                             type="button"
                                             aria-pressed={settingsEarlierQuoteWeeks === weeks}
                                             onClick={() => setSettingsEarlierQuoteWeeks(weeks)}
                                             className={`min-h-11 rounded-xl border px-2 py-2 text-xs font-bold transition-all ${settingsEarlierQuoteWeeks === weeks ? 'border-primary bg-primary/10 text-primary' : 'border-slate-200 bg-white text-slate-500'}`}
                                         >
                                             {weeks} 周
                                         </button>
                                     ))}
                                 </div>
                                 <p className="mt-2 text-[10px] text-slate-400 leading-relaxed">
                                     默认 1 周，最多 3 周。只往回看这个范围内的聊天；内部另有不可调整的读取上限，避免一次扫描过多本地历史。
                                 </p>
                             </div>
                         )}
                     </div>

                     <div className="pt-2 border-t border-slate-100">
                         <div className="flex justify-between items-center cursor-pointer" onClick={() => setSettingsHideSysLogs(!settingsHideSysLogs)}>
                             <label className="text-xs font-bold text-slate-400 uppercase pointer-events-none">隐藏系统日志</label>
                             <div className={`w-10 h-6 rounded-full p-1 transition-colors flex items-center ${settingsHideSysLogs ? 'bg-primary' : 'bg-slate-200'}`}>
                                 <div className={`w-4 h-4 bg-white rounded-full shadow-sm transition-transform ${settingsHideSysLogs ? 'translate-x-4' : ''}`}></div>
                             </div>
                         </div>
                         <p className="text-[10px] text-slate-400 mt-2 leading-relaxed">
                             开启后，将不再显示 Date/App 产生的上下文提示文本（转账、戳一戳、图片发送提示除外）。
                         </p>
                     </div>

                     {/* Translation Settings */}
                     <div className="pt-2 border-t border-slate-100">
                         <div className="flex justify-between items-center cursor-pointer" onClick={onToggleTranslation}>
                             <label className="text-xs font-bold text-slate-400 uppercase pointer-events-none">消息翻译</label>
                             <div className={`w-10 h-6 rounded-full p-1 transition-colors flex items-center ${translationEnabled ? 'bg-primary' : 'bg-slate-200'}`}>
                                 <div className={`w-4 h-4 bg-white rounded-full shadow-sm transition-transform ${translationEnabled ? 'translate-x-4' : ''}`}></div>
                             </div>
                         </div>
                         <p className="text-[10px] text-slate-400 mt-1 leading-relaxed">
                             开启后，AI 消息自动翻译为「选」的语言显示，点「译」切换到目标语言。
                         </p>
                         {translationEnabled && (
                             <div className="mt-3 space-y-3">
                                 {/* Source Language (选) */}
                                 <div>
                                     <label className="text-[10px] font-bold text-slate-400 mb-1.5 block">选（气泡显示语言）</label>
                                     <div className="flex flex-wrap gap-1.5">
                                         {['中文', 'English', '日本語', '한국어', 'Français', 'Español'].map(lang => (
                                             <button
                                                 key={`src-${lang}`}
                                                 onClick={() => onSetTranslateSourceLang?.(lang)}
                                                 className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-all ${translateSourceLang === lang ? 'bg-slate-700 text-white' : 'bg-slate-100 text-slate-500'}`}
                                             >
                                                 {lang}
                                             </button>
                                         ))}
                                     </div>
                                 </div>
                                 {/* Target Language (译) */}
                                 <div>
                                     <label className="text-[10px] font-bold text-slate-400 mb-1.5 block">译（翻译目标语言）</label>
                                     <div className="flex flex-wrap gap-1.5">
                                         {['中文', 'English', '日本語', '한국어', 'Français', 'Español'].map(lang => (
                                             <button
                                                 key={`tgt-${lang}`}
                                                 onClick={() => onSetTranslateLang?.(lang)}
                                                 className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-all ${translateTargetLang === lang ? 'bg-primary text-white' : 'bg-slate-100 text-slate-500'}`}
                                             >
                                                 {lang}
                                             </button>
                                         ))}
                                     </div>
                                 </div>
                                 {/* Preview */}
                                 <div className="text-[11px] text-center text-slate-500 bg-slate-50 rounded-lg py-2">
                                     选<span className="font-bold text-slate-700">{translateSourceLang || '?'}</span> 译<span className="font-bold text-primary">{translateTargetLang || '?'}</span>
                                 </div>
                             </div>
                         )}
                     </div>

                     {/* Voice TTS */}
                     <div className="pt-2 border-t border-slate-100">
                         <div className="flex justify-between items-center cursor-pointer" onClick={onToggleChatVoice}>
                             <label className="text-xs font-bold text-slate-400 uppercase pointer-events-none">语音消息</label>
                             <div className={`w-10 h-6 rounded-full p-1 transition-colors flex items-center ${chatVoiceEnabled ? 'bg-emerald-400' : 'bg-slate-200'}`}>
                                 <div className={`w-4 h-4 bg-white rounded-full shadow-sm transition-transform ${chatVoiceEnabled ? 'translate-x-4' : ''}`}></div>
                             </div>
                         </div>
                         <p className="text-[10px] text-slate-400 mt-1 leading-relaxed">
                             开启后，AI 回复自动生成语音条（需配置 MiniMax 和角色语音）。
                         </p>
                         {chatVoiceEnabled && (
                             <div className="mt-3">
                                 <label className="text-[10px] font-bold text-slate-400 mb-1.5 block">语音语种</label>
                                 <div className="flex flex-wrap gap-1.5">
                                     {[{v:'',l:'默认'},{v:'en',l:'English'},{v:'ja',l:'日本語'},{v:'ko',l:'한국어'},{v:'fr',l:'Français'},{v:'es',l:'Español'}].map(opt => (
                                         <button key={opt.v} onClick={() => onSetChatVoiceLang?.(opt.v)}
                                             className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-all ${chatVoiceLang === opt.v ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-500'}`}>
                                             {opt.l}
                                         </button>
                                     ))}
                                 </div>
                                 {chatVoiceLang && <p className="text-[10px] text-emerald-600/70 mt-1.5">选择非默认语种时，AI 台词会先翻译再生成语音。</p>}
                             </div>
                         )}
                     </div>

                     <div className="pt-2 border-t border-slate-100">
                         <button onClick={() => setModalType('history-manager')} className="w-full py-3 bg-slate-50 text-slate-600 font-bold rounded-2xl border border-slate-200 active:scale-95 transition-transform flex items-center justify-center gap-2">
                             管理上下文 / 隐藏历史
                         </button>
                         <p className="text-[10px] text-slate-400 mt-2 text-center">只影响当前面具和进度下的这段对话。更早的记录不会发给 AI。</p>
                     </div>
                     
                     <div className="pt-2 border-t border-slate-100">
                         <label className="text-xs font-bold text-red-400 uppercase mb-3 block">危险区域 (Danger Zone)</label>
                         <div className="flex items-center gap-2 mb-3 cursor-pointer" onClick={() => setPreserveContext(!preserveContext)}>
                             <div className={`w-5 h-5 rounded-full border flex items-center justify-center transition-colors ${preserveContext ? 'bg-primary border-primary' : 'bg-slate-100 border-slate-300'}`}>
                                 {preserveContext && <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>}
                             </div>
                             <span className="text-sm text-slate-600">清空时保留最后10条记录 (维持语境)</span>
                         </div>
                         <button onClick={onClearHistory} className="w-full py-3 bg-red-50 text-red-500 font-bold rounded-2xl border border-red-100 active:scale-95 transition-transform flex items-center justify-center gap-2">
                             清空当前对话（含已隐藏记录）
                         </button>
                     </div>
                </div>
            </Modal>

            {/* Archive Settings Modal */}
            <Modal isOpen={modalType === 'archive-settings'} title="记忆归档设置" onClose={() => setModalType('none')} footer={<button onClick={onArchive} disabled={isSummarizing} className="w-full py-3 bg-indigo-500 text-white font-bold rounded-2xl shadow-lg shadow-indigo-200">开始归档</button>}>
                <div className="space-y-4">
                    <div className="bg-indigo-50 p-4 rounded-xl border border-indigo-100">
                        <label className="text-[10px] font-bold text-indigo-400 uppercase mb-2 block">选择提示词模板</label>
                        <div className="flex flex-col gap-2">
                            {archivePrompts.map(p => (
                                <div key={p.id} onClick={() => setSelectedPromptId(p.id)} className={`p-3 rounded-lg border cursor-pointer flex items-center justify-between ${selectedPromptId === p.id ? 'bg-white border-indigo-500 shadow-sm ring-1 ring-indigo-500' : 'bg-white/50 border-indigo-200 hover:bg-white'}`}>
                                    <span className={`text-xs font-bold ${selectedPromptId === p.id ? 'text-indigo-700' : 'text-slate-600'}`}>{p.name}</span>
                                    <div className="flex gap-2">
                                        <button onClick={(e) => { e.stopPropagation(); setSelectedPromptId(p.id); onEditPrompt(); }} className="text-[10px] text-slate-400 hover:text-indigo-500 px-2 py-1 rounded bg-slate-100 hover:bg-indigo-50">编辑/查看</button>
                                        {!p.id.startsWith('preset_') && (
                                            <button onClick={(e) => { e.stopPropagation(); onDeletePrompt(p.id); }} className="text-[10px] text-red-300 hover:text-red-500 px-2 py-1 rounded hover:bg-red-50">×</button>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                        <button onClick={onCreatePrompt} className="mt-3 w-full py-2 text-xs font-bold text-indigo-500 border border-dashed border-indigo-300 rounded-lg hover:bg-indigo-100">+ 新建自定义提示词</button>
                    </div>
                    <div className="text-[10px] text-slate-400 bg-slate-50 p-3 rounded-xl leading-relaxed">
                        • <b>理性精炼</b>: 适合生成条理清晰的事件日志，便于 AI 长期记忆检索。<br/>
                        • <b>日记风格</b>: 适合生成第一人称的角色日记，更有代入感和情感色彩。<br/>
                        • 支持变量: <code>{'${dateStr}'}</code>, <code>{'${char.name}'}</code>, <code>{'${userProfile.name}'}</code>, <code>{'${rawLog}'}</code>
                    </div>
                </div>
            </Modal>

            {/* Prompt Editor Modal */}
            <Modal isOpen={modalType === 'prompt-editor'} title="编辑提示词" onClose={() => setModalType('archive-settings')} footer={<button onClick={onSavePrompt} className="w-full py-3 bg-primary text-white font-bold rounded-2xl">保存预设</button>}>
                <div className="space-y-3">
                    <input 
                        value={editingPrompt?.name || ''} 
                        onChange={e => setEditingPrompt((prev: any) => prev ? {...prev, name: e.target.value} : null)}
                        placeholder="预设名称"
                        className="w-full px-4 py-2 bg-slate-100 rounded-xl text-sm font-bold text-slate-700 outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    <textarea 
                        value={editingPrompt?.content || ''} 
                        onChange={e => setEditingPrompt((prev: any) => prev ? {...prev, content: e.target.value} : null)}
                        className="w-full h-64 bg-slate-100 rounded-xl p-3 text-xs font-mono resize-none focus:outline-none focus:ring-2 focus:ring-primary/20 leading-relaxed"
                        placeholder="输入提示词内容..."
                    />
                </div>
            </Modal>

            {/* The page is mounted only while open. Changing relation discards all cursors. */}
            <Modal
                isOpen={modalType === 'history-manager'} title="历史记录断点" onClose={() => setModalType('none')}
                footer={<>
                    <button disabled={!historyScope} onClick={() => onSetHistoryStart()} className="flex-1 py-3 bg-slate-100 text-slate-600 font-bold rounded-2xl disabled:opacity-50">恢复全部</button>
                    <button onClick={() => setModalType('none')} className="flex-1 py-3 bg-primary text-white font-bold rounded-2xl">完成</button>
                </>}
            >
                {modalType === 'history-manager' && (historyScope ? (
                    <HistoryManager key={chatScopeKey(historyScope)} scope={historyScope}
                        character={activeCharacter} onSelect={onSetHistoryStart} />
                ) : <p className="text-sm text-slate-500">当前面具未关联此对话</p>)}
            </Modal>
            
            <Modal isOpen={modalType === 'message-options'} title="消息操作" onClose={() => setModalType('none')}>
                <div className="space-y-3">
                    <button onClick={onEnterSelectionMode} className="w-full py-3 bg-slate-50 text-slate-700 font-medium rounded-2xl active:bg-slate-100 transition-colors flex items-center justify-center gap-2">
                        多选 / 批量删除
                    </button>
                    <button onClick={onReplyMessage} className="w-full py-3 bg-slate-50 text-slate-700 font-medium rounded-2xl active:bg-slate-100 transition-colors flex items-center justify-center gap-2">
                        引用 / 回复
                    </button>
                    {selectedMessage?.type === 'text' && (
                        <button onClick={onEditMessageStart} className="w-full py-3 bg-slate-50 text-slate-700 font-medium rounded-2xl active:bg-slate-100 transition-colors flex items-center justify-center gap-2">
                            编辑内容
                        </button>
                    )}
                    {selectedMessage?.type === 'text' && (
                        <button onClick={onCopyMessage} className="w-full py-3 bg-slate-50 text-slate-700 font-medium rounded-2xl active:bg-slate-100 transition-colors flex items-center justify-center gap-2">
                            复制文字
                        </button>
                    )}
                    {voiceAvailable && selectedMessage?.role === 'assistant' && selectedMessage?.type === 'text' && onGenerateVoice && (
                        <button onClick={() => { onGenerateVoice(); setModalType('none'); }} className="w-full py-3 bg-emerald-50 text-emerald-600 font-medium rounded-2xl active:bg-emerald-100 transition-colors flex items-center justify-center gap-2">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M19.114 5.636a9 9 0 0 1 0 12.728M16.463 8.288a5.25 5.25 0 0 1 0 7.424M6.75 8.25l4.72-4.72a.75.75 0 0 1 1.28.53v15.88a.75.75 0 0 1-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.009 9.009 0 0 1 2.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75Z" /></svg>
                            转换语音
                        </button>
                    )}
                    <button onClick={onDeleteMessage} className="w-full py-3 bg-red-50 text-red-500 font-medium rounded-2xl active:bg-red-100 transition-colors flex items-center justify-center gap-2">
                        删除消息
                    </button>
                </div>
            </Modal>
            
             <Modal
                isOpen={modalType === 'delete-emoji'} title="删除表情包" onClose={() => setModalType('none')}
                footer={<><button onClick={() => setModalType('none')} className="flex-1 py-3 bg-slate-100 rounded-2xl">取消</button><button onClick={onDeleteEmoji} className="flex-1 py-3 bg-red-500 text-white font-bold rounded-2xl">删除</button></>}
            >
                <div className="flex flex-col items-center gap-4 py-2">
                    {selectedEmoji && <img src={selectedEmoji.url} className="w-24 h-24 object-contain rounded-xl border" />}
                    <p className="text-center text-sm text-slate-500">确定要删除这个表情包吗？</p>
                </div>
            </Modal>

            {/* Delete Category Modal */}
            <Modal
                isOpen={modalType === 'delete-category'} title="删除分类" onClose={() => setModalType('none')}
                footer={<><button onClick={() => setModalType('none')} className="flex-1 py-3 bg-slate-100 rounded-2xl">取消</button><button onClick={onDeleteCategory} className="flex-1 py-3 bg-red-500 text-white font-bold rounded-2xl">删除</button></>}
            >
                <div className="py-4 text-center">
                    <p className="text-sm text-slate-600">确定要删除分类 <br/><span className="font-bold">"{selectedCategory?.name}"</span> 吗？</p>
                    <p className="text-[10px] text-red-400 mt-2">注意：分类下的所有表情也将被删除！</p>
                </div>
            </Modal>

            {/* Category Options Modal (shown on long-press) */}
            <Modal isOpen={modalType === 'category-options'} title="分类操作" onClose={() => setModalType('none')}>
                <div className="space-y-3">
                    <button onClick={openVisibilityModal} className="w-full py-3 bg-slate-50 text-slate-700 font-medium rounded-2xl active:bg-slate-100 transition-colors flex items-center justify-center gap-2">
                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 0 1 0-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178Z" />
                            <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
                        </svg>
                        设置可见角色
                    </button>
                    {selectedCategory && !selectedCategory.isSystem && selectedCategory.id !== 'default' && (
                        <button onClick={() => setModalType('delete-category')} className="w-full py-3 bg-red-50 text-red-500 font-medium rounded-2xl active:bg-red-100 transition-colors flex items-center justify-center gap-2">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
                            </svg>
                            删除分类
                        </button>
                    )}
                </div>
            </Modal>

            {/* Category Visibility Modal */}
            <Modal
                isOpen={modalType === 'category-visibility'} title={`"${selectedCategory?.name}" 可见角色`} onClose={() => setModalType('none')}
                footer={<button onClick={handleSaveVisibility} className="w-full py-3 bg-primary text-white font-bold rounded-2xl">保存设置</button>}
            >
                <div className="space-y-3">
                    <p className="text-xs text-slate-400 leading-relaxed">
                        {selectedCategory?.visibilityMode === 'allowlist'
                            ? '选择哪些角色可以使用此表情分组。不勾选任何角色表示暂时关闭此分组。'
                            : '选择哪些角色可以使用此表情分组。不勾选任何角色表示所有角色均可使用。'}
                    </p>
                    <div className="space-y-2 max-h-[40vh] overflow-y-auto no-scrollbar">
                        {allCharacters.map(c => (
                            <div
                                key={c.id}
                                onClick={() => toggleVisibilityChar(c.id)}
                                className={`flex items-center gap-3 p-3 rounded-2xl border cursor-pointer transition-all ${visibilitySelection.has(c.id) ? 'bg-primary/5 border-primary/30' : 'bg-white border-slate-100 hover:bg-slate-50'}`}
                            >
                                <div className={`w-5 h-5 rounded-full border flex items-center justify-center transition-colors shrink-0 ${visibilitySelection.has(c.id) ? 'bg-primary border-primary' : 'bg-slate-100 border-slate-300'}`}>
                                    {visibilitySelection.has(c.id) && <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>}
                                </div>
                                <img src={c.avatar} className="w-9 h-9 rounded-xl object-cover" />
                                <div className="flex-1 min-w-0">
                                    <div className="font-bold text-sm text-slate-700">{c.name}</div>
                                    <div className="text-[10px] text-slate-400 truncate">{c.description}</div>
                                </div>
                            </div>
                        ))}
                    </div>
                    {visibilitySelection.size > 0 && (
                        <div className="text-[11px] text-center text-slate-500 bg-slate-50 rounded-lg py-2">
                            已选 <span className="font-bold text-primary">{visibilitySelection.size}</span> 个角色可使用此分组
                        </div>
                    )}
                </div>
            </Modal>

            <Modal
                isOpen={modalType === 'emoji-pack-manager'} title="内置表情包" onClose={() => setModalType('none')}
            >
                <div className="space-y-3">
                    {publicEmojiCategories.length === 0 ? (
                        <div className="py-8 text-center text-sm text-slate-400 bg-slate-50 rounded-2xl">
                            暂无内置表情包
                        </div>
                    ) : (
                        <div className="space-y-2 max-h-[42vh] overflow-y-auto no-scrollbar">
                            {publicEmojiCategories.map(category => {
                                const enabled = category.visibilityMode === 'all' || (category.allowedCharacterIds || []).includes(activeCharacter.id);
                                return (
                                    <button
                                        key={category.id}
                                        onClick={() => onTogglePublicEmojiCategory?.(category.id, !enabled)}
                                        className={`w-full p-4 rounded-2xl border transition-all text-left flex items-center gap-3 ${enabled ? 'bg-primary/5 border-primary/30' : 'bg-white border-slate-100 hover:bg-slate-50'}`}
                                    >
                                        <div className={`w-11 h-11 rounded-2xl flex items-center justify-center text-sm font-bold shrink-0 ${enabled ? 'bg-primary text-white' : 'bg-slate-100 text-slate-400'}`}>
                                            {enabled ? '开' : '关'}
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="font-bold text-sm text-slate-700">{category.name}</div>
                                            <div className="text-[10px] text-slate-400 truncate">
                                                {enabled ? `${activeCharacter.name} 已启用` : `${activeCharacter.name} 暂未使用`}
                                            </div>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            </Modal>

            <Modal
                isOpen={modalType === 'edit-message'} title="编辑内容" onClose={() => setModalType('none')}
                footer={<><button onClick={() => setModalType('none')} className="flex-1 py-3 bg-slate-100 rounded-2xl">取消</button><button onClick={onConfirmEditMessage} className="flex-1 py-3 bg-primary text-white font-bold rounded-2xl">保存</button></>}
            >
                <textarea 
                    value={editContent} 
                    onChange={e => setEditContent(e.target.value)} 
                    className="w-full h-32 bg-slate-100 rounded-2xl p-4 resize-none focus:ring-1 focus:ring-primary/20 transition-all text-sm leading-relaxed" 
                />
            </Modal>
        </>
    );
};

export default ChatModals;
