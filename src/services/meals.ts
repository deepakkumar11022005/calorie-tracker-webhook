import type { MealRow } from '../lib/stats';
import type { MealType } from '../lib/time';
import { db, pageAll } from './supabase';

export interface Meal {
    id: number;
    chat_id: number;
    dish: string;
    qty_label: string | null;
    kcal: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    meal_type: MealType;
    source: string;
    logged_at: string;
    local_date: string;
    session_item_id: number | null;
}

export type MealInsert = Omit<Meal, 'id' | 'logged_at'>;

/**
 * Inserts in one statement, so either every row is saved or none is.
 * A unique violation means a double tap already logged some items; the
 * existing rows are returned so the caller can mark exactly those as logged.
 */
export async function insertMeals(rows: MealInsert[]): Promise<{ id: number; session_item_id: number | null }[]> {
    const { data, error } = await db.from('tg_meals').insert(rows).select('id, session_item_id');
    if (!error) return data ?? [];
    if (error.code !== '23505') throw new Error(error.message);

    const itemIds = rows.map(r => r.session_item_id).filter((x): x is number => x !== null);
    const existing = await db.from('tg_meals').select('id, session_item_id').in('session_item_id', itemIds).is('deleted_at', null);
    if (existing.error) throw new Error(existing.error.message);
    return existing.data ?? [];
}

export async function mealsForDay(chatId: number, date: string): Promise<Meal[]> {
    const { data, error } = await db
        .from('tg_meals')
        .select('*')
        .eq('chat_id', chatId)
        .eq('local_date', date)
        .is('deleted_at', null)
        .order('logged_at', { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []) as Meal[];
}

export async function dayKcal(chatId: number, date: string): Promise<number> {
    const meals = await mealsForDay(chatId, date);
    return meals.reduce((sum, m) => sum + m.kcal, 0);
}

export function mealsInRange(chatId: number, from: string, to: string): Promise<MealRow[]> {
    return pageAll<MealRow>((a, b) =>
        db
            .from('tg_meals')
            .select('local_date, kcal, protein_g, carbs_g, fat_g')
            .eq('chat_id', chatId)
            .gte('local_date', from)
            .lte('local_date', to)
            .is('deleted_at', null)
            .order('local_date', { ascending: true })
            .range(a, b),
    );
}

export async function softDeleteMeals(chatId: number, ids: number[]): Promise<void> {
    const ids2 = ids.filter(id => Number.isFinite(id));
    if (ids2.length === 0) return;
    const { error } = await db
        .from('tg_meals')
        .update({ deleted_at: new Date().toISOString() })
        .eq('chat_id', chatId)
        .in('id', ids2);
    if (error) throw new Error(error.message);
}
