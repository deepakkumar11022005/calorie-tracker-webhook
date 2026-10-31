const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export type MealType = 'breakfast' | 'lunch' | 'snack' | 'dinner' | 'midnight_snack';
export const MEAL_TYPES: MealType[] = ['breakfast', 'lunch', 'snack', 'dinner', 'midnight_snack'];

export const MEAL_LABEL: Record<MealType, string> = {
    breakfast: 'Breakfast',
    lunch: 'Lunch',
    snack: 'Snack',
    dinner: 'Dinner',
    midnight_snack: 'Midnight snack',
};

export function isValidTimezone(tz: string): boolean {
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
    } catch {
        return false;
    }
}

/** Calendar date (YYYY-MM-DD) in the given timezone. */
export function localDate(tz: string, at: Date = new Date()): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export function localHour(tz: string, at: Date = new Date()): number {
    const h = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(at);
    return parseInt(h, 10);
}

export function mealTypeForHour(hour: number): MealType {
    if (hour < 4 || hour >= 23) return 'midnight_snack';
    if (hour < 11) return 'breakfast';
    if (hour < 16) return 'lunch';
    if (hour < 19) return 'snack';
    return 'dinner';
}

function toUtc(date: string): Date {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
}

export function addDays(date: string, n: number): string {
    const t = toUtc(date);
    t.setUTCDate(t.getUTCDate() + n);
    return t.toISOString().slice(0, 10);
}

/** Whole days from a to b (b - a). */
export function diffDays(a: string, b: string): number {
    return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86_400_000);
}

export function fmtDay(date: string): string {
    const t = toUtc(date);
    return `${DAYS[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}`;
}

export function fmtShort(date: string): string {
    const t = toUtc(date);
    return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}`;
}

export function fmtRange(a: string, b: string): string {
    const ta = toUtc(a);
    const tb = toUtc(b);
    if (ta.getUTCMonth() === tb.getUTCMonth() && ta.getUTCFullYear() === tb.getUTCFullYear()) {
        return `${ta.getUTCDate()}–${tb.getUTCDate()} ${MONTHS[ta.getUTCMonth()]}`;
    }
    return `${fmtShort(a)}–${fmtShort(b)}`;
}
