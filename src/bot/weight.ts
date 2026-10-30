import { InlineKeyboard } from 'grammy';
import { bar, esc, fmtNum } from '../lib/format';
import { diffDays, fmtDay, localDate, addDays } from '../lib/time';
import { bmi, deltaStr, fatMassKg, goalProgress, parseWeightArg, validFat, validMuscle, validWeight } from '../lib/weight';
import type { BodyScan } from '../services/gemini';
import {
    createPending,
    deletePending,
    entryBefore,
    getPending,
    latestEntry,
    NewWeight,
    PendingWeight,
    removeWeight,
    saveWeight,
    updatePending,
    WeightEntry,
} from '../services/weights';
import { Awaiting, setAwaiting, updateUser, User } from '../services/users';
import type { BotContext } from './types';
import { cancelKb, safeEdit } from './util';

/** "🎯 Target 80 kg: 20.4 kg to go ▓░░░ 0%", or null without a target. */
export function goalLine(user: User, current: number): string | null {
    if (user.target_weight_kg == null || user.start_weight_kg == null) return null;
    const g = goalProgress(user.start_weight_kg, user.target_weight_kg, current);
    if (g.kind === 'maintain') return `🎯 Target ${user.target_weight_kg} kg: ${g.remaining} kg away`;
    if (g.reached) return `🎯 Target ${user.target_weight_kg} kg: 🎉 reached!`;
    return `🎯 Target ${user.target_weight_kg} kg: <b>${g.remaining} kg</b> to ${g.kind === 'lose' ? 'lose' : 'gain'} ${bar(g.pct)} ${Math.round(g.pct)}%`;
}

export function bodyLine(user: User, e: Pick<WeightEntry, 'weight_kg' | 'skeletal_muscle_kg' | 'body_fat_pct'>): string | null {
    const parts: string[] = [];
    if (e.skeletal_muscle_kg != null) parts.push(`Muscle ${fmtNum(e.skeletal_muscle_kg)} kg`);
    if (e.body_fat_pct != null) parts.push(`Fat ${fmtNum(e.body_fat_pct)}% (${fatMassKg(e.weight_kg, e.body_fat_pct)} kg)`);
    if (user.height_cm) parts.push(`BMI ${bmi(e.weight_kg, user.height_cm)}`);
    return parts.length ? parts.join(' · ') : null;
}

function renderSaved(user: User, entry: WeightEntry, prev: WeightEntry | null): string {
    const lines = [`✅ <b>Weight logged</b> · ${fmtDay(entry.local_date)}`];
    let main = `<b>${entry.weight_kg} kg</b>`;
    if (prev) {
        const gap = diffDays(prev.local_date, entry.local_date);
        main += ` (${deltaStr(entry.weight_kg - prev.weight_kg)} vs ${fmtDay(prev.local_date)}: ${prev.weight_kg} kg · ${gap} day${gap === 1 ? '' : 's'} apart)`;
    }
    lines.push(main);
    const body = bodyLine(user, entry);
    if (body) lines.push(body);
    const goal = goalLine(user, entry.weight_kg);
    if (goal) lines.push(goal);
    return lines.join('\n');
}

async function persist(user: User, w: NewWeight): Promise<{ text: string; kb: InlineKeyboard }> {
    const entry = await saveWeight(user.chat_id, w);
    if (user.start_weight_kg == null) {
        const updated = await updateUser(user.chat_id, { start_weight_kg: entry.weight_kg });
        user.start_weight_kg = updated.start_weight_kg;
    }
    const prev = await entryBefore(user.chat_id, entry.local_date);
    return {
        text: renderSaved(user, entry, prev),
        kb: new InlineKeyboard().text('↩ Undo', `wu:${entry.id}`).text('📈 Trend', 'tr:w:0'),
    };
}

export async function promptWeight(ctx: BotContext): Promise<void> {
    await setAwaiting(ctx.user, { type: 'weight' });
    await ctx.reply('⚖️ What\'s your weight? Send it in kg (e.g. <b>98.4</b>) or an InBody photo.', {
        parse_mode: 'HTML',
        reply_markup: cancelKb(),
    });
}

/** /weight 98.4 */
export async function cmdWeight(ctx: BotContext): Promise<void> {
    const arg = typeof ctx.match === 'string' ? ctx.match.trim() : '';
    if (!arg) return promptWeight(ctx);
    await submitTypedWeight(ctx, arg);
}

