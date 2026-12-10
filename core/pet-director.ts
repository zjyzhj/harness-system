/**
 * 一句话改宠物：支持多意图。
 * 规则可拆分的短句走快路径；复合/含糊句交给模型理解；失败再规则/chat 兜底。
 * 用户主动发起，不受 prefs.pet 自主开关限制。
 */
import { RECOMMENDED_PETDEX } from "./petdex";
import { expandPhraseToBeats, parseBeats, PET_MOVE_TARGETS, type PetBeat, type PetMoveTarget } from "./pet-script";

export type PetUiCommandName =
  | "screen"
  | "region"
  | "clip"
  | "focus"
  | "framing-portrait"
  | "framing-full"
  | "scale-up"
  | "scale-down"
  | "alpha-soft"
  | "alpha-full"
  | "speak"
  | "stop-speak"
  | "snooze"
  | "clear";

export type PetIntent =
  | { type: "setSkin"; skinId: string; label: string }
  | { type: "installPetdex"; slug: string; name: string }
  | { type: "generatePersona"; desc: string; style?: "default" | "pixel" | "cute" }
  | { type: "updatePersona"; persona: string }
  | { type: "setPace"; companionChat?: boolean; idleWork?: boolean; autoAppearance?: boolean; note: string }
  | { type: "remind"; delayMs: number; text: string }
  | { type: "revertSkin" }
  | { type: "evolveAccept" }
  | { type: "evolveReject" }
  | { type: "act"; action: "idle" | "walk" | "jump" | "sleep" | "celebrate" | "work" | "think"; holdSec?: number; note: string }
  | { type: "move"; to: PetMoveTarget; distancePx?: number; note: string }
  | { type: "roam"; mode: "on" | "off" | "follow-cursor"; durationSec?: number; note: string }
  | { type: "uiCmd"; cmd: PetUiCommandName; arg?: number; note: string }
  | { type: "fx"; phrase: string }
  /** 娱乐节拍脚本（多拍动作/移动/特效/台词）；不占用 bot 工作回合 */
  | { type: "script"; beats: PetBeat[]; note: string }
  | { type: "visit"; peerName: string }
  | { type: "chat"; text: string };

export interface PetDirectorContext {
  text: string;
  /** 已安装皮肤 id → name */
  skins: { id: string; name: string }[];
  /** 当前 skinId */
  skinId?: string;
  prevSkinId?: string;
  /** 可拜访的伙伴名（已上台或 petEnabled） */
  peers?: { id: string; name: string }[];
  /** 当前是否有待确认进化提议（避免无提议时把复合句「好的，…」误判成接受进化） */
  hasPendingEvolve?: boolean;
}

export const PET_ACTIONS = ["idle", "walk", "jump", "sleep", "celebrate", "work", "think"] as const;
export type PetActName = (typeof PET_ACTIONS)[number];

const GEN_EXPLICIT_RE = /^(?:生成|画|做|设计)(?:一[个只条颗套]|个)?(?:桌宠|宠物)?(?:形象|外观|皮肤|头像)[:：\s]*(.+)$/i;
const GEN_IMPLICIT_RE = /^(?:生成|画|做)(?:一[个只条颗团]|个)\s*(.+)$/i;
const PET_CHARACTER_NOUN_RE =
  /猫|狗|狐|兔|熊|狼|龙|鸟|鱼|鲸|海豚|熊猫|虎|狮|鸭|鹅|蛙|鼠|企鹅|猫头鹰|螃蟹|水母|章鱼|柴犬|橘猫|奶龙|少女|少年|女孩|男孩|萝莉|精灵|机器人|机甲|魔法|球|圆|心|爱心|星|五角星|方块|三角|云朵|花|橘子|豆|团子|史莱姆|色块|像素|Q版|卡通|萌宠/i;
const WORK_ARTIFACT_RE =
  /脚本|代码|程序|函数|接口|API|组件|页面|表格|Excel|CSV|文档|报告|周报|日报|计划|方案|总结|文章|博客|邮件|测试|单测|架构图|流程图|时序图|脑图|思维导图|图表|大纲|PPT|幻灯片|应用|网站|项目|目录|文件|命令|SQL|正则|简历|合同/i;

