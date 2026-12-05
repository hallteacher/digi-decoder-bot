import type { Ctx } from '../ctx';
import type { Env } from '../env';
import { getConfig, setConfigOverlay, type BotConfig } from '../config';
import { btn } from '../telegram';
import { TgBot } from '../telegram';
import { esc } from '../utils/text';
import { appendLog } from './admin';
import type { TgInlineKeyboardButton } from '../telegram-types';

/** 解析广告推送目标：专属广告群 > YouTube 通知群 > 幸运粉丝公告群 */
function targetChatId(cfg: BotConfig): string {
  return cfg.ads.announceChatId || cfg.youtube.announceChatId || cfg.lucky.announceChatId || '';
}

function targetLabel(cfg: BotConfig): string {
  if (cfg.ads.announceChatId) return '广告专属群';
  if (cfg.youtube.announceChatId) return '复用 YouTube 通知群';
  if (cfg.lucky.announceChatId) return '复用幸运粉丝公告群';
  return '未绑定';
}

/** 供 Cron 调用：每天自动推送一次 */
export async function autoPushAd(env: Env): Promise<{ ok: boolean; target?: string; error?: string }> {
  const cfg = await getConfig(env);
  if (!cfg.ads.enabled || !cfg.ads.autoPush) return { ok: false, error: '自动推送已关闭' };
  const target = targetChatId(cfg);
  const text = cfg.ads.text.trim();
  if (!target) return { ok: false, error: '未绑定广告群' };
  if (!text) return { ok: false, error: '未配置广告文案' };
  try {
    const bot = new TgBot(env.TELEGRAM_BOT_TOKEN);
    await bot.sendMessage(target, text, { disable_web_page_preview: false });
    await appendLog(env, `📣 每日广告自动推送到群 ${target}`);
    return { ok: true, target };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await appendLog(env, `⚠️ 每日广告推送失败：${msg}`);
    return { ok: false, target, error: msg };
  }
}

function adKeyboard(hasText: boolean): TgInlineKeyboardButton[][] {
  const rows: TgInlineKeyboardButton[][] = [];
  if (hasText) {
    rows.push([btn('📣 立即推送', 'ads:push'), btn('👁 预览', 'ads:preview')]);
  }
  rows.push([btn('⏱ 自动推送开关', 'ads:auto')]);
  rows.push([btn('✏️ 编辑文案', 'ads:edit')]);
  rows.push([btn('🛠 管理面板', 'ad:panel')]);
  return rows;
}
/** 广告功能仅管理员可用（owner 或 ADMINS 中的管理员） */
function isAdsAdmin(ctx: Ctx): boolean {
  return ctx.isOwner || ctx.isAdmin;
}

async function ensureAdsAdmin(ctx: Ctx): Promise<boolean> {
  if (isAdsAdmin(ctx)) return true;
  await ctx.reply('❌ 无管理员权限');
  return false;
}



/** 广告文案编辑窗口：点击按钮后进入“等待用户发送文案”状态 */
const AD_PENDING_PREFIX = 'pending:ad:';
const adPendingKey = (uid: number) => AD_PENDING_PREFIX + uid;

export async function setAdPending(env: Env, uid: number, ttl = 600): Promise<void> {
  await env.KV.put(adPendingKey(uid), '1', { expirationTtl: ttl });
}

export async function getAdPending(env: Env, uid: number): Promise<boolean> {
  try {
    return (await env.KV.get(adPendingKey(uid))) !== null;
  } catch {
    return false;
  }
}

export async function clearAdPending(env: Env, uid: number): Promise<void> {
  try {
    await env.KV.delete(adPendingKey(uid));
  } catch {
    /* 清理失败不影响主流程 */
  }
}

/** 消费“编辑窗口”里发来的文案 */
export async function handleAdInput(ctx: Ctx, input: string): Promise<void> {
  if (!isAdsAdmin(ctx)) {
    if (ctx.from) await clearAdPending(ctx.env, ctx.from.id);
    await ctx.reply('❌ 无管理员权限');
    return;
  }
  if (!ctx.from) return;
  await clearAdPending(ctx.env, ctx.from.id);
  await adsSet(ctx, input);
}

