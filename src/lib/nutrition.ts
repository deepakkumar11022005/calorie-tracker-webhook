import { fmtNum, round1, round2 } from './format';

export interface FoodItem {
    dish: string;
    qty: number;
    unit: string;
    kcal: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
}

export const MAX_ITEM_KCAL = 5000;

function num(v: unknown): number | null {
    const n = typeof v === 'string' ? parseFloat(v) : v;
    return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

/** Validates one model-produced item; returns null when it is unusable. */
export function sanitizeItem(raw: unknown): FoodItem | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;

    const dish = typeof r.dish === 'string' ? r.dish.trim().slice(0, 80) : '';
    const kcal = num(r.kcal);
    if (!dish || kcal === null || kcal < 0 || kcal > MAX_ITEM_KCAL) return null;

    let qty = num(r.qty);
    if (qty === null || qty <= 0 || qty > 10_000) qty = 1;

    const unit = typeof r.unit === 'string' && r.unit.trim() ? r.unit.trim().slice(0, 20) : 'serving';

    const macro = (v: unknown): number => {
        const n = num(v);
        return n === null || n < 0 ? 0 : round1(Math.min(n, 1000));
    };

    return {
        dish,
        qty: round2(qty),
        unit,
        kcal: Math.round(kcal),
        protein_g: macro(r.protein_g),
        carbs_g: macro(r.carbs_g),
        fat_g: macro(r.fat_g),
    };
}

export function sanitizeItems(raw: unknown): FoodItem[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .map(sanitizeItem)
        .filter((x): x is FoodItem => x !== null)
        .slice(0, 20);
}

/** Scales quantity and nutrition linearly by `factor`. */
export function scaleItem<T extends FoodItem>(item: T, factor: number): T {
    if (!(factor > 0) || !Number.isFinite(factor)) return item;
    return {
        ...item,
        qty: round2(item.qty * factor),
        kcal: Math.min(MAX_ITEM_KCAL, Math.round(item.kcal * factor)),
        protein_g: round1(item.protein_g * factor),
        carbs_g: round1(item.carbs_g * factor),
        fat_g: round1(item.fat_g * factor),
    };
}

export function qtyLabel(qty: number, unit: string): string {
    if (unit === 'serving') return qty === 1 ? '1 serving' : `${fmtNum(qty)} servings`;
    return `${fmtNum(qty)} ${unit}`;
}

/** How much the +/- buttons change the quantity for a given unit. */
export function stepFor(unit: string): number {
    const u = unit.toLowerCase();
    if (/^(g|gm|gms|gram|grams|ml)$/.test(u)) return 25;
    if (/(piece|pc|slice|nos|unit|egg|count)/.test(u)) return 1;
    return 0.5;
}

export function parseAmount(text: string): { value: number; unit: string } | null {
    const m = text.trim().toLowerCase().match(/^(\d+(?:[.,]\d+)?)\s*([a-z]*)$/);
    if (!m) return null;
    const value = parseFloat(m[1].replace(',', '.'));
    if (!(value > 0)) return null;
    return { value, unit: m[2] };
}

const UNIT_ALIASES: Record<string, string> = { g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g' };

function normUnit(u: string): string {
    const s = u.toLowerCase().trim();
    if (UNIT_ALIASES[s]) return UNIT_ALIASES[s];
    return s.endsWith('s') ? s.slice(0, -1) : s;
}

/** An empty unit means "same unit as the item". */
export function unitsMatch(typed: string, itemUnit: string): boolean {
    return typed === '' || normUnit(typed) === normUnit(itemUnit);
}

export function sumItems(items: Pick<FoodItem, 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g'>[]) {
    return items.reduce(
        (acc, i) => ({
            kcal: acc.kcal + i.kcal,
            protein_g: round1(acc.protein_g + i.protein_g),
            carbs_g: round1(acc.carbs_g + i.carbs_g),
            fat_g: round1(acc.fat_g + i.fat_g),
        }),
        { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
    );
}