const PERSONA_RE = /^(?:人设|性格|设定)(?:改成|换成|设为|为)?[:：\s]*(.+)$/;
const REMIND_RE = /^(?:提醒我|叫我|闹钟)(.+)$/;
const QUIET_RE = /安静|少说|话少|少讲话|少说话|别吵|闭嘴|不要主动|别搭话|安静一点/;
const LIVELY_RE = /活泼|多说|话多|主动一点|多搭话|热闹/;
const WORK_ON_RE = /(?:可以|允许|开启|打开).*(?:自己|空闲).*(?:做事|干活)|空闲做事/;
const WORK_OFF_RE = /(?:不要|别|关闭|关掉).*(?:自己|空闲).*(?:做事|干活)|别自己做事/;
const APPEAR_ON_RE = /(?:可以|允许|开启).*(?:自动换|自己换).*(?:形象|装|皮)/;
const APPEAR_OFF_RE = /(?:不要|别|关闭).*(?:自动换|自己换).*(?:形象|装|皮)/;
const REVERT_RE = /换回[去来]?|撤销换装|恢复上[一个]?形象|换回去/;
const EVOLVE_OK_RE = /^(好|好的|可以|同意|接受|行|嗯|要|进化吧|就这样)([的啊呀哦吧！!。.]*)$/;
const EVOLVE_NO_RE = /^(不要|算了|拒绝|下次再说|先别)([的啊呀哦吧！!。.]*)$/;
const SWAP_RE = /^(?:换成|换上|换个|换为|切换成|用上|穿上)[:：\s]*(.+?)(?:吧|呀|啊|哦)?$/;
const ACT_RE = /^(?:来?|帮我?|给我?)?(跳一下|跳一跳|蹦一下|蹦蹦|跳个舞|庆祝一下|开心一下|挥挥手|挥手|睡一会儿|睡一下|睡觉|打个盹|走走|散个步|散步|思考一下|想想|工作一下|干会儿活)(?:吧|呀|啊|哦)?[!！.。]*$/;
const FX_STRONG_RE = /^(?:放出|施展)\s*(.+?)(?:吧|呀|啊|哦)?[!！.。]*$/;
const FX_SOFT_RE = /^(?:来个|来一发|放个|整一个|表演一下|给我来个|帮我放)\s*(.+?)(?:吧|呀|啊|哦)?[!！.。]*$/;
const FX_NOUN_RE = /特效|大招|必杀|气功|光束|激光|冲击波|光环|气场|护盾|烟花|火球|爆炸|波纹|比心|爱心|星星|亮晶晶|闪光|龙息|雷电|魔法|震动|星屑/;
const FX_BARE_RE = /^(龟派气功|气功波|冲击波|气场|比心|亮晶晶|星星闪)(?:！|!)?$/;
const VISIT_RE = /^(?:去找|拜访|串门找|去看|去找找)\s*(.+?)(?:玩|串门|一下|会儿)?(?:吧|呀|啊|哦)?[!！.。]*$/;
// 禁止按裸单字「再」切分，防止误切「下次再说」「不要再吵」「10分钟后再喝水」
const CLAUSE_SPLIT = /\s*(?:[,，、；;]|然后|并且|同时|顺便|还要|另外)\s*/;
const MAX_REMIND_DELAY_MS = 30 * 24 * 3600_000;

