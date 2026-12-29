import { Api, InlineKeyboard } from 'grammy';
import { bar, esc, fmtNum } from '../lib/format';
import { FoodItem, qtyLabel, sumItems } from '../lib/nutrition';
import { localDate, localHour, MEAL_LABEL, MEAL_TYPES, MealType, mealTypeForHour } from '../lib/time';
import { dayKcal, insertMeals } from '../services/meals';
import {
    addItems,
    createSession,
    listItems,
    Session,
    SessionItem,
    updateItem,
    updateItems,
    updateSession,
} from '../services/sessions';
import type { User } from '../services/users';
import type { BotContext } from './types';
import { safeEdit, truncate } from './util';

export const MEAL_EMOJI: Record<MealType, string> = { breakfast: '🍳', lunch: '🍛', snack: '🍪', dinner: '🌙', midnight_snack: '🌜' };

export function renderMealPicker(session: Session): { text: string; kb: InlineKeyboard } {
    const kb = new InlineKeyboard();
    for (const t of MEAL_TYPES) {
        kb.text(`${t === session.meal_type ? '✓ ' : ''}${MEAL_EMOJI[t]} ${MEAL_LABEL[t]}`, `mt:${session.id}:${t}`).row();
    }
    kb.text('⬅ Back', `b:${session.id}`);
    return { text: '🍽 <b>Which meal is this?</b>', kb };
}

export const progressLine = (kcal: number, goal: number): string => {
    const pct = goal > 0 ? (kcal / goal) * 100 : 0;
    const left = goal - kcal;
    return `📊 Today: <b>${kcal}</b> / ${goal} kcal ${bar(pct)} · ${left >= 0 ? `${left} left` : `${-left} over`}`;
};

const macroLine = (t: { protein_g: number; carbs_g: number; fat_g: number }): string =>
    `P ${fmtNum(t.protein_g)}g · C ${fmtNum(t.carbs_g)}g · F ${fmtNum(t.fat_g)}g`;

export function renderCard(
    session: Session,
    items: SessionItem[],
    o: { goal: number; dayKcal: number | null },
): { text: string; kb: InlineKeyboard } {
    const sid = session.id;
    const visible = items.filter(i => i.status !== 'removed');
    const removed = items.length - visible.length;
    const pending = visible.filter(i => i.status === 'pending');
    const pendingSelected = pending.filter(i => i.selected);
    const sel = sumItems(pendingSelected);
    const allSelected = pending.length > 0 && pending.every(i => i.selected);
    const noneSelected = pending.every(i => !i.selected);

    const isLeftover = session.source === 'leftover';
    const sourceIcon = isLeftover ? '🍽↩' : session.source === 'photo' ? '📸' : '💬';
    const lines: string[] = [
        `${sourceIcon} <b>${isLeftover ? 'Leftovers' : `${visible.length} item${visible.length === 1 ? '' : 's'}`}</b> · ${MEAL_EMOJI[session.meal_type]} ${MEAL_LABEL[session.meal_type]}`,
        '',
    ];
    if (isLeftover) lines.push('<i>These items will be subtracted from today.</i>', '');
    visible.forEach((it, n) => {
        const mark = it.status === 'logged' ? '✅' : it.selected ? '☑' : '☐';
        lines.push(`${mark} ${n + 1}. ${esc(it.dish)} (${esc(qtyLabel(it.qty, it.unit))}) — ${isLeftover ? '−' : ''}${it.kcal} kcal`);
    });
    if (visible.length === 0) lines.push('No items yet — add food below.');
    if (pending.length > 0) {
        lines.push('');
        const prefix = isLeftover ? '−' : '';
        lines.push(`Total: <b>${prefix}${sel.kcal} kcal</b> · ${macroLine(sel)}`);
        if (o.dayKcal !== null) lines.push(progressLine(isLeftover ? o.dayKcal - sel.kcal : o.dayKcal, o.goal));
    }

    const kb = new InlineKeyboard();
    for (const it of visible) {
        if (it.status === 'logged') {
            kb.text(`✅ ${truncate(it.dish, 22)} · ${it.kcal}`, 'z').text('↩ Undo', `u:${sid}:${it.id}`).row();
        } else {
            kb.text(`${it.selected ? '☑' : '☐'} ${truncate(it.dish, 20)} · ${it.kcal}`, `t:${sid}:${it.id}`)
                .text('✏️', `e:${sid}:${it.id}`)
                .text('❌', `x:${sid}:${it.id}`)
                .row();
        }
    }
    if (!allSelected && !noneSelected) kb.text('Select all', `a:${sid}`).row();
    kb.text(`🍽 ${MEAL_LABEL[session.meal_type]} ▾`, `m:${sid}`).text('➕ Add', `n:${sid}`).row();
    if (removed > 0) kb.text(`↩ Restore removed (${removed})`, `r:${sid}`).row();
    if (isLeftover) {
        kb.text(`➖ Subtract ${allSelected ? 'all' : 'selected'} (−${sel.kcal})`, `L:${sid}`).text('✖', `k:${sid}`).row();
    } else {
        kb.text(`✅ Log ${allSelected ? 'all' : 'selected'} (${sel.kcal} kcal)`, `L:${sid}`).text('✖', `k:${sid}`).row();
    }

    return { text: lines.join('\n'), kb };
}

export function renderEdit(session: Session, item: SessionItem): { text: string; kb: InlineKeyboard } {
    const sid = session.id;
    const text =
        `✏️ <b>Edit: ${esc(item.dish)}</b>\n` +
        `${esc(qtyLabel(item.qty, item.unit))} · <b>${item.kcal} kcal</b> · ${macroLine(item)}`;
    const kb = new InlineKeyboard()
        .text('½×', `s:${sid}:${item.id}:h`)
        .text('−', `s:${sid}:${item.id}:m`)
        .text(qtyLabel(item.qty, item.unit), 'z')
        .text('+', `s:${sid}:${item.id}:p`)
        .text('2×', `s:${sid}:${item.id}:d`)
        .row()
        .text('⌨️ Type amount', `ty:${sid}:${item.id}`)
        .row()
        .text('⬅ Back', `b:${sid}`);
    return { text, kb };
}

