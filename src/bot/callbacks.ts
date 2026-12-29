import { esc } from '../lib/format';
import { Period } from '../lib/stats';
import { scaleItem, stepFor } from '../lib/nutrition';
import { localDate, MEAL_TYPES, MealType } from '../lib/time';
import { dayKcal, mealsForDay, softDeleteMeals } from '../services/meals';
import {
    getItem,
    getSession,
    isExpired,
    listItems,
    updateItem,
    updateItems,
    updateSession,
} from '../services/sessions';
import { allowAiCall } from '../services/telegramFiles';
import { SettingKey, setAwaiting } from '../services/users';
import { removeWeight } from '../services/weights';
import { suggestMeal } from '../services/gemini';
import { mealsListString } from './coach';
import { logPending, refreshCard, renderDone, renderMealPicker } from './card';
import { promptSetting, renderSettings } from './settings';
import { renderManageMeals, renderToday } from './today';
import { renderManageWeights, renderTrend } from './trend';
import type { BotContext } from './types';
import { cancelKb, safeEdit } from './util';
import { pendingCallback, promptWeight, undoWeight } from './weight';

const SESSION_ACTIONS = new Set(['t', 'a', 'c', 'x', 'r', 'm', 'mt', 'e', 's', 'b', 'ty', 'n', 'l', 'L', 'u', 'd', 'k', 'um']);
const SETTING_KEYS = new Set<string>(['goal', 'target', 'start', 'height', 'tz']);

async function sessionAction(ctx: BotContext, a: string, p: string[], messageId: number): Promise<string | undefined> {
    const user = ctx.user;
    const chatId = user.chat_id;
    const sid = Number(p[0]);
    const session = await getSession(sid, chatId);

    if (!session) {
        await safeEdit(ctx.api, chatId, messageId, 'This menu no longer exists.');
        return 'Menu not found';
    }
    if (a !== 'um' && (session.status !== 'open' || isExpired(session))) {
        await safeEdit(ctx.api, chatId, messageId, '⌛ This menu has expired. Send the photo again to log it.');
        return 'Menu expired';
    }

    const refresh = async (editItemId?: number): Promise<undefined> => {
        await refreshCard(ctx.api, session, user, messageId, editItemId);
    };
    const itemId = Number(p[1]);

    switch (a) {
        case 't': {
            const item = await getItem(itemId, sid);
            if (item && item.status === 'pending') await updateItem(item.id, { selected: !item.selected });
            return refresh();
        }
        case 'a': {
            const items = await listItems(sid);
            await updateItems(items.filter(i => i.status === 'pending').map(i => i.id), { selected: true });
            return refresh();
        }
        case 'c': {
            const items = await listItems(sid);
            await updateItems(items.filter(i => i.status === 'pending').map(i => i.id), { selected: false });
            return refresh();
        }
        case 'x': {
            const item = await getItem(itemId, sid);
            if (item?.status === 'logged') return 'Use ↩ Undo for logged items';
            if (item) await updateItem(item.id, { status: 'removed', selected: false });
            return refresh();
        }
        case 'r': {
            const items = await listItems(sid);
            await updateItems(items.filter(i => i.status === 'removed').map(i => i.id), { status: 'pending', selected: true });
            return refresh();
        }
        case 'm': {
            const { text, kb } = renderMealPicker(session);
            await safeEdit(ctx.api, chatId, messageId, text, kb);
            return;
        }
        case 'mt': {
            if (!(MEAL_TYPES as string[]).includes(p[1])) return refresh();
            session.meal_type = p[1] as MealType;
            await updateSession(sid, { meal_type: session.meal_type });
            return refresh();
        }
        case 'e':
            return refresh(itemId);
        case 'b':
            return refresh();
        case 's': {
            const item = await getItem(itemId, sid);
            if (!item || item.status !== 'pending') return refresh();
            const op = p[2];
            let factor = 1;
            if (op === 'h') factor = 0.5;
            else if (op === 'd') factor = 2;
            else {
                const step = stepFor(item.unit);
                const newQty = item.qty + (op === 'p' ? step : -step);
                if (newQty <= 0) return 'Already at the minimum';
                factor = newQty / item.qty;
            }
            const s = scaleItem(item, factor);
            await updateItem(item.id, { qty: s.qty, kcal: s.kcal, protein_g: s.protein_g, carbs_g: s.carbs_g, fat_g: s.fat_g });
            return refresh(item.id);
        }
        case 'ty': {
            const item = await getItem(itemId, sid);
            if (!item || item.status !== 'pending') return refresh();
            await setAwaiting(user, { type: 'edit_item', sessionId: sid, itemId: item.id });
            await ctx.reply(`⌨️ How much <b>${esc(item.dish)}</b>? e.g. 3, 150 g, or 1/2 bowl`, {
                parse_mode: 'HTML',
                reply_markup: cancelKb(),
            });
            return;
        }
        case 'n':
            await setAwaiting(user, { type: 'add_item', sessionId: sid });
            await ctx.reply("➕ What's missing? Type it (e.g. 'rasam 1 cup') or send a photo.", { reply_markup: cancelKb() });
            return;
        case 'l':
        case 'L': {
            const toast = await logPending(session, user, a === 'L');
            if (toast) return toast;
            await updateSession(sid, { status: 'closed' });
            const allItems = await listItems(sid);
            const total = await dayKcal(chatId, localDate(user.tz));
            const { text, kb } = renderDone(session, allItems, total, user.daily_goal_kcal);
            await safeEdit(ctx.api, chatId, messageId, text, kb);
            return;
        }
        case 'u': {
            const item = await getItem(itemId, sid);
            if (item?.status === 'logged' && item.meal_id) {
                await softDeleteMeals(chatId, [item.meal_id]);
                await updateItem(item.id, { status: 'pending', selected: true, meal_id: null });
            }
            return refresh();
        }
        case 'd': {
            await updateSession(sid, { status: 'closed' });
            const items = await listItems(sid);
            const total = await dayKcal(chatId, localDate(user.tz));
            const { text, kb } = renderDone(session, items, total, user.daily_goal_kcal);
            await safeEdit(ctx.api, chatId, messageId, text, kb);
            return;
        }
        case 'k': {
            await updateSession(sid, { status: 'closed' });
            const logged = (await listItems(sid)).filter(i => i.status === 'logged').length;
            await safeEdit(
                ctx.api,
                chatId,
                messageId,
                logged ? `✖ Closed. ${logged} item${logged === 1 ? ' was' : 's were'} already logged and stay saved.` : '✖ Cancelled. Nothing was logged.',
            );
            return;
        }
        case 'um': {
            const items = (await listItems(sid)).filter(i => i.status === 'logged' && i.meal_id);
            await softDeleteMeals(chatId, items.map(i => i.meal_id as number));
            await updateItems(items.map(i => i.id), { status: 'pending', selected: true, meal_id: null });
            await safeEdit(ctx.api, chatId, messageId, `↩ Removed ${items.length} logged item${items.length === 1 ? '' : 's'} from today.`);
            return;
        }
    }
}