function parseMove(text: string): Extract<PetIntent, { type: "move" }> | null {
  const t = text.trim();
  if (!t || t.length > 26 || /[?？]/.test(t) || WORK_ARTIFACT_RE.test(t)) return null;
  if (/^(?:自己|去|来|帮我)?(?:走走|走两步|走一走|散个步|散步|溜达一下|溜达溜达|逛逛)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "move", to: "stroll", note: "好嘞，出去溜达一圈～" };
  }
  if (/^(?:过来|到我这[儿里]?|来我这[儿里]?|来我鼠标这[儿里]?|到鼠标这[儿里]?|跑过来|走过来)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "move", to: "cursor", note: "来啦，跑过来了！" };
  }
  if (/^(?:回原位|回老地方|回家|回刚才的位置|归位)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "move", to: "home", note: "好，回原位待着～" };
  }
  if (/(?:去|移到|走到|跑到|放到|待在).*(?:左上角|左上方)/.test(t)) return { type: "move", to: "top-left", note: "去左上角待着啦～" };
  if (/(?:去|移到|走到|跑到|放到|待在).*(?:右上角|右上方)/.test(t)) return { type: "move", to: "top-right", note: "去右上角待着啦～" };
  if (/(?:去|移到|走到|跑到|放到|待在).*(?:左下角|左下方)/.test(t)) return { type: "move", to: "bottom-left", note: "去左下角啦～" };
  if (/(?:去|移到|走到|跑到|放到|待在).*(?:右下角|右下方)/.test(t)) return { type: "move", to: "bottom-right", note: "去右下角啦～" };
  if (/(?:去|移到|走到|跑到|放到).*(?:正中间|屏幕中间|中间)/.test(t)) return { type: "move", to: "center", note: "来到屏幕中间啦！" };
  if (/(?:靠左边|贴左边|躲到左边|去最左边|左边缘)/.test(t)) return { type: "move", to: "edge-left", note: "靠左边探头看着你～" };
  if (/(?:靠右边|贴右边|躲到右边|去最右边|右边缘|靠边躲|贴边|靠边待着|靠边)/.test(t)) return { type: "move", to: "edge-right", note: "靠边探头啦，不挡屏幕～" };
  if (/^(?:往|向)?左(?:边)?(?:走|移|挪|跑)(?:一点|一丢丢|点|一下|两步|几步)?(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "move", to: "left", distancePx: 220, note: "往左挪一点～" };
  }
  if (/^(?:往|向)?右(?:边)?(?:走|移|挪|跑)(?:一点|一丢丢|点|一下|两步|几步)?(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "move", to: "right", distancePx: 220, note: "往右挪一点～" };
  }
  if (/^(?:往|向)?上(?:边|面)?(?:走|移|挪|跑|飘)(?:一点|点|一下)?(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "move", to: "up", distancePx: 180, note: "往上挪一点～" };
  }
  if (/^(?:往|向)?下(?:边|面)?(?:走|移|挪|跑|落)(?:一点|点|一下)?(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "move", to: "down", distancePx: 180, note: "往下挪一点～" };
  }
  return null;
}

function parseRoam(text: string): Extract<PetIntent, { type: "roam" }> | null {
  const t = text.trim();
  if (!t || t.length > 26 || /[?？]/.test(t) || WORK_ARTIFACT_RE.test(t)) return null;
  if (/^(?:开启|打开|开始)?(?:自由漫游|自主漫游|自动巡逻|巡逻模式|自己溜达|自己到处走|到处走走|自己玩|自由活动)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "roam", mode: "on", note: "开启自由漫游啦！我会在桌面四处溜达～" };
  }
  if (/^(?:关闭|关掉|停止|别|不要)(?:自由漫游|漫游|巡逻|乱跑|乱走|动|跑|走来走去)(?:了)?(?:吧|呀|啊|哦)?[!！.。]*$|^(?:站住|停下|原地待着|别动了|定住)(?:了)?(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "roam", mode: "off", note: "好，我乖乖站原地不动了～" };
  }
  if (/^(?:追|跟着|跟随)(?:我|我的)?鼠标(?:玩|跑|走)?(?:吧|呀|啊|哦)?[!！.。]*$|^(?:跟我玩|来追我)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "roam", mode: "follow-cursor", durationSec: 12, note: "哈哈，开始追你鼠标啦（12 秒后停下）！" };
  }
  return null;
}

