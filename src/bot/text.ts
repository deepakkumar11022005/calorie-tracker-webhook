import { parseAmount, scaleItem, unitsMatch } from '../lib/nutrition';
import { answerQuestion, parseTextMessage, reestimateItem } from '../services/gemini';
import { addItems, getItem, getSession, isExpired, updateItem } from '../services/sessions';
import { allowAiCall } from '../services/telegramFiles';
import { Awaiting, setAwaiting } from '../services/users';
import { buildCoachContext } from './coach';
import { createCard, moveCardToBottom } from './card';
import { applySetting } from './settings';
import type { BotContext } from './types';
import { cancelKb } from './util';
import { fixPendingField, submitTypedWeight } from './weight';

const RATE_LIMITED = "You're sending a lot of requests. Please try again in a bit.";

async function addFoodFromText(ctx: BotContext, aw: Extract<Awaiting, { type: 'add_item' }>, text: string): Promise<void> {
    const user = ctx.user;
    const session = await getSession(aw.sessionId, user.chat_id);
    if (!session || session.status !== 'open' || isExpired(session) || !session.message_id) {
        await setAwaiting(user, null);
        await ctx.reply('That menu has expired. Send the photo again.');
        return;
    }
    if (!allowAiCall(user.chat_id)) {
        await ctx.reply(RATE_LIMITED);
        return;
    }

    // Gemini can take several seconds; show that the message arrived.
    const working = await ctx.reply('⏳ Adding…');
    const started = Date.now();
    const clear = () => ctx.api.deleteMessage(user.chat_id, working.message_id).catch(() => {});
    try {
        const { items } = await parseTextMessage(text, true);
        console.log(`add_item: ${items.length} item(s) for session ${session.id} in ${Date.now() - started} ms`);
        if (items.length === 0) {
            await clear();
            await ctx.reply("I couldn't work out any food from that. Try again (e.g. 'rasam 1 cup'), or tap ✖ Cancel.", {
                reply_markup: cancelKb(),
            });
            return;
        }

        await addItems(session.id, items);
        await setAwaiting(user, null);
        await moveCardToBottom(ctx, session);
        await clear();
    } catch (err) {
        console.error('add_item failed:', err);
        await clear();
        throw err;
    }
}

async function editItemFromText(ctx: BotContext, aw: Extract<Awaiting, { type: 'edit_item' }>, text: string): Promise<void> {
    const user = ctx.user;
    const session = await getSession(aw.sessionId, user.chat_id);
    const item = session ? await getItem(aw.itemId, session.id) : null;
    if (!session || !item || item.status !== 'pending' || session.status !== 'open' || isExpired(session) || !session.message_id) {
        await setAwaiting(user, null);
        await ctx.reply('That menu has expired. Send the photo again.');
        return;
    }

    const amount = parseAmount(text);
    let patch: { qty: number; unit: string; kcal: number; protein_g: number; carbs_g: number; fat_g: number } | null = null;

    if (amount && unitsMatch(amount.unit, item.unit)) {
        const s = scaleItem(item, amount.value / item.qty);
        patch = { qty: s.qty, unit: item.unit, kcal: s.kcal, protein_g: s.protein_g, carbs_g: s.carbs_g, fat_g: s.fat_g };
    } else {
        if (!allowAiCall(user.chat_id)) {
            await ctx.reply(RATE_LIMITED);
            return;
        }
        await ctx.replyWithChatAction('typing');
        const re = await reestimateItem(item, text);
        if (re) patch = { qty: re.qty, unit: re.unit, kcal: re.kcal, protein_g: re.protein_g, carbs_g: re.carbs_g, fat_g: re.fat_g };
    }

    if (!patch) {
        await ctx.reply("I couldn't understand that amount. Try something like '3 pieces' or '150 g', or tap ✖ Cancel.", {
            reply_markup: cancelKb(),
        });
        return;
    }

    await updateItem(item.id, patch);
    await setAwaiting(user, null);
    await moveCardToBottom(ctx, session, item.id);
}

/** Routes a text message that answers a pending prompt. Returns true when it was handled. */
async function handleAwaiting(ctx: BotContext, text: string): Promise<boolean> {
    const aw = ctx.user.awaiting;
    if (!aw) return false;
    switch (aw.type) {
        case 'weight':
            await submitTypedWeight(ctx, text);
            return true;
        case 'weight_fix':
            await fixPendingField(ctx, aw, text);
            return true;
        case 'setting':
            await applySetting(ctx, aw.key, text);
            return true;
        case 'leftover':
            await ctx.reply('📸 Please send a <b>photo</b> of the leftover food on your plate.', {
                parse_mode: 'HTML',
                reply_markup: cancelKb(),
            });
            return true;
        case 'add_item':
            await addFoodFromText(ctx, aw, text);
            return true;
        case 'edit_item':
            await editItemFromText(ctx, aw, text);
            return true;
    }
}

export async function handleText(ctx: BotContext): Promise<void> {
    const text = ctx.message?.text?.trim() ?? '';
    if (!text) return;

    if (text.startsWith('/')) {
        await ctx.reply('Unknown command. Try /today, /weight, /trend or /start.');
        return;
    }
    if (await handleAwaiting(ctx, text)) return;

    const user = ctx.user;
    if (!allowAiCall(user.chat_id)) {
        await ctx.reply(RATE_LIMITED);
        return;
    }
    await ctx.replyWithChatAction('typing');

    const result = await parseTextMessage(text);
    if (result.intent === 'log_food') {
        if (result.items.length === 0) {
            await ctx.reply("I couldn't work out the food from that. Try e.g. 'ate 2 idli and sambar'.");
            return;
        }
        await createCard(ctx, result.items, 'text');
        return;
    }
    if (result.intent === 'question') {
        const context = await buildCoachContext(user);
        await ctx.reply(await answerQuestion(text, context));
        return;
    }
    await ctx.reply('I can log food (send a photo or type what you ate). Use /today, /weight or /trend for the rest.');
}