export async function submitTypedWeight(ctx: BotContext, text: string): Promise<void> {
    const kg = parseWeightArg(text);
    if (kg === null) {
        await ctx.reply('Please send a weight in kg between 30 and 300, e.g. <b>/weight 98.4</b>', { parse_mode: 'HTML' });
        return;
    }
    const user = ctx.user;
    await setAwaiting(user, null);

    const date = localDate(user.tz);
    const last = await latestEntry(user.chat_id);

    if (last && Math.abs(last.weight_kg - kg) > 5) {
        const pending = await createPending(user.chat_id, {
            source: 'text',
            weight_kg: kg,
            skeletal_muscle_kg: null,
            body_fat_pct: null,
            height_cm: null,
            local_date: date,
            message_id: null,
        });
        const kb = new InlineKeyboard().text('✅ Yes, save', `wp:s:${pending.id}`).text('✏️ Re-enter', `wp:r:${pending.id}`);
        await ctx.reply(
            `Did you mean <b>${kg} kg</b>? Your last entry was ${last.weight_kg} kg (${fmtDay(last.local_date)}).`,
            { parse_mode: 'HTML', reply_markup: kb },
        );
        return;
    }

    const { text: out, kb } = await persist(user, {
        weight_kg: kg,
        skeletal_muscle_kg: null,
        body_fat_pct: null,
        source: 'text',
        local_date: date,
        raw: { text },
    });
    await ctx.reply(out, { parse_mode: 'HTML', reply_markup: kb });
}

// ---- InBody photo ----

async function renderPending(user: User, p: PendingWeight): Promise<{ text: string; kb: InlineKeyboard }> {
    const today = localDate(user.tz);
    const lines = ['⚖️ <b>Read from your photo</b>'];
    lines.push(p.weight_kg !== null ? `Weight: <b>${p.weight_kg} kg</b>` : 'Weight: <b>not readable</b> — tap ✏️ Weight');
    lines.push(`Skeletal muscle: ${p.skeletal_muscle_kg !== null ? `${p.skeletal_muscle_kg} kg` : '—'}`);
    lines.push(
        `Body fat: ${p.body_fat_pct !== null ? `${p.body_fat_pct}%${p.weight_kg !== null ? ` (${fatMassKg(p.weight_kg, p.body_fat_pct)} kg fat)` : ''}` : '—'}`,
    );
    lines.push(`📅 ${fmtDay(p.local_date)}${p.local_date === today ? ' (today)' : ''}`);

    const last = await latestEntry(user.chat_id);
    if (last && p.weight_kg !== null && Math.abs(last.weight_kg - p.weight_kg) > 5) {
        lines.push(`\n⚠️ That's ${Math.abs(last.weight_kg - p.weight_kg).toFixed(1)} kg from your last entry (${last.weight_kg} kg, ${fmtDay(last.local_date)}). Check the numbers before saving.`);
    }
    lines.push('\n<i>Please check the values match the screen.</i>');

    const kb = new InlineKeyboard()
        .text('✅ Save', `wp:s:${p.id}`)
        .row()
        .text('✏️ Weight', `wp:w:${p.id}`)
        .text('✏️ Muscle', `wp:m:${p.id}`)
        .text('✏️ Fat %', `wp:f:${p.id}`)
        .row()
        .text(p.local_date === today ? '📅 Use yesterday' : '📅 Use today', `wp:y:${p.id}`)
        .text('✖ Cancel', `wp:x:${p.id}`);
    return { text: lines.join('\n'), kb };
}

/** Shows the confirm card for values read from a body-scan photo. */
export async function showBodyScan(ctx: BotContext, body: BodyScan, placeholderId: number): Promise<void> {
    const user = ctx.user;
    await setAwaiting(user, null);

    const weight = body.weight_kg !== null && validWeight(body.weight_kg) ? body.weight_kg : null;
    const muscle =
        body.skeletal_muscle_kg !== null && validMuscle(body.skeletal_muscle_kg, weight ?? 300) ? body.skeletal_muscle_kg : null;
    const fat = body.body_fat_pct !== null && validFat(body.body_fat_pct) ? body.body_fat_pct : null;

    if (weight === null && muscle === null && fat === null) {
        await safeEdit(
            ctx.api,
            user.chat_id,
            placeholderId,
            "I couldn't read any values from that photo. Try a sharper, straight-on shot, or type <b>/weight 74.4</b>.",
        );
        return;
    }

    const pending = await createPending(user.chat_id, {
        source: 'photo',
        weight_kg: weight,
        skeletal_muscle_kg: muscle,
        body_fat_pct: fat,
        height_cm: body.height_cm,
        local_date: localDate(user.tz),
        message_id: placeholderId,
        raw: body,
    });
    const { text, kb } = await renderPending(user, pending);
    await safeEdit(ctx.api, user.chat_id, placeholderId, text, kb);
}