function parseUiCmd(text: string): Extract<PetIntent, { type: "uiCmd" }> | null {
  const t = text.trim();
  if (!t || t.length > 24 || /[?？]/.test(t) || WORK_ARTIFACT_RE.test(t)) return null;
  if (/^(?:帮我|给我)?(?:框选截屏|框选截图|局部截屏|局部截图|选区截屏|选区截图|截个图)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "uiCmd", cmd: "region", note: "请拖动框选要给我看的区域 ✂️" };
  }
  if (/^(?:帮我|给我)?(?:看看我屏幕|看我屏幕|看下屏幕|看一下屏幕|截屏看看|全屏截图|截全屏)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "uiCmd", cmd: "screen", note: "好，我这就看一眼你的屏幕 📸" };
  }
  if (/^(?:帮我|给我)?(?:读剪贴板|读一下剪贴板|看看剪贴板|看下剪贴板|读取剪贴板)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "uiCmd", cmd: "clip", note: "已帮你读取剪贴板 📋" };
  }
  if (/^(?:切换?|换成|显示|看)?(?:全身|全身站姿|全身模式)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "uiCmd", cmd: "framing-full", note: "已切为全身站姿构图～" };
  }
  if (/^(?:切换?|换成|显示|看)?(?:半身|半身特写|大头|特写模式)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "uiCmd", cmd: "framing-portrait", note: "已切为半身特写构图 ✨" };
  }
  if (/^(?:变大一点|放大一点|变大|放大桌宠|大一点)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "uiCmd", cmd: "scale-up", note: "好，变大一点啦！" };
  }
  if (/^(?:变小一点|缩小一点|变小|缩小桌宠|小一点)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "uiCmd", cmd: "scale-down", note: "好，变小一点不挡画面～" };
  }
  if (/^(?:透明一点|半透明|调透明)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "uiCmd", cmd: "alpha-soft", note: "已调为半透明模式～" };
  }
  if (/^(?:恢复不透明|不透明|取消透明)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "uiCmd", cmd: "alpha-full", note: "已恢复 100% 不透明！" };
  }
  if (/^(?:朗读|读一下|念一下|念给我听|语音朗读|读出来)(?:刚才的话|上一条)?(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "uiCmd", cmd: "speak", note: "正在为你语音朗读 🔊" };
  }
  if (/^(?:停止朗读|别读了|停下朗读|别念了)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "uiCmd", cmd: "stop-speak", note: "已停止朗读。" };
  }
  if (/^(?:清空气泡|清空桌宠对话|清空对话流)(?:吧|呀|啊|哦)?[!！.。]*$/.test(t)) {
    return { type: "uiCmd", cmd: "clear", note: "已清空气泡记录。" };
  }
  const focusM = t.match(/^(?:开启|开始|帮我)?(?:番茄专注|专注|番茄钟)(?:\s*(\d+)\s*(?:分钟|分|m)|半\s*小时)?(?:吧|呀|啊|哦)?[!！.。]*$/i);
  if (focusM) {
    const mins = /半\s*小时/.test(t) ? 30 : Math.max(1, Math.min(120, Number(focusM[1]) || 25));
    return { type: "uiCmd", cmd: "focus", arg: mins, note: `开始 ${mins} 分钟番茄专注 🍅` };
  }
  const snoozeM = t.match(/^(?:演示隐身|隐身|暂避|躲起来)(?:\s*(\d+)\s*(?:分钟|分|m))?(?:吧|呀|啊|哦)?[!！.。]*$/i);
  if (snoozeM) {
    const mins = Math.max(1, Math.min(120, Number(snoozeM[1]) || 10));
    return { type: "uiCmd", cmd: "snooze", arg: mins, note: `好，我先隐身 ${mins} 分钟，到点自动回来～` };
  }
  return null;
}

function parseAct(text: string): Extract<PetIntent, { type: "act" }> | null {
  const m = text.trim().match(ACT_RE);
  if (!m) return null;
  const phrase = m[1];
  if (/跳个舞|庆祝|开心|挥/.test(phrase)) return { type: "act", action: "celebrate", holdSec: 3, note: "好嘞！" };
  if (/跳|蹦/.test(phrase)) return { type: "act", action: "jump", holdSec: 2, note: "好，跳一下～" };
  if (/睡|盹/.test(phrase)) return { type: "act", action: "sleep", holdSec: 8, note: "那我眯一会儿…" };
  if (/走|散步/.test(phrase)) return { type: "act", action: "walk", holdSec: 4, note: "溜达一会儿～" };
  if (/思考|想/.test(phrase)) return { type: "act", action: "think", holdSec: 4, note: "让我想想…" };
  if (/工作|干活/.test(phrase)) return { type: "act", action: "work", holdSec: 5, note: "开工！" };
  return null;
}

