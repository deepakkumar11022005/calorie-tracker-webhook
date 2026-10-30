import { round1 } from './format';

export const MIN_WEIGHT = 30;
export const MAX_WEIGHT = 300;

/** Accepts "98", "98.4", "98,4", "98 kg". */
export function parseWeightArg(text: string): number | null {
    const m = text.trim().toLowerCase().match(/^(\d{2,3}(?:[.,]\d+)?)\s*(?:kgs?)?$/);
    if (!m) return null;
    const n = parseFloat(m[1].replace(',', '.'));
    return validWeight(n) ? round1(n) : null;
}

export const validWeight = (n: number): boolean => Number.isFinite(n) && n >= MIN_WEIGHT && n <= MAX_WEIGHT;
export const validMuscle = (muscle: number, weight: number): boolean => Number.isFinite(muscle) && muscle >= 5 && muscle < weight;
export const validFat = (pct: number): boolean => Number.isFinite(pct) && pct >= 2 && pct <= 70;

/** Plain arithmetic, not an estimate: weight x body-fat percentage. */
export const fatMassKg = (weight: number, fatPct: number): number => round1((weight * fatPct) / 100);

export function bmi(weightKg: number, heightCm: number): number {
    const m = heightCm / 100;
    return round1(weightKg / (m * m));
}

export function deltaStr(delta: number): string {
    const d = round1(delta);
    if (d === 0) return '±0.0 kg';
    return `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} kg`;
}

export interface GoalProgress {
    kind: 'lose' | 'gain' | 'maintain';
    /** Distance still to travel to reach the target (always >= 0). */
    remaining: number;
    /** 0-100, how far from the start weight toward the target. */
    pct: number;
    reached: boolean;
}

export function goalProgress(start: number, target: number, current: number): GoalProgress {
    if (start > target) {
        const span = start - target;
        return {
            kind: 'lose',
            remaining: round1(Math.max(0, current - target)),
            pct: Math.max(0, Math.min(100, ((start - current) / span) * 100)),
            reached: current <= target,
        };
    }
    if (start < target) {
        const span = target - start;
        return {
            kind: 'gain',
            remaining: round1(Math.max(0, target - current)),
            pct: Math.max(0, Math.min(100, ((current - start) / span) * 100)),
            reached: current >= target,
        };
    }
    return { kind: 'maintain', remaining: round1(Math.abs(current - target)), pct: 100, reached: current === target };
}
