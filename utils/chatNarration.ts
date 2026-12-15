// Only for ordinary Chat display. Parentheses alone are not a stage direction.
const action = /^(?:轻轻地?|微微|慢慢地?|悄悄地?|又|忽然|忍不住)?(?:点(?:了点)?头|摇(?:了摇)?头|眨(?:了眨)?眼|低头|抬头|抬眼|歪头|抬手|伸手|牵手|转身|靠近|凑近|看向|望向|抱抱|抱住|搂住|摸摸|拍拍|叹了?一?口气|愣住|伸了个懒腰|看了一眼|(?:[微轻]?笑|沉默|停顿|叹气)(?=$|[了着，。…！]|一会|片刻|几秒))/u;
const gesture = /([看笑想眨揉拍摇点摸蹭亲抱捏])了\1|(?:把|将).+?(?:递给|挪到|推到|放在|拨开|夹好|搂进)|(?:拉|握|牵|抓|接|托|捧|掀|张|合)(?:住|起|开|上)/u;
const scene = /^(?:窗外|屋外|门外|远处|外面|天空|四周|屋里|房间里).*(?:下起|响起|传来|飘起|吹来|停了|静了下来)|^(?:微风|雨声|风声|灯光|夜色|阳光|月光)(?:渐渐|慢慢)?(?:吹|变|暗|亮|落|洒|透|淡|停|响)/u;

export type ChatLinePart = { text: string; aside: boolean };

// Keep malformed / nested pairs and quoted examples literal. Let the existing
// Markdown renderer handle emphasis within a cue and all ordinary text.
export function splitChatNarration(line: string): ChatLinePart[] | undefined {
    if (!/[（(]/u.test(line)) return;
    const parts: ChatLinePart[] = [];
    let start = 0;
    const tokens = /`[^`]*`|“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|(\*{1,2})?(?:（([^（）()]+)）|\(([^（）()]+)\))\1|[（）()]/gu;
    for (const match of line.matchAll(tokens)) {
        const raw = match[0];
        if (raw.length === 1) return;
        const emphasis = match[1] ?? '';
        const inner = match[2] ?? match[3];
        if (!inner) continue;
        const cue = inner.replace(/\*/g, '').trim();
        if (cue.length > 160 || /[\n`<>\[\]：:]/u.test(cue) || /^(?:注|说明|举例|例如|请|按住|点击)/u.test(cue)) continue;
        if (!action.test(cue) && !gesture.test(cue) && !scene.test(cue)) continue;
        const prefix = line.slice(start, match.index);
        if (/(?:例如|比如|按钮|按键|示例|举例|选项|原文)\s*$/u.test(prefix)) continue;
        // Never divide a Markdown span or leave punctuation on a line by itself.
        if (/\*/u.test(prefix.replace(/\*\*[^*]+\*\*|\*[^*]+\*/gu, ''))) continue;
        const end = match.index + raw.length;
        const rest = line.slice(end);
        const punctuation = /^\s*[，。！？、；：,.!?;:…]+\s*$/u.test(rest) ? rest.trim() : '';
        if (!punctuation && /^\s*[，。！？、；：,.!?;:…]/u.test(rest)) continue;
        if (prefix.trim()) parts.push({ text: prefix.trimEnd(), aside: false });
        parts.push({ text: emphasis + inner.trim() + emphasis + punctuation, aside: true });
        start = punctuation ? line.length : end;
    }
    if (!parts.length) return;
    const tail = line.slice(start).trimStart();
    if (tail) parts.push({ text: tail, aside: false });
    return parts;
}

// A soft break belongs to the same paragraph. Each returned part is a visual
// child of the original message, never a new message or delivery unit.
export function splitChatBubbles(text: string, narration: boolean): ChatLinePart[] {
    const blocks: ChatLinePart[] = [];
    const speech: string[] = [];
    const flush = () => {
        const body = speech.join('\n').trim();
        speech.length = 0;
        if (!body) return;
        const previous = blocks[blocks.length - 1];
        if (previous && /^[，。！？、；：,.!?;:…]+$/u.test(body)) {
            previous.text += body;
            return;
        }
        // Parse soft-wrapped speech together so a quoted passage stays intact.
        const segments = narration && !/^\s*(?:```|>|#{1,6}\s)/mu.test(body) && splitChatNarration(body);
        if (segments) blocks.push(...segments);
        else blocks.push({ text: body, aside: false });
    };
    let inCode = false;
    for (const line of text.split(/\r?\n/)) {
        if (/^\s*```[^`]*$/u.test(line)) inCode = !inCode;
        if (!inCode && !line.trim()) flush();
        else speech.push(line);
    }
    flush();
    return blocks;
}