function parseDelay(s: string): { delayMs: number; rest: string } | null {
  const m = s.match(/(?:过)?(\d+)\s*(秒|分钟|分|小时|钟头)(?:后)?(.+)?/);
  if (!m) {
    const half = s.match(/半\s*小时(?:后)?(.+)?/);
    if (half) return { delayMs: 30 * 60_000, rest: (half[1] || "").replace(/^[,，、\s]+/, "").trim() || "提醒" };
    return null;
  }
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[2];
  const mult = unit.startsWith("秒") ? 1000 : unit.startsWith("小时") || unit.startsWith("钟头") ? 3600_000 : 60_000;
  const delayMs = Math.min(MAX_REMIND_DELAY_MS, Math.max(5_000, Math.round(n * mult)));
  return { delayMs, rest: (m[3] || "").replace(/^[,，、\s]+/, "").trim() || "提醒" };
}

function matchSkin(query: string, skins: { id: string; name: string }[], exactOnly = false): { id: string; name: string } | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const exact = skins.find((s) => s.name.toLowerCase() === q || s.id.toLowerCase() === q);
  if (exact || exactOnly) return exact || null;
  if (q.length < 2) return null;
  const hit = skins.find((s) => s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q));
  return hit || null;
}

function matchPetdex(query: string, exactOnly = false): { slug: string; name: string } | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const exact = RECOMMENDED_PETDEX.find((r) => r.name.toLowerCase() === q || r.slug.toLowerCase() === q);
  if (exact) return { slug: exact.slug, name: exact.name };
  if (exactOnly || q.length < 2) return null;
  const hit = RECOMMENDED_PETDEX.find((r) => r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q) || r.group.toLowerCase() === q);
  return hit ? { slug: hit.slug, name: hit.name } : null;
}

/** 规则解析；无法识别返回 chat 兜底 */
export function parsePetIntent(ctx: PetDirectorContext): PetIntent {
  const text = ctx.text.trim();
  if (!text) return { type: "chat", text };

  if (REVERT_RE.test(text) && ctx.prevSkinId) return { type: "revertSkin" };
  if (EVOLVE_OK_RE.test(text)) return { type: "evolveAccept" };
  if (EVOLVE_NO_RE.test(text)) return { type: "evolveReject" };

  const roam = parseRoam(text);
  if (roam) return roam;

  const move = parseMove(text);
  if (move) return move;

  const uiCmd = parseUiCmd(text);
  if (uiCmd) return uiCmd;

  const act = parseAct(text);
  if (act) return act;

  const fxStrong = text.match(FX_STRONG_RE) || text.match(FX_BARE_RE);
  const fxSoft = !fxStrong ? text.match(FX_SOFT_RE) : null;
  const fxMatch = fxStrong || (fxSoft && FX_NOUN_RE.test(fxSoft[1] || "") ? fxSoft : null);
  if (fxMatch) {
    const phrase = (fxMatch[1] || fxMatch[0] || "").trim();
    if (phrase && phrase.length <= 40 && !WORK_ARTIFACT_RE.test(phrase)) {
      // 大招类短语优先展开为娱乐节拍脚本
      const beats = expandPhraseToBeats(phrase);
      if (beats && beats.length > 1) return { type: "script", beats, note: `好，来一段「${phrase.slice(0, 16)}」～` };
      return { type: "fx", phrase };
    }
  }

  const visit = text.match(VISIT_RE);
  if (visit?.[1] && ctx.peers?.length) {
    const q = visit[1].trim().replace(/[的地得]$/, "");
    const peer = ctx.peers.find((p) => p.name === q || p.name.includes(q) || q.includes(p.name));
    if (peer) return { type: "visit", peerName: peer.name };
  }

  const pace: PetIntent | null = (() => {
    if (QUIET_RE.test(text)) return { type: "setPace", companionChat: false, note: "好，我会安静一点，有事再叫我。" };
    if (LIVELY_RE.test(text)) return { type: "setPace", companionChat: true, note: "好，空闲时我会多跟你说说话。" };
    if (WORK_OFF_RE.test(text)) return { type: "setPace", idleWork: false, note: "好，我不会自己找事做了。" };
    if (WORK_ON_RE.test(text)) return { type: "setPace", idleWork: true, note: "好，空闲时我会自己找一件小事做，做完告诉你。" };
    if (APPEAR_OFF_RE.test(text)) return { type: "setPace", autoAppearance: false, note: "好，不会再自动换装了。" };
    if (APPEAR_ON_RE.test(text)) return { type: "setPace", autoAppearance: true, note: "好，偶尔我可以自己换个形象，不喜欢就说换回去。" };
    return null;
  })();
  if (pace) return pace;

  const remindHead = text.match(REMIND_RE);
  if (remindHead) {
    const d = parseDelay(remindHead[1].trim()) || parseDelay(text);
    if (d) return { type: "remind", delayMs: d.delayMs, text: d.rest || remindHead[1].trim() };
  }
  const delayAnywhere = parseDelay(text);
  if (delayAnywhere && /提醒|叫我|闹钟/.test(text)) {
    return { type: "remind", delayMs: delayAnywhere.delayMs, text: delayAnywhere.rest };
  }

  const genExplicit = text.match(GEN_EXPLICIT_RE);
  const genImplicit = !genExplicit ? text.match(GEN_IMPLICIT_RE) : null;
  const genDesc =
    genExplicit?.[1]?.trim()
    || (genImplicit?.[1]?.trim() && PET_CHARACTER_NOUN_RE.test(genImplicit[1]) && !WORK_ARTIFACT_RE.test(genImplicit[1])
      ? genImplicit[1].trim()
      : "");
  if (genDesc) {
    const style = /像素/.test(text) ? "pixel" as const : /可爱|圆润/.test(text) ? "cute" as const : "default" as const;
    return { type: "generatePersona", desc: genDesc, style };
  }

  const persona = text.match(PERSONA_RE);
  if (persona?.[1]?.trim()) return { type: "updatePersona", persona: persona[1].trim() };

  const swap = text.match(SWAP_RE);
  if (swap?.[1]) {
    const q = swap[1].trim();
    const skin = matchSkin(q, ctx.skins);
    if (skin) return { type: "setSkin", skinId: skin.id, label: skin.name };
    const pd = matchPetdex(q);
    if (pd) return { type: "installPetdex", slug: pd.slug, name: pd.name };
  }

  // 「Doro 卫衣」这类无动词短句：仅精确匹配完整皮肤名/slug 时才切皮，严防「春/少女/短视频/d」误触
  if (text.length >= 2 && text.length <= 24 && !/[?？]/.test(text)) {
    const skin = matchSkin(text, ctx.skins, true);
    if (skin && skin.id !== ctx.skinId) return { type: "setSkin", skinId: skin.id, label: skin.name };
    const pd = matchPetdex(text, true);
    if (pd && `pd-${pd.slug}` !== ctx.skinId) return { type: "installPetdex", slug: pd.slug, name: pd.name };
  }

  return { type: "chat", text };
}

