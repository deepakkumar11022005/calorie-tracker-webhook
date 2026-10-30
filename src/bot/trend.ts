import { InlineKeyboard } from 'grammy';
import { fmtInt, fmtNum } from '../lib/format';
import { buildTrend, Period, PERIOD_CFG, periodRange, TrendResult } from '../lib/stats';
import { addDays, fmtDay, fmtRange, localDate } from '../lib/time';
import { deltaStr } from '../lib/weight';
import { mealsInRange } from '../services/meals';
import type { User } from '../services/users';
import { entriesInRange, entryBefore } from '../services/weights';
import { truncate } from './util';

const kcalCell = (n: number | null): string => (n === null ? '—' : fmtInt(n));
const kgCell = (n: number | null, count: number): string => (n === null ? '—' : `${n}${count > 1 ? `×${count}` : ''}`);

function table(t: TrendResult, period: Period, goal: number): string {
    if (period === 'w') {
        const rows = t.rows.map(r => {
            const over = r.avgKcal !== null && r.avgKcal > goal ? '▲' : ' ';
            return `${r.label.padEnd(8)}${kcalCell(r.avgKcal).padStart(6)}${over} ${kgCell(r.weightAvg, r.weightCount).padStart(6)}`;
        });
        return `<pre>${['Day        kcal     kg', ...rows].join('\n')}</pre>`;
    }
    const rows = t.rows.map(r => {
        const days = `${r.daysLogged}/${r.days}`;
        return `${r.label.padEnd(13)}${kcalCell(r.avgKcal).padStart(6)} ${days.padStart(5)} ${kgCell(r.weightAvg, r.weightCount).padStart(7)}`;
    });
    return `<pre>${['Period         kcal  days      kg', ...rows].join('\n')}</pre>`;
}

function formatTrend(t: TrendResult, period: Period, offset: number, user: User): string {
    const cfg = PERIOD_CFG[period];
    const goal = user.daily_goal_kcal;
    const out: string[] = [
        `📈 <b>Trend · ${offset === 0 ? `Last ${cfg.title}` : `${cfg.title} ending ${fmtDay(t.end)}`}</b>`,
        `<i>${fmtDay(t.start)} – ${fmtDay(t.end)}</i>`,
        '',
        table(t, period, goal),
    ];
    if (period === 'w') out.push('<i>▲ over your goal · kcal = total for the day</i>');
    else out.push('<i>kcal = average of the days logged · kg = average of weights in that row</i>');

    out.push('', '<b>Intake</b>');
    if (t.daysLogged === 0) {
        out.push('No meals logged in this period.');
    } else {
        out.push(`Avg <b>${fmtInt(t.avgKcal!)} kcal</b>/day · ${t.daysLogged} of ${t.totalDays} days logged`);
        out.push(`P ${t.avgP}g · C ${t.avgC}g · F ${t.avgF}g (average of logged days)`);
        out.push(`Over goal (${fmtInt(goal)}): ${t.daysOverGoal} day${t.daysOverGoal === 1 ? '' : 's'}`);
    }
    if (t.prevAvgKcal !== null && t.avgKcal !== null) {
        const d = t.avgKcal - t.prevAvgKcal;
        out.push(`Previous ${cfg.title}: ${fmtInt(t.prevAvgKcal)} kcal (${d > 0 ? '+' : d < 0 ? '−' : '±'}${fmtInt(Math.abs(d))})`);
    }

    out.push('', '<b>Weight</b>');
    if (t.weights.length === 0) {
        out.push('No weights logged in this period.');
    } else {
        for (const w of t.weights.slice(-10)) {
            const extra = [
                w.skeletal_muscle_kg != null ? `muscle ${fmtNum(w.skeletal_muscle_kg)}` : '',
                w.body_fat_pct != null ? `fat ${fmtNum(w.body_fat_pct)}%` : '',
            ].filter(Boolean);
            out.push(`${fmtDay(w.local_date)} — <b>${w.weight_kg} kg</b>${extra.length ? ` · ${extra.join(' · ')}` : ''}`);
        }
        if (t.weights.length > 10) out.push(`…and ${t.weights.length - 10} earlier entries`);
        if (t.change) out.push(`Change: <b>${deltaStr(t.change.delta)}</b> over ${t.change.days} day${t.change.days === 1 ? '' : 's'}`);
        if (t.sinceBefore) {
            out.push(`Since ${fmtDay(t.sinceBefore.beforeDate)} (${t.sinceBefore.from} kg): ${deltaStr(t.sinceBefore.delta)}`);
        }
        if (t.muscle) out.push(`Muscle ${fmtNum(t.muscle.from)} → ${fmtNum(t.muscle.to)} kg`);
        if (t.fatPct) out.push(`Body fat ${fmtNum(t.fatPct.from)} → ${fmtNum(t.fatPct.to)}%`);
    }
    return out.join('\n');
}

export function trendKb(period: Period, offset: number): InlineKeyboard {
    const kb = new InlineKeyboard();
    (['w', 'm', 'q'] as Period[]).forEach(p => kb.text(`${p === period ? '✓ ' : ''}${PERIOD_CFG[p].name}`, `tr:${p}:0`));
    kb.row().text('⬅ Earlier', `tr:${period}:${offset + 1}`);
    if (offset > 0) kb.text('Later ➡', `tr:${period}:${offset - 1}`);
    kb.row().text('🗑 Manage weights', `mw:${period}:${offset}`).text('📅 Today', 'td');
    return kb;
}

export async function renderTrend(user: User, period: Period, offset: number): Promise<{ text: string; kb: InlineKeyboard }> {
    const cfg = PERIOD_CFG[period];
    const end = addDays(localDate(user.tz), -offset * cfg.days);
    const { start } = periodRange(period, end);

    const [meals, weights, before] = await Promise.all([
        mealsInRange(user.chat_id, addDays(start, -cfg.days), end),
        entriesInRange(user.chat_id, start, end),
        entryBefore(user.chat_id, start),
    ]);
    const t = buildTrend({ period, end, goal: user.daily_goal_kcal, meals, weights, weightBefore: before });
    return { text: formatTrend(t, period, offset, user), kb: trendKb(period, offset) };
}

export async function renderManageWeights(
    user: User,
    period: Period,
    offset: number,
): Promise<{ text: string; kb: InlineKeyboard }> {
    const cfg = PERIOD_CFG[period];
    const end = addDays(localDate(user.tz), -offset * cfg.days);
    const { start } = periodRange(period, end);
    const entries = await entriesInRange(user.chat_id, start, end);

    const kb = new InlineKeyboard();
    for (const e of entries.slice(-20)) {
        kb.text(truncate(`🗑 ${fmtDay(e.local_date)} · ${e.weight_kg} kg`, 30), `wd:${e.id}:${period}:${offset}`).row();
    }
    kb.text('⬅ Back', `tr:${period}:${offset}`);
    const text = entries.length
        ? `🗑 <b>Tap a weight to delete it</b>\n<i>${fmtRange(start, end)}</i>`
        : 'No weights logged in this period.';
    return { text, kb };
}