/** 打开文案编辑窗口 */
export async function adsEdit(ctx: Ctx): Promise<void> {
  if (!(await ensureAdsAdmin(ctx))) return;
  if (!ctx.from) return;
  await setAdPending(ctx.env, ctx.from.id);
  await ctx.reply(
    '✏️ <b>广告文案编辑窗口</b>\n\n' +
      '请直接发送你的广告文案（支持换行、表情和链接）。\n' +
      '发送后我会自动保存，并显示预览。\n\n' +
      '发送 <code>/cancel</code> 可取消。',
    { inlineKeyboard: [[btn('⬅ 广告面板', 'ads:show')]] }
  );
}

/** 广告面板 */
export async function adsPanel(ctx: Ctx): Promise<void> {
  if (!(await ensureAdsAdmin(ctx))) return;
  const cfg = await getConfig(ctx.env);
  const target = targetChatId(cfg);
  const text = cfg.ads.text.trim();
  const preview = text ? esc(text.length > 500 ? text.slice(0, 500) + '…' : text) : '';

  const lines = [
    `📣 <b>群广告推送</b>`,
    ``,
    `状态：${cfg.ads.enabled ? '✅ 已启用' : '⛔ 已关闭'}`,
    `自动推送：${cfg.ads.autoPush ? '✅ 每天 09:00（北京时间）' : '⛔ 已关闭'}`,
    `目标群：${target ? `<code>${esc(target)}</code>（${targetLabel(cfg)}）` : '未绑定'}`,
    `文案：${text ? `已配置（${text.length} 字）` : '未配置'}`,
    ``,
    text ? `预览：\n<blockquote>${preview}</blockquote>` : '请发送：<code>/ad set 你的广告文案</code>',
    ``,
    `操作：`,
    `　<code>/ad set 文案</code>　保存 / 替换文案`,
    `　<code>/ad auto</code>　开启 / 关闭每日自动推送`,
    `　<code>/ad edit</code>　打开文案编辑窗口`,
    `　<code>/ad preview</code>　预览`,
    `　<code>/ad push</code>　推送到目标群一次`,
    `　<code>/ad announce</code>　在群里绑定广告群`,
    `　<code>/ad clear</code>　清空文案`,
  ].join('\n');

  await ctx.reply(lines, { inlineKeyboard: adKeyboard(!!text) });
}

/** 保存 / 替换广告文案 */
export async function adsSet(ctx: Ctx, text: string): Promise<void> {
  if (!(await ensureAdsAdmin(ctx))) return;
  const value = text.trim();
  if (!value) {
    await ctx.reply('用法：<code>/ad set 你的广告文案</code>\n文案可以包含换行、表情和链接。');
    return;
  }
  const cfg = await getConfig(ctx.env);
  if (ctx.from) await clearAdPending(ctx.env, ctx.from.id);
  await setConfigOverlay(ctx.env, { ads: { ...cfg.ads, text: value } });
  if (ctx.from) await appendLog(ctx.env, `📣 更新广告文案（${value.length} 字）by ${ctx.from.id}`);
  await ctx.reply(
    `✅ 广告文案已保存（<b>${value.length}</b> 字）。\n\n预览：\n<blockquote>${esc(value.length > 800 ? value.slice(0, 800) + '…' : value)}</blockquote>`,
    { inlineKeyboard: [[btn('📣 立即推送', 'ads:push'), btn('👁 预览', 'ads:preview')], [btn('⬅ 广告面板', 'ads:show')]] }
  );
}

/** 在群里绑定广告推送群 */
export async function adsAnnounce(ctx: Ctx): Promise<void> {
  if (!(await ensureAdsAdmin(ctx))) return;
  if (!ctx.chat || !ctx.isGroup) {
    await ctx.reply('⚠️ 请在要接收广告的群里发送：<code>/ad announce</code>');
    return;
  }
  const cfg = await getConfig(ctx.env);
  await setConfigOverlay(ctx.env, { ads: { ...cfg.ads, announceChatId: String(ctx.chat.id) } });
  if (ctx.from) await appendLog(ctx.env, `📣 绑定广告群 ${ctx.chat.id} by ${ctx.from.id}`);
  await ctx.reply(`✅ 已绑定本群为广告推送群（<code>${ctx.chat.id}</code>）。\n之后在私聊发送 <code>/ad push</code> 即可推送一次。`);
}