/** 按标点/连词拆成子句 */
export function splitDesignClauses(text: string): string[] {
  const parts = text.trim().split(CLAUSE_SPLIT).map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts : [text.trim()].filter(Boolean);
}

/**
 * 规则多意图：子句都能解析且非 chat 才算成功。
 * 「换成咕嘎，话少一点」→ [setSkin/install, setPace]
 */
export function parsePetIntentsRule(ctx: PetDirectorContext): PetIntent[] | null {
  const clauses = splitDesignClauses(ctx.text);
  if (clauses.length <= 1) {
    const one = parsePetIntent(ctx);
    return one.type === "chat" ? null : [one];
  }
  const out: PetIntent[] = [];
  for (const c of clauses) {
    // 复合句首如「好的，换成咕嘎」：若当前并无待确认进化提议，忽略礼貌应答前缀，不生成伪 evolveAccept
    if (!ctx.hasPendingEvolve && EVOLVE_OK_RE.test(c)) continue;
    const i = parsePetIntent({ ...ctx, text: c });
    if (i.type === "chat") return null;
    out.push(i);
  }
  return out.length ? out : null;
}

const PET_COMMAND_CUE_RE =
  /换成|换上|换个|换皮|换装|形象|皮肤|桌宠|宠物|安静|话少|话多|少说|多说|活泼|提醒我|叫我|闹钟|放出|施展|特效|大招|必杀|气功|跳一|跳个舞|睡一|打个盹|庆祝|人设|拜访|串门|钉住|空闲做事|自动换|漫游|巡逻|溜达|散步|靠边|左上角|右上角|左下角|右下角|往左走|往右走|追.*鼠标|半身|全身|框选截屏|隐身/;

