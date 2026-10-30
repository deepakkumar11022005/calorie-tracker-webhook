import { round1 } from './format';
import { addDays, diffDays, fmtDay, fmtRange } from './time';

export type Period = 'w' | 'm' | 'q';

/** Rolling windows ending on a chosen date; rows are days, weeks or 30-day months. */
export const PERIOD_CFG: Record<Period, { days: number; bucket: number; name: string; title: string }> = {
    w: { days: 7, bucket: 1, name: 'Week', title: '7 days' },
    m: { days: 28, bucket: 7, name: 'Month', title: '28 days' },
    q: { days: 90, bucket: 30, name: '3 Months', title: '90 days' },
};

export interface MealRow {
    local_date: string;
    kcal: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
}

export interface WeightRow {
    id: number;
    local_date: string;
    weight_kg: number;
    skeletal_muscle_kg: number | null;
    body_fat_pct: number | null;
    source: string;
}

export interface DayTotal {
    kcal: number;
    p: number;
    c: number;
    f: number;
}

export interface TrendRow {
    label: string;
    start: string;
    end: string;
    days: number;
    daysLogged: number;
    avgKcal: number | null;
    overGoalDays: number;
    weightAvg: number | null;
    weightCount: number;
}

export interface Change {
    from: number;
    to: number;
    delta: number;
    days: number;
}

export interface TrendResult {
    start: string;
    end: string;
    rows: TrendRow[];
    totalDays: number;
    daysLogged: number;
    avgKcal: number | null;
    avgP: number | null;
    avgC: number | null;
    avgF: number | null;
    daysOverGoal: number;
    prevAvgKcal: number | null;
    weights: WeightRow[];
    /** First -> last entry inside the period (needs two entries). */
    change: Change | null;
    /** Last entry in the period compared with the last entry before it. */
    sinceBefore: (Change & { beforeDate: string }) | null;
    muscle: { from: number; to: number } | null;
    fatPct: { from: number; to: number } | null;
}

export function periodRange(period: Period, end: string): { start: string; end: string } {
    return { start: addDays(end, -(PERIOD_CFG[period].days - 1)), end };
}

export function dayTotals(meals: MealRow[]): Map<string, DayTotal> {
    const map = new Map<string, DayTotal>();
    for (const m of meals) {
        const t = map.get(m.local_date) ?? { kcal: 0, p: 0, c: 0, f: 0 };
        t.kcal += m.kcal;
        t.p += m.protein_g;
        t.c += m.carbs_g;
        t.f += m.fat_g;
        map.set(m.local_date, t);
    }
    return map;
}

const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function buildTrend(args: {
    period: Period;
    end: string;
    goal: number;
    meals: MealRow[];
    weights: WeightRow[];
    weightBefore: WeightRow | null;
}): TrendResult {
    const cfg = PERIOD_CFG[args.period];
    const { start, end } = periodRange(args.period, args.end);
    const prevStart = addDays(start, -cfg.days);
    const prevEnd = addDays(start, -1);

    const totals = dayTotals(args.meals);
    const weights = args.weights
        .filter(w => w.local_date >= start && w.local_date <= end)
        .sort((a, b) => a.local_date.localeCompare(b.local_date));

    const rows: TrendRow[] = [];
    for (let i = 0; i < cfg.days / cfg.bucket; i++) {
        const bStart = addDays(start, i * cfg.bucket);
        const bEnd = addDays(bStart, cfg.bucket - 1);

        const logged: number[] = [];
        for (let d = 0; d < cfg.bucket; d++) {
            const t = totals.get(addDays(bStart, d));
            if (t) logged.push(t.kcal);
        }
        const bw = weights.filter(w => w.local_date >= bStart && w.local_date <= bEnd);
        const wAvg = mean(bw.map(w => w.weight_kg));

        const avgKcal = mean(logged);
        rows.push({
            label: cfg.bucket === 1 ? fmtDay(bStart) : fmtRange(bStart, bEnd),
            start: bStart,
            end: bEnd,
            days: cfg.bucket,
            daysLogged: logged.length,
            avgKcal: avgKcal === null ? null : Math.round(avgKcal),
            overGoalDays: logged.filter(k => k > args.goal).length,
            weightAvg: wAvg === null ? null : round1(wAvg),
            weightCount: bw.length,
        });
    }

    const loggedDays: DayTotal[] = [];
    let daysOverGoal = 0;
    for (let d = 0; d < cfg.days; d++) {
        const t = totals.get(addDays(start, d));
        if (t) {
            loggedDays.push(t);
            if (t.kcal > args.goal) daysOverGoal++;
        }
    }

    const prevLogged: number[] = [];
    for (let d = 0; d < cfg.days; d++) {
        const date = addDays(prevStart, d);
        if (date > prevEnd) break;
        const t = totals.get(date);
        if (t) prevLogged.push(t.kcal);
    }

    const avgOf = (pick: (t: DayTotal) => number): number | null => {
        const m = mean(loggedDays.map(pick));
        return m === null ? null : Math.round(m);
    };
    const prevAvg = mean(prevLogged);

    let change: Change | null = null;
    if (weights.length >= 2) {
        const first = weights[0];
        const last = weights[weights.length - 1];
        change = {
            from: first.weight_kg,
            to: last.weight_kg,
            delta: round1(last.weight_kg - first.weight_kg),
            days: diffDays(first.local_date, last.local_date),
        };
    }

    let sinceBefore: TrendResult['sinceBefore'] = null;
    if (args.weightBefore && weights.length >= 1) {
        const last = weights[weights.length - 1];
        sinceBefore = {
            from: args.weightBefore.weight_kg,
            to: last.weight_kg,
            delta: round1(last.weight_kg - args.weightBefore.weight_kg),
            days: diffDays(args.weightBefore.local_date, last.local_date),
            beforeDate: args.weightBefore.local_date,
        };
    }

    const firstLast = (pick: (w: WeightRow) => number | null): { from: number; to: number } | null => {
        const vals = weights.map(pick).filter((v): v is number => v !== null);
        return vals.length >= 2 ? { from: vals[0], to: vals[vals.length - 1] } : null;
    };

    return {
        start,
        end,
        rows,
        totalDays: cfg.days,
        daysLogged: loggedDays.length,
        avgKcal: avgOf(t => t.kcal),
        avgP: avgOf(t => t.p),
        avgC: avgOf(t => t.c),
        avgF: avgOf(t => t.f),
        daysOverGoal,
        prevAvgKcal: prevAvg === null ? null : Math.round(prevAvg),
        weights,
        change,
        sinceBefore,
        muscle: firstLast(w => w.skeletal_muscle_kg),
        fatPct: firstLast(w => w.body_fat_pct),
    };
}