async function savePending(ctx: BotContext, p: PendingWeight, messageId: number): Promise<string | undefined> {
    const user = ctx.user;
    if (p.weight_kg === null) return 'Add the weight first';

    const { text, kb } = await persist(user, {
        weight_kg: p.weight_kg,
        skeletal_muscle_kg: p.skeletal_muscle_kg,
        body_fat_pct: p.body_fat_pct,
        source: p.source,
        local_date: p.local_date,
        raw: { pending: p.id },
    });
    if (user.height_cm == null && p.height_cm !== null && p.height_cm >= 100 && p.height_cm <= 250) {
        const updated = await updateUser(user.chat_id, { height_cm: p.height_cm });
        user.height_cm = updated.height_cm;
    }
    await deletePending(p.id);
    await safeEdit(ctx.api, user.chat_id, messageId, text, kb);
    return undefined;
}

const FIELD_PROMPT = {
    weight: 'Send the correct weight in kg (e.g. 74.4).',
    muscle: 'Send the skeletal muscle mass in kg (e.g. 34.6).',
    fat: 'Send the body fat percentage (e.g. 18.3).',
} as const;

/** Callback handler for the `wp:` (pending weight) buttons. */
export async function pendingCallback(ctx: BotContext, action: string, id: number, messageId: number): Promise<string | undefined> {
    const user = ctx.user;
    const p = await getPending(user.chat_id, id);
    if (!p) {
        await safeEdit(ctx.api, user.chat_id, messageId, 'This weight entry is no longer available.');
        return 'Not found';
    }

    switch (action) {
        case 's':
            return savePending(ctx, p, messageId);
        case 'w':
        case 'm':
        case 'f': {
            const field = action === 'w' ? 'weight' : action === 'm' ? 'muscle' : 'fat';
            await setAwaiting(user, { type: 'weight_fix', pendingId: id, field });
            await ctx.reply(FIELD_PROMPT[field], { reply_markup: cancelKb() });
            return;
        }
        case 'y': {
            const today = localDate(user.tz);
            await updatePending(id, { local_date: p.local_date === today ? addDays(today, -1) : today });
            const fresh = (await getPending(user.chat_id, id)) as PendingWeight;
            const { text, kb } = await renderPending(user, fresh);
            await safeEdit(ctx.api, user.chat_id, messageId, text, kb);
            return;
        }
        case 'x':
            await deletePending(id);
            await safeEdit(ctx.api, user.chat_id, messageId, 'Cancelled. Nothing was saved.');
            return;
        case 'r':
            await deletePending(id);
            await setAwaiting(user, { type: 'weight' });
            await safeEdit(ctx.api, user.chat_id, messageId, 'OK, send the correct weight in kg.');
            return;
    }
}

/** A typed correction for one field of a pending photo reading. */
export async function fixPendingField(ctx: BotContext, aw: Extract<Awaiting, { type: 'weight_fix' }>, text: string): Promise<void> {
    const user = ctx.user;
    const p = await getPending(user.chat_id, aw.pendingId);
    if (!p) {
        await setAwaiting(user, null);
        await ctx.reply('That entry is no longer available. Send /weight to start again.');
        return;
    }

    const value = parseFloat(text.trim().replace(',', '.'));
    let patch: Partial<PendingWeight> | null = null;
    if (aw.field === 'weight') {
        const w = parseWeightArg(text);
        if (w !== null) patch = { weight_kg: w };
    } else if (aw.field === 'muscle') {
        if (validMuscle(value, p.weight_kg ?? 300)) patch = { skeletal_muscle_kg: value };
    } else if (validFat(value)) {
        patch = { body_fat_pct: value };
    }

    if (!patch) {
        await ctx.reply(`That doesn't look right. ${FIELD_PROMPT[aw.field]}`, { reply_markup: cancelKb() });
        return;
    }

    await updatePending(p.id, patch);
    await setAwaiting(user, null);
    const fresh = (await getPending(user.chat_id, p.id)) as PendingWeight;
    const { text: out, kb } = await renderPending(user, fresh);
    if (fresh.message_id) await safeEdit(ctx.api, user.chat_id, fresh.message_id, out, kb);
    else await ctx.reply(out, { parse_mode: 'HTML', reply_markup: kb });
}

/** `wu:` undo button on a saved weight. */
export async function undoWeight(ctx: BotContext, id: number, messageId: number): Promise<string | undefined> {
    const entry = await removeWeight(ctx.user.chat_id, id, true);
    if (!entry) return 'Not found';
    await safeEdit(
        ctx.api,
        ctx.user.chat_id,
        messageId,
        `↩ Weight entry for ${fmtDay(entry.local_date)} (${esc(String(entry.weight_kg))} kg) removed${entry.replaces_id ? '. The earlier entry for that day is back.' : '.'}`,
    );
    return undefined;
}