/** 是否值得叫模型（仅在确实包含桌宠控制线索且规则未完全覆盖时才请求导演模型，绝不拖慢普通短句聊天） */
export function shouldUseDirectorModel(text: string, ruleIntents: PetIntent[] | null): boolean {
  if (ruleIntents && ruleIntents.length >= 1) return false;
  const t = text.trim();
  if (!t) return false;
  if (t.length > 80 && /[?？]/.test(t)) return false;
  if (WORK_ARTIFACT_RE.test(t) && !/桌宠|宠物|皮肤|形象/.test(t)) return false;
  return PET_COMMAND_CUE_RE.test(t);
}

export function directorSystemPrompt(ctx: PetDirectorContext): string {
  const skins = ctx.skins.slice(0, 24).map((s) => s.name).join("、") || "（无）";
  const peers = (ctx.peers || []).map((p) => p.name).join("、") || "（无）";
  return [
    "你是桌宠「一句话设计」意图解析器。把用户话拆成 1～5 条可执行意图，只输出 JSON 数组，不要 markdown。",
    "可用 type：",
    '- setSkin / installPetdex：换形象，用 {"type":"setSkin","query":"形象名"}（已装用 setSkin，社区库用 installPetdex；不确定也写 setSkin+query）',
    '- setPace：节奏 {"type":"setPace","companionChat":true|false} 或 idleWork / autoAppearance',
    '- generatePersona：{"type":"generatePersona","desc":"...","style":"default|pixel|cute"}',
    '- updatePersona：{"type":"updatePersona","persona":"..."}',
    '- remind：{"type":"remind","delayMs":number,"text":"..."}',
    '- act：{"type":"act","action":"idle|walk|jump|sleep|celebrate|work|think"}',
    '- move：真实位移 {"type":"move","to":"left|right|up|down|center|top-left|top-right|bottom-left|bottom-right|edge-left|edge-right|cursor|home|stroll"}',
    '- roam：漫游/追鼠标 {"type":"roam","mode":"on|off|follow-cursor","durationSec":12}',
    '- fx：{"type":"fx","phrase":"特效名"}',
    '- script：娱乐连招 {"type":"script","beats":[{"type":"move"|"action"|"fx"|"say"|"wait",...}]} 最多 6 拍；带走位和大招表演优先用 script',
    '- visit：{"type":"visit","peerName":"伙伴名"}',
    '- revertSkin / evolveAccept / evolveReject',
    '- chat：只有整句都不是桌宠指令时才用',
    "桌宠是娱乐层：script/act/fx 不代替真正干活，不要把工作任务做成桌宠表演。",
    `已装形象：${skins}`,
    `可拜访伙伴：${peers}`,
    "一句可含多条（如「换成咕嘎，话少一点」→ 换皮 + companionChat:false）。不要编造不存在的形象名。",
  ].join("\n");
}

export function directorUserPrompt(text: string): string {
  return `用户说：${text.trim().slice(0, 120)}\n只输出 JSON 数组。`;
}

/** 把模型 JSON 收成 PetIntent[]；失败返回 null */
export function parseDirectorIntents(raw: string, ctx: PetDirectorContext): PetIntent[] | null {
  const cleaned = (raw || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start < 0 || end <= start) return null;
  let arr: unknown[];
  try {
    arr = JSON.parse(cleaned.slice(start, end + 1)) as unknown[];
  } catch {
    return null;
  }
  if (!Array.isArray(arr) || !arr.length) return null;
  const out: PetIntent[] = [];
  for (const item of arr.slice(0, 5)) {
    if (!item || typeof item !== "object") continue;
    const j = item as Record<string, unknown>;
    const type = String(j.type || "");
    const hydrated = hydrateDraft(type, j, ctx);
    if (hydrated) out.push(hydrated);
  }
  return out.length ? out : null;
}