async function route(ctx: BotContext): Promise<string | undefined> {
    const data = ctx.callbackQuery?.data ?? '';
    const messageId = ctx.callbackQuery?.message?.message_id;
    if (!messageId) return;

    const user = ctx.user;
    const chatId = user.chat_id;
    const [a, ...p] = data.split(':');

    if (SESSION_ACTIONS.has(a)) return sessionAction(ctx, a, p, messageId);

    switch (a) {
        case 'z':
            return;
        case 'cx':
            await setAwaiting(user, null);
            await safeEdit(ctx.api, chatId, messageId, 'Cancelled.');
            return;

        // weight
        case 'wp':
            return pendingCallback(ctx, p[0], Number(p[1]), messageId);
        case 'wu':
            return undoWeight(ctx, Number(p[0]), messageId);
        case 'lw':
            await promptWeight(ctx);
            return;

        // trend
        case 'tr': {
            const { text, kb } = await renderTrend(user, p[0] as Period, Number(p[1]) || 0);
            await safeEdit(ctx.api, chatId, messageId, text, kb);
            return;
        }
        case 'mw': {
            const { text, kb } = await renderManageWeights(user, p[0] as Period, Number(p[1]) || 0);
            await safeEdit(ctx.api, chatId, messageId, text, kb);
            return;
        }
        case 'wd': {
            await removeWeight(chatId, Number(p[0]), false);
            const { text, kb } = await renderManageWeights(user, p[1] as Period, Number(p[2]) || 0);
            await safeEdit(ctx.api, chatId, messageId, text, kb);
            return 'Weight deleted';
        }

        // today
        case 'td': {
            const { text, kb } = await renderToday(user);
            await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
            return;
        }
        case 'tb': {
            const { text, kb } = await renderToday(user);
            await safeEdit(ctx.api, chatId, messageId, text, kb);
            return;
        }
        case 'mm': {
            const { text, kb } = await renderManageMeals(user);
            await safeEdit(ctx.api, chatId, messageId, text, kb);
            return;
        }
        case 'md': {
            await softDeleteMeals(chatId, [Number(p[0])]);
            const { text, kb } = await renderManageMeals(user);
            await safeEdit(ctx.api, chatId, messageId, text, kb);
            return 'Meal deleted';
        }
        case 'sg': {
            if (!allowAiCall(chatId)) return 'Too many requests, try again later';
            await ctx.answerCallbackQuery({ text: 'Thinking…' }).catch(() => {});
            const meals = await mealsForDay(chatId, localDate(user.tz));
            const consumed = meals.reduce((s, m) => s + m.kcal, 0);
            await ctx.reply(await suggestMeal(user.daily_goal_kcal - consumed, mealsListString(meals)));
            return;
        }

        // leftover
        case 'lo':
            await setAwaiting(user, { type: 'leftover' });
            await ctx.reply("🍽↩ Send a photo of what's left on your plate and I'll subtract those calories.", { reply_markup: cancelKb() });
            return;

        // settings
        case 'st': {
            const { text, kb } = renderSettings(user);
            await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
            return;
        }
        case 'set':
            if (SETTING_KEYS.has(p[0])) await promptSetting(ctx, p[0] as SettingKey);
            return;
    }
}

export async function handleCallback(ctx: BotContext): Promise<void> {
    let toast: string | undefined;
    try {
        toast = await route(ctx);
    } catch (err) {
        console.error('Callback failed:', ctx.callbackQuery?.data, err);
        toast = '⚠️ Something went wrong';
    }
    // Always answer so the button stops spinning (a second answer is harmless and ignored).
    await ctx.answerCallbackQuery(toast ? { text: toast } : undefined).catch(() => {});
}
