import { InlineKeyboard } from 'grammy';
import { isValidTimezone } from '../lib/time';
import { MAX_WEIGHT, MIN_WEIGHT } from '../lib/weight';
import { SettingKey, setAwaiting, updateUser, User } from '../services/users';
import type { BotContext } from './types';
import { cancelKb } from './util';

export function renderSettings(user: User): { text: string; kb: InlineKeyboard } {
    const text = [
        '⚙️ <b>Settings</b>',
        `🎯 Daily goal: <b>${user.daily_goal_kcal} kcal</b>`,
        `⚖️ Start weight: ${user.start_weight_kg ?? '—'} kg → Target: <b>${user.target_weight_kg ?? '—'} kg</b>`,
        `📏 Height: ${user.height_cm ?? '—'} cm`,
        `🌍 Timezone: ${user.tz}`,
    ].join('\n');
    const kb = new InlineKeyboard()
        .text('🎯 Daily kcal', 'set:goal')
        .text('⚖️ Target weight', 'set:target')
        .row()
        .text('⚖️ Start weight', 'set:start')
        .text('📏 Height', 'set:height')
        .row()
        .text('🌍 Timezone', 'set:tz');
    return { text, kb };
}

const PROMPTS: Record<SettingKey, string> = {
    goal: 'Send your daily calorie goal (800–10000), e.g. 1800.',
    target: `Send your target weight in kg (${MIN_WEIGHT}–${MAX_WEIGHT}), e.g. 80.`,
    start: `Send your starting weight in kg (${MIN_WEIGHT}–${MAX_WEIGHT}), e.g. 100.`,
    height: 'Send your height in cm (100–250), e.g. 173.',
    tz: 'Send your timezone name, e.g. Asia/Kolkata.',
};

export async function promptSetting(ctx: BotContext, key: SettingKey): Promise<void> {
    await setAwaiting(ctx.user, { type: 'setting', key });
    await ctx.reply(PROMPTS[key], { reply_markup: cancelKb() });
}

export async function applySetting(ctx: BotContext, key: SettingKey, text: string): Promise<void> {
    const user = ctx.user;
    const num = parseFloat(text.trim().replace(',', '.'));
    let patch: Parameters<typeof updateUser>[1] | null = null;

    switch (key) {
        case 'goal':
            if (Number.isInteger(num) && num >= 800 && num <= 10_000) patch = { daily_goal_kcal: num };
            break;
        case 'target':
            if (num >= MIN_WEIGHT && num <= MAX_WEIGHT) patch = { target_weight_kg: num };
            break;
        case 'start':
            if (num >= MIN_WEIGHT && num <= MAX_WEIGHT) patch = { start_weight_kg: num };
            break;
        case 'height':
            if (num >= 100 && num <= 250) patch = { height_cm: num };
            break;
        case 'tz':
            if (isValidTimezone(text.trim())) patch = { tz: text.trim() };
            break;
    }

    if (!patch) {
        await ctx.reply(`That doesn't look right. ${PROMPTS[key]}`, { reply_markup: cancelKb() });
        return;
    }

    const updated = await updateUser(user.chat_id, patch);
    Object.assign(user, updated);
    await setAwaiting(user, null);
    const { text: out, kb } = renderSettings(user);
    await ctx.reply(`✅ Updated.\n\n${out}`, { parse_mode: 'HTML', reply_markup: kb });
}