function hydrateDraft(type: string, j: Record<string, unknown>, ctx: PetDirectorContext): PetIntent | null {
  if (type === "setSkin" || type === "installPetdex") {
    const q = String(j.query ?? j.name ?? j.skin ?? "").trim();
    if (!q) return null;
    const skin = matchSkin(q, ctx.skins);
    if (skin) return { type: "setSkin", skinId: skin.id, label: skin.name };
    const pd = matchPetdex(q);
    if (pd) return { type: "installPetdex", slug: pd.slug, name: pd.name };
    return null;
  }
  if (type === "setPace") {
    const companionChat = typeof j.companionChat === "boolean" ? j.companionChat : undefined;
    const idleWork = typeof j.idleWork === "boolean" ? j.idleWork : undefined;
    const autoAppearance = typeof j.autoAppearance === "boolean" ? j.autoAppearance : undefined;
    if (companionChat === undefined && idleWork === undefined && autoAppearance === undefined) return null;
    const note =
      companionChat === false ? "好，我会少说话。"
      : companionChat === true ? "好，空闲时我会多说一点。"
      : idleWork === false ? "好，我不会自己找事做了。"
      : idleWork === true ? "好，空闲时我会自己找小事做。"
      : autoAppearance === false ? "好，不会自动换装了。"
      : "好，偶尔可以自己换形象。";
    return {
      type: "setPace",
      companionChat,
      idleWork,
      autoAppearance,
      note,
    };
  }
  if (type === "generatePersona") {
    const desc = String(j.desc ?? j.description ?? "").trim();
    if (!desc) return null;
    const style = j.style === "pixel" || j.style === "cute" ? j.style : "default";
    return { type: "generatePersona", desc, style };
  }
  if (type === "updatePersona") {
    const persona = String(j.persona ?? "").trim();
    return persona ? { type: "updatePersona", persona } : null;
  }
  if (type === "remind") {
    const rawDelay = Number(j.delayMs);
    if (!Number.isFinite(rawDelay) || rawDelay < 5000) return null;
    const delayMs = Math.min(MAX_REMIND_DELAY_MS, Math.round(rawDelay));
    const text = String(j.text ?? "提醒").trim();
    return { type: "remind", delayMs, text };
  }
  if (type === "act") {
    const action = String(j.action || "").toLowerCase() as PetActName;
    if (!PET_ACTIONS.includes(action)) return null;
    const rawHold = Number(j.holdSec);
    const holdSec = Number.isFinite(rawHold) ? Math.min(30, Math.max(0.5, rawHold)) : 2;
    return { type: "act", action, holdSec, note: `好，${action}。` };
  }
  if (type === "move") {
    const to = String(j.to || j.target || "").toLowerCase() as PetMoveTarget;
    if (!PET_MOVE_TARGETS.includes(to)) return null;
    const rawDist = j.distancePx != null ? Number(j.distancePx) : undefined;
    const distancePx = Number.isFinite(rawDist) ? Math.min(900, Math.max(40, Math.round(rawDist!))) : undefined;
    return { type: "move", to, distancePx, note: String(j.note || "这就走过去～").slice(0, 40) };
  }
  if (type === "roam") {
    const mode = String(j.mode || "").toLowerCase();
    if (mode !== "on" && mode !== "off" && mode !== "follow-cursor") return null;
    const rawDur = j.durationSec != null ? Number(j.durationSec) : undefined;
    const durationSec = Number.isFinite(rawDur) ? Math.min(30, Math.max(3, Math.round(rawDur!))) : undefined;
    return { type: "roam", mode, durationSec, note: String(j.note || (mode === "off" ? "好，停下不动了。" : "出发溜达啦～")).slice(0, 40) };
  }
  if (type === "fx") {
    const phrase = String(j.phrase ?? j.name ?? "").trim();
    return phrase ? { type: "fx", phrase } : null;
  }
  if (type === "script") {
    const beats = parseBeats(j.beats);
    if (!beats?.length) return null;
    return { type: "script", beats, note: String(j.note || "好，开演～").slice(0, 40) };
  }
  if (type === "visit") {
    const peerName = String(j.peerName ?? j.name ?? "").trim();
    return peerName ? { type: "visit", peerName } : null;
  }
  if (type === "revertSkin") return ctx.prevSkinId ? { type: "revertSkin" } : null;
  if (type === "evolveAccept") return { type: "evolveAccept" };
  if (type === "evolveReject") return { type: "evolveReject" };
  if (type === "chat") return { type: "chat", text: String(j.text ?? ctx.text) };
  return null;
}
