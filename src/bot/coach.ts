import { dayTotals } from '../lib/stats';
import { addDays, fmtDay, localDate } from '../lib/time';
import { Meal, mealsForDay, mealsInRange } from '../services/meals';
import type { User } from '../services/users';
import { latestEntry } from '../services/weights';

export function mealsListString(meals: Meal[]): string {
    if (meals.length === 0) return 'No meals logged today.';
    return meals.map(m => `- ${m.dish}${m.qty_label ? ` (${m.qty_label})` : ''}: ${m.kcal} kcal (P ${m.protein_g}g, C ${m.carbs_g}g, F ${m.fat_g}g)`).join('\n');
}

/** Facts handed to Gemini for free-text questions; everything comes from the database. */
export async function buildCoachContext(user: User): Promise<string> {
    const today = localDate(user.tz);
    const [meals, week, weight] = await Promise.all([
        mealsForDay(user.chat_id, today),
        mealsInRange(user.chat_id, addDays(today, -6), today),
        latestEntry(user.chat_id),
    ]);
    const consumed = meals.reduce((s, m) => s + m.kcal, 0);
    const totals = dayTotals(week);

    const lines = [
        `Daily goal: ${user.daily_goal_kcal} kcal`,
        `Consumed today: ${consumed} kcal (remaining ${user.daily_goal_kcal - consumed})`,
        `Today's meals:\n${mealsListString(meals)}`,
        `Last 7 days (kcal per logged day):`,
        ...[...totals.entries()].sort().map(([d, t]) => `  ${fmtDay(d)}: ${t.kcal}`),
    ];
    if (totals.size === 0) lines.push('  no data');
    lines.push(
        weight
            ? `Latest weight: ${weight.weight_kg} kg on ${fmtDay(weight.local_date)}; start ${user.start_weight_kg ?? 'unknown'} kg, target ${user.target_weight_kg ?? 'not set'} kg`
            : 'No weight logged yet.',
    );
    return lines.join('\n');
}
