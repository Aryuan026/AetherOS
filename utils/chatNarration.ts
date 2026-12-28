import encodedRoles from './chatNarrationPos';

// Display hints only. Bits 0..1 denote a strong verb, a likely complement,
// or an ambiguous verb. Bits 2 and 3 mark compound verb starts and adjectives.
let roles: string | undefined;
function role(char: string): number {
    const i = char.charCodeAt(0) - 0x4e00;
    if (!(i >= 0 && i < 0x5200)) return 0;
    roles ??= atob(encodedRoles);
    return (roles.charCodeAt(i >> 1) >> ((i & 1) * 4)) & 15;
}

const action = /^(?:点(?:了点)?头|摇(?:了摇)?头|眨(?:了眨)?眼|低下?头|抬起?头|抬眼|歪头|抬手|伸手|摊手|牵手|转身|靠近|凑近|看向|望向|抱抱|抱住|搂住|摸摸|拍拍|愣住|伸了个懒腰|看了一眼)/u;
const gesture = /(\p{Script=Han})了\1|(?:拉|握|牵|抓|接|托|捧|掀|张|合|屏|咬|拿)(?:住|起|开|上)|[把将][你我他她]们?.得|[把将].+?(?:递给|挪到|推到|放在|拨开|夹好|搂进|抱紧)/u;
const scene = /^(?:窗外|屋外|门外|远处|外面|天空|四周|屋里|房间里).*(?:下起|响起|传来|飘起|吹来|停了|静了下来)|^(?:微风|雨声|风声|灯光|夜色|阳光|月光)(?:渐渐|慢慢)?(?:吹|变|暗|亮|落|洒|透|淡|停|响)|^(?:[微晚夜凉清轻]?风吹[动起过]|[雨雪风](?:渐渐)?[大小]了)/u;
const pause = /^(?:沉默|静默|停顿|停住|顿|停)(?:了?(?:一会儿?|片刻|半晌|良久|许久|\s*(?:\d+(?:\.\d+)?|[数半一两二三四五六七八九十几]+)\s*秒钟?))?$/u;
const expression = /^(?:(?:[微轻浅苦失偷大]?笑)(?:着|了|出声|了?起来)?|[噘撅抿嘟咧撇]嘴巴?|[皱蹙挑扬]眉头?|[闭眯挤瞪]眼睛?|深?[叹呼吸吐松舒]了?(?:一?大?口)?气|叹息)$/u;

// A bare predicate is weaker evidence inside a sentence than after a pause.
// Require an object or a result. Never turn a lone verb into an aside.
function hasPredicate(phrase: string, boundary: boolean): boolean {
    if (!/^\p{Script=Han}{2,}$/u.test(phrase)) return false;
    const head = role(phrase[0]) & 3;
    const end = role(phrase[phrase.length - 1]) & 3;
    // A locative compound can have a verbal first character.
    if (/^[前后上下左右内外出入][口侧面端界]$/u.test(phrase)) return false;
    if (head === 1 && end === 2 && phrase.length <= 3) {
        return boundary || (phrase.length === 3 && (role(phrase[1]) & 3) !== 2);
    }
    if (!boundary) return false;
    if (/^(\p{Script=Han})一\1$/u.test(phrase)) return true;
    if ((role(phrase[0]) & 5) && (
        /^.[好开过到着].+$/u.test(phrase) && end === 2
        || /^.(?:[紧稳平]|[起回上下进出][去来])$/u.test(phrase)
        || /^[开关敲推拉掩][门窗]$/u.test(phrase)
        || /^.[腰脸臂腿脚唇膝肩]$/u.test(phrase)
    )) return true;
    if (/^[双两][眼手臂腿肩脚膝掌].{2}$/u.test(phrase) && (role(phrase[2]) & 4) && end === 2) return true;
    if (/^[给为帮替]/u.test(phrase)) {
        const result = phrase.lastIndexOf('好');
        if (result >= 3 && result < phrase.length - 1
            && ((role(phrase[result - 1]) | role(phrase[result - 2])) & 5)) return true;
    }
    return false;
}