export function renderDone(
    session: Session,
    items: SessionItem[],
    totalKcalToday: number,
    goal: number,
): { text: string; kb?: InlineKeyboard } {
    const logged = items.filter(i => i.status === 'logged');
    if (logged.length === 0) return { text: 'Nothing was logged.' };

    const isLeftover = session.source === 'leftover';
    const sum = sumItems(logged);
    const displayKcal = isLeftover ? -sum.kcal : sum.kcal;
    const lines = [
        isLeftover ? `➖ <b>Leftovers subtracted</b>` : `✅ <b>${MEAL_LABEL[session.meal_type]} logged</b>`,
        ...logged.map(i => `• ${esc(i.dish)} (${esc(qtyLabel(i.qty, i.unit))}) — ${isLeftover ? '−' : ''}${i.kcal} kcal`),
        '',
        `${isLeftover ? 'Subtracted' : 'This meal'}: <b>${isLeftover ? '−' : ''}${sum.kcal} kcal</b> · ${macroLine(sum)}`,
        progressLine(totalKcalToday, goal),
    ];
    const kb = new InlineKeyboard().text('↩ Undo', `um:${session.id}`).text('📅 Today', 'td');
    return { text: lines.join('\n'), kb };
}

/** Builds the card (or the edit view). Pass prefetched items to skip a DB round trip. */
export async function buildCard(session: Session, user: User, editItemId?: number, prefetchedItems?: SessionItem[]): Promise<{ text: string; kb: InlineKeyboard }> {
    const items = prefetchedItems ?? await listItems(session.id);
    if (editItemId !== undefined) {
        const item = items.find(i => i.id === editItemId);
        if (item && item.status === 'pending') return renderEdit(session, item);
    }
    const anyLogged = items.some(i => i.status === 'logged');
    const kcal = anyLogged ? await dayKcal(user.chat_id, localDate(user.tz)) : null;
    return renderCard(session, items, { goal: user.daily_goal_kcal, dayKcal: kcal });
}

export async function refreshCard(api: Api, session: Session, user: User, messageId: number, editItemId?: number, prefetchedItems?: SessionItem[]): Promise<void> {
    const { text, kb } = await buildCard(session, user, editItemId, prefetchedItems);
    await safeEdit(api, user.chat_id, messageId, text, kb);
}

/**
 * Sends the card again as the newest message and removes the old one. Used after the user
 * types an answer (add food, edit amount): the old card is far up the chat by then, so an
 * in-place edit would change something they can no longer see.
 */
export async function moveCardToBottom(ctx: BotContext, session: Session, editItemId?: number): Promise<void> {
    const user = ctx.user;
    const { text, kb } = await buildCard(session, user, editItemId);
    const sent = await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
    await updateSession(session.id, { message_id: sent.message_id });
    if (session.message_id) await ctx.api.deleteMessage(user.chat_id, session.message_id).catch(() => {});
    session.message_id = sent.message_id;
}

/** Creates a log session from estimated items and shows its card. */
export async function createCard(
    ctx: BotContext,
    items: FoodItem[],
    source: Session['source'],
    placeholderId?: number,
): Promise<void> {
    const user = ctx.user;
    const session = await createSession(user.chat_id, mealTypeForHour(localHour(user.tz)), source);
    await addItems(session.id, items);
    const { text, kb } = await buildCard(session, user);

    let messageId: number;
    if (placeholderId !== undefined) {
        await safeEdit(ctx.api, user.chat_id, placeholderId, text, kb);
        messageId = placeholderId;
    } else {
        const sent = await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
        messageId = sent.message_id;
    }
    await updateSession(session.id, { message_id: messageId });
}

/**
 * Saves the selected pending items in one batch insert. Returns a toast when
 * nothing (or not everything) could be saved.
 */
export async function logPending(session: Session, user: User, all: boolean): Promise<string | undefined> {
    const items = await listItems(session.id);
    let pending = items.filter(i => i.status === 'pending');

    if (all) {
        await updateItems(
            pending.filter(i => !i.selected).map(i => i.id),
            { selected: true },
        );
        pending = pending.map(i => ({ ...i, selected: true }));
    }

    const chosen = pending.filter(i => i.selected);
    if (chosen.length === 0) return 'Select at least one item first';

    const date = localDate(user.tz);
    const isLeftover = session.source === 'leftover';
    const saved = await insertMeals(
        chosen.map(i => ({
            chat_id: user.chat_id,
            dish: isLeftover ? `↩ ${i.dish} (leftover)` : i.dish,
            qty_label: qtyLabel(i.qty, i.unit),
            kcal: isLeftover ? -i.kcal : i.kcal,
            protein_g: isLeftover ? -i.protein_g : i.protein_g,
            carbs_g: isLeftover ? -i.carbs_g : i.carbs_g,
            fat_g: isLeftover ? -i.fat_g : i.fat_g,
            meal_type: session.meal_type,
            source: session.source,
            local_date: date,
            session_item_id: i.id,
        })),
    );

    const mealByItem = new Map(saved.map(s => [s.session_item_id, s.id]));
    for (const it of chosen) {
        const mealId = mealByItem.get(it.id);
        if (mealId !== undefined) await updateItem(it.id, { status: 'logged', meal_id: mealId, selected: false });
    }
    return saved.length < chosen.length ? 'Some items could not be saved, please try again' : undefined;
}