/** 预览（发送到当前聊天，不解析 HTML，保留原文） */
export async function adsPreview(ctx: Ctx): Promise<void> {
  if (!(await ensureAdsAdmin(ctx))) return;
  const cfg = await getConfig(ctx.env);
  const text = cfg.ads.text.trim();
  if (!text) {
    await ctx.reply('⚠️ 尚未配置广告文案。\n请发送：<code>/ad set 你的广告文案</code>');
    return;
  }
  if (!ctx.chat) return;
  try {
    await ctx.bot.sendMessage(ctx.chat.id, text, { disable_web_page_preview: false });
    await ctx.reply('👁 预览已发送到当前聊天（上面那条就是实际推送效果）。', {
      inlineKeyboard: [[btn('📣 立即推送', 'ads:push'), btn('⬅ 广告面板', 'ads:show')]],
    });
  } catch (e) {
    await ctx.reply(`⚠️ 预览发送失败：${esc(e instanceof Error ? e.message : String(e))}`);
  }
}

/** 推送一次到目标群 */
export async function adsPush(ctx: Ctx): Promise<void> {
  if (!(await ensureAdsAdmin(ctx))) return;
  const cfg = await getConfig(ctx.env);
  if (!cfg.ads.enabled) {
    await ctx.reply('⛔ 广告推送功能已关闭。');
    return;
  }
  const target = targetChatId(cfg);
  const text = cfg.ads.text.trim();
  if (!target) {
    await ctx.reply('⚠️ 尚未绑定广告目标群。\n请把机器人拉进群，然后在群里发送：<code>/ad announce</code>');
    return;
  }
  if (!text) {
    await ctx.reply('⚠️ 尚未配置广告文案。\n请发送：<code>/ad set 你的广告文案</code>');
    return;
  }
  try {
    // 不指定 parse_mode：文案按纯文本发送，避免用户文案里的 < > & 被当成 HTML 报错。
    await ctx.bot.sendMessage(target, text, { disable_web_page_preview: false });
    if (ctx.from) await appendLog(ctx.env, `📣 广告推送到群 ${target} by ${ctx.from.id}`);
    await ctx.reply(`✅ 已推送到群 <code>${esc(target)}</code>（仅此一次）。`, {
      inlineKeyboard: [[btn('📣 再推一次', 'ads:push'), btn('⬅ 广告面板', 'ads:show')]],
    });
  } catch (e) {
    await ctx.reply(
      `⚠️ 推送失败：${esc(e instanceof Error ? e.message : String(e))}\n` +
        `请确认机器人仍在目标群内，并且没有被群限制发言。`
    );
  }
}

/** 清空文案 */
export async function adsClear(ctx: Ctx): Promise<void> {
  if (!(await ensureAdsAdmin(ctx))) return;
  const cfg = await getConfig(ctx.env);
  await setConfigOverlay(ctx.env, { ads: { ...cfg.ads, text: '' } });
  if (ctx.from) await appendLog(ctx.env, `📣 清空广告文案 by ${ctx.from.id}`);
  await ctx.reply('✅ 广告文案已清空。', { inlineKeyboard: [[btn('⬅ 广告面板', 'ads:show')]] });
}

/** 开启 / 关闭每日自动推送 */
export async function adsAutoToggle(ctx: Ctx): Promise<void> {
  if (!(await ensureAdsAdmin(ctx))) return;
  const cfg = await getConfig(ctx.env);
  const next = !cfg.ads.autoPush;
  await setConfigOverlay(ctx.env, { ads: { ...cfg.ads, autoPush: next } });
  if (ctx.from) await appendLog(ctx.env, `📣 ${next ? '开启' : '关闭'}每日广告自动推送 by ${ctx.from.id}`);
  await ctx.reply(
    next
      ? '✅ 已开启每日自动推送。\n每天北京时间 09:00 自动推送到目标群。'
      : '⛔ 已关闭每日自动推送。',
    { inlineKeyboard: [[btn('⬅ 广告面板', 'ads:show')]] }
  );
}

/** /ad 总入口 */
export async function cmdAd(ctx: Ctx): Promise<void> {
  if (!(await ensureAdsAdmin(ctx))) return;
  if (ctx.from) await clearAdPending(ctx.env, ctx.from.id);
  const arg = ctx.arg.trim();
  const lower = arg.toLowerCase();

  if (lower === 'announce') return adsAnnounce(ctx);
  if (lower === 'push') return adsPush(ctx);
  if (lower === 'preview') return adsPreview(ctx);
  if (lower === 'clear') return adsClear(ctx);
  if (lower === 'edit') return adsEdit(ctx);
  if (lower === 'auto') return adsAutoToggle(ctx);
  if (lower.startsWith('set ')) return adsSet(ctx, arg.slice(4).trim());

  return adsPanel(ctx);
}