function readsAsAction(text: string, before: string, following: string): boolean {
    if (!text || text.length > 160 || /[\n`<>\[\]：:]/u.test(text)
        || /^(?:注|备注|这是|说明|举例|例如|请|点击|版本|仅供)/u.test(text)
        || /(?:按住|长按|点按|点击|按下|松开)[^，,。；;]*(?:键|按钮|开关|图标)/u.test(text)) return false;
    const rest = following.replace(/\*/g, '').trimStart();
    // Keep a term and its gloss together even across emphasis. Allow an
    // independently spoken answer such as 是你呀 or 其实是… after a gesture.
    if (/^(?:的(?!确)|[:：]|[这那](?:一|几)[栏项列页行]|表示|释义|指的是|意思是|意为|图标|按钮|说明|详?见[上下第附图]|此处[为是]|[这那]个(?:词|字|.{1,5}叫))/u.test(rest)
        || /^(?:在.{1,15}(?:出现|写作)|[是为].{0,10}(?:词性|词组|短语|读法|意思|结构|名字|动作|表情|手势))/u.test(rest)
        || /^[是为](?![了你我他她的]|不是|什么|有点|因为|[这那]样)\p{Script=Han}{2}/u.test(rest)
            && (!text.includes('了') || /^.[这那一].{0,10}的./u.test(rest))) return false;
    const boundary = !before || /[\n，,、。！？!?；;…—]$|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?$/u.test(before);
    if (/^.声$/u.test(text) && role(text[0]) & 8) {
        return boundary && /^(?:[“「『"‘别请让]|[^，,。；;！？!?\n]{0,30}[我你您咱呀啊吗吧呢啦哦！？!?])/u.test(rest);
    }
    return text.split(/[，,、；;]/u).some(part => {
        const cue = part.trim().replace(/[。！？!…]+$/u, '')
            .replace(/^(?:随后|接着|赶忙|赶紧|然后|先|再|又|忽然|忍不住)/u, '')
            .replace(/^(?:轻轻|微微|慢慢|悄悄|小心翼翼)地?/u, '');
        if (!cue || /[族党率]$/u.test(cue) || /^.{1,6}的.{1,4}$/u.test(cue) && !/[你我他她把将着了过起住]/u.test(cue)) return false;
        if (action.test(cue) || expression.test(cue) || gesture.test(cue) || scene.test(cue) || pause.test(cue)) return true;
        if (/^(?:一把|反手|顺势|猛地)?[按抓握拉捉捞揽扶扣捧接摁]住/u.test(cue)
            || /^(?:从|把|将).+[起进出回过上下][来去]$/u.test(cue)
            || /^(?:[摸捏蹭揉亲拍抱挠戳])了?[一两几](?:下|口|把)/u.test(cue)
            || /^([摸捏蹭揉亲拍抱挠戳])一?\1|^([摸捏蹭揉亲拍抱挠戳].{1,6})\2$/u.test(cue)
            || /^.[开着起向上下]了?(?:双|[一两][只条])?(?:手(?!机|册)|[臂眼腿肩脚]|胳膊)/u.test(cue)
            || /(?:一起|齐声|同时)[咩喵汪嗷呜啾嘎吱]+[呀啊啦~～]*$/u.test(cue)) return true;
        if (boundary && (/[手掌].住/u.test(cue) || /^.{1,6}地.[到进向上下起开]/u.test(cue)
            || /^.{1,6}.[回进到在].{1,6}[里外中上下旁边]$/u.test(cue) && /[，,]/u.test(text))) return true;
        return hasPredicate(cue, boundary);
    });
}

export type ChatLinePart = { text: string; aside: boolean };

// Hide only delimiters when scanning quoted examples, code and links. Keep
// original UTF-16 offsets to render the untouched source (including Markdown).
function maskExamples(text: string) {
    const literals = /`[^`]*`|“[^“”]*”|‘[^‘’]*’|「[^「」]*」|『[^『』]*』|"[^"]*"|'[^']*'|《[^《》]*》|\[[^\[\]\n]*\]\([^()\n]*\)/gu;
    return text.replace(literals, span => span.replace(/[（）()*]/g, '·'));
}

// Only detach an emphasized action if it spans the whole emphasis.
const tokens = /\*\*[^*\n]+\*\*|\*[^*\n]+\*|（[^（）()]+）|\([^（）()]+\)|[（）()*]/gu;
const pair = /^(\*{1,2})?(?:（([^（）()]+)）|\(([^（）()]+)\))\1$/u;

function parseLine(line: string, masked: string): ChatLinePart[] | undefined {
    if (!/[（(]/u.test(line)) return;
    const parts: ChatLinePart[] = [];
    let start = 0;
    for (const match of masked.matchAll(tokens)) {
        const raw = line.slice(match.index, match.index + match[0].length);
        if (raw.length === 1) return;
        const candidate = raw.match(pair);
        if (!candidate) continue;
        const cue = (candidate[2] ?? candidate[3]).trim();
        const before = line.slice(Math.max(start, match.index - 40), match.index).replace(/\*/g, '').replace(/[^\S\n]+$/u, '');
        if (/(?:例如|比如|按钮|按键|示例|举例|选项|原文|引用|释义|词条)\s*[:：]?$/u.test(before)
            || candidate[3] && /[\w$]/u.test(line[match.index - 1] || '')) continue;
        const end = match.index + raw.length;
        const rest = line.slice(end);
        if (!readsAsAction(cue.replace(/\*/g, ''), before, rest.slice(0, 80))) continue;
        const punctuation = /^\s*[，。！？、；：,.!?;:…]+\s*$/u.test(rest) ? rest.trim() : '';
        if (!punctuation && /^\s*[，。！？、；：,.!?;:…]/u.test(rest)) continue;
        const prefix = line.slice(start, match.index).trimEnd();
        if (prefix) parts.push({ text: prefix, aside: false });
        const emphasis = candidate[1] ?? '';
        parts.push({ text: emphasis + cue + emphasis + punctuation, aside: true });
        start = punctuation ? line.length : end;
    }
    if (!parts.length) return;
    const tail = line.slice(start).trimStart();
    if (tail) parts.push({ text: tail, aside: false });
    return parts;
}

export function splitChatNarration(line: string): ChatLinePart[] | undefined {
    if (/[（(]/u.test(line)) return parseLine(line, maskExamples(line));
}

// Inline rendering keeps the original line wrappers. Mask the whole passage
// before splitting so that quoted lines cannot escape when bubbles are off.
export function chatNarrationLines(text: string) {
    const masked = maskExamples(text).split('\n');
    return text.split('\n').map((line, i) => parseLine(line, masked[i]));
}

// A soft break belongs to the same paragraph. Each returned part is a visual
// child of the original message, never a new message or delivery unit.
export function splitChatBubbles(text: string, narration: boolean): ChatLinePart[] {
    const blocks: ChatLinePart[] = [];
    const lines = text.split(/\r?\n/);
    // A quotation can straddle a paragraph break, even though the bubbles don't.
    const masked = narration && /[（(]/u.test(text) ? maskExamples(text).split(/\r?\n/) : undefined;
    let first = 0;
    const flush = (end: number) => {
        const body = lines.slice(first, end).join('\n').trim();
        if (!body) return;
        const previous = blocks[blocks.length - 1];
        if (previous && /^[，。！？、；：,.!?;:…]+$/u.test(body)) {
            previous.text += body;
            return;
        }
        // Parse soft-wrapped speech together so a quoted passage stays intact.
        const segments = masked && !/^\s*(?:```|>|#{1,6}\s)/mu.test(body) && parseLine(body, masked.slice(first, end).join('\n').trim());
        if (segments) blocks.push(...segments);
        else blocks.push({ text: body, aside: false });
    };
    let inCode = false;
    for (const [i, line] of lines.entries()) {
        if (/^\s*```[^`]*$/u.test(line)) inCode = !inCode;
        if (!inCode && !line.trim()) {
            flush(i);
            first = i + 1;
        }
    }
    flush(lines.length);
    return blocks;
}
