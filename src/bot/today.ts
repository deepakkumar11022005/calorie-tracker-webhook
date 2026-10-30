import { InlineKeyboard } from 'grammy';
import { cap, esc, fmtNum } from '../lib/format';
import { diffDays, fmtDay, localDate, MEAL_TYPES, MealType } from '../lib/time';
import { Meal, mealsForDay } from '../services/meals';
import { latestEntry } from '../services/weights';
import type { User } from '../services/users';
import { progressLine } from './card';
import { truncate } from './util';
import { bodyLine, goalLine } from './weight';

const MEAL_EMOJI: Record<MealType, string> = { breakfast: '🍳', lunch: '🍛', snack: '🍪', dinner: '🌙' };

export async function renderToday(user: User): Promise<{ text: string; kb: InlineKeyboard }> {
    const date = localDate(user.tz);
    const meals = await mealsForDay(user.chat_id, date);

    const total = meals.reduce(
        (a, m) => ({ kcal: a.kcal + m.kcal, p: a.p + m.protein_g, c: a.c + m.carbs_g, f: a.f + m.fat_g }),
        { kcal: 0, p: 0, c: 0, f: 0 },
    );

    const lines: string[] = [`📅 <b>${fmtDay(date)}</b>`, progressLine(total.kcal, user.daily_goal_kcal)];
    if (meals.length > 0) {
        lines.push(`🥩 P ${fmtNum(Math.round(total.p))}g · 🍞 C ${fmtNum(Math.round(total.c))}g · 🥑 F ${fmtNum(Math.round(total.f))}g`);
        for (const type of MEAL_TYPES) {
            const group = meals.filter(m => m.meal_type === type);
            if (group.length === 0) continue;
            const sub = group.reduce((s, m) => s + m.kcal, 0);
            lines.push('', `${MEAL_EMOJI[type]} <b>${cap(type)}</b> — ${sub} kcal`);
            for (const m of group) lines.push(`  • ${esc(m.dish)}${m.qty_label ? ` (${esc(m.qty_label)})` : ''} — ${m.kcal}`);
        }
    } else {
        lines.push('', 'No meals logged yet today. Send a photo of your food or type what you ate.');
    }

    const latest = await latestEntry(user.chat_id);
    lines.push('');
    if (latest) {
        const ago = diffDays(latest.local_date, date);
        lines.push(`⚖️ <b>${latest.weight_kg} kg</b> (${fmtDay(latest.local_date)}${ago >= 7 ? ` · last weighed ${ago} days ago` : ''})`);
        const body = bodyLine(user, latest);
        if (body) lines.push(body);
        const goal = goalLine(user, latest.weight_kg);
        if (goal) lines.push(goal);
    } else {
        lines.push('⚖️ No weight logged yet. Send /weight 100 or an InBody photo.');
    }

    const kb = new InlineKeyboard()
        .text('🗑 Manage meals', 'mm')
        .text('📈 Trend', 'tr:w:0')
        .row()
        .text('⚖️ Log weight', 'lw')
        .text('💡 Suggest', 'sg')
        .row()
        .text('⚙️ Settings', 'st');
    return { text: lines.join('\n'), kb };
}

export async function renderManageMeals(user: User): Promise<{ text: string; kb: InlineKeyboard }> {
    const meals: Meal[] = await mealsForDay(user.chat_id, localDate(user.tz));
    const kb = new InlineKeyboard();
    for (const m of meals) kb.text(`🗑 ${truncate(m.dish, 24)} · ${m.kcal}`, `md:${m.id}`).row();
    kb.text('⬅ Back', 'tb');
    const text = meals.length ? '🗑 <b>Tap a meal to delete it</b>' : 'No meals logged today.';
    return { text, kb };
}
