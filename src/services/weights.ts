import type { WeightRow } from '../lib/stats';
import { db } from './supabase';

export type WeightEntry = WeightRow & {
    chat_id: number;
    measured_at: string;
    replaces_id: number | null;
};

export interface PendingWeight {
    id: number;
    chat_id: number;
    source: 'text' | 'photo';
    weight_kg: number | null;
    skeletal_muscle_kg: number | null;
    body_fat_pct: number | null;
    height_cm: number | null;
    local_date: string;
    message_id: number | null;
}

function fail(error: { message: string } | null): void {
    if (error) throw new Error(error.message);
}

export async function latestEntry(chatId: number): Promise<WeightEntry | null> {
    const { data, error } = await db
        .from('tg_weight_logs')
        .select('*')
        .eq('chat_id', chatId)
        .is('deleted_at', null)
        .order('local_date', { ascending: false })
        .order('measured_at', { ascending: false })
        .limit(1);
    fail(error);
    return ((data ?? [])[0] as WeightEntry | undefined) ?? null;
}

export async function entryBefore(chatId: number, date: string): Promise<WeightEntry | null> {
    const { data, error } = await db
        .from('tg_weight_logs')
        .select('*')
        .eq('chat_id', chatId)
        .is('deleted_at', null)
        .lt('local_date', date)
        .order('local_date', { ascending: false })
        .limit(1);
    fail(error);
    return ((data ?? [])[0] as WeightEntry | undefined) ?? null;
}

export async function entriesInRange(chatId: number, from: string, to: string): Promise<WeightEntry[]> {
    const { data, error } = await db
        .from('tg_weight_logs')
        .select('*')
        .eq('chat_id', chatId)
        .is('deleted_at', null)
        .gte('local_date', from)
        .lte('local_date', to)
        .order('local_date', { ascending: true });
    fail(error);
    return (data ?? []) as WeightEntry[];
}

export async function getEntry(chatId: number, id: number): Promise<WeightEntry | null> {
    const { data, error } = await db.from('tg_weight_logs').select('*').eq('chat_id', chatId).eq('id', id).maybeSingle();
    fail(error);
    return (data as WeightEntry | null) ?? null;
}

export interface NewWeight {
    weight_kg: number;
    skeletal_muscle_kg: number | null;
    body_fat_pct: number | null;
    source: 'text' | 'photo';
    local_date: string;
    raw?: unknown;
}

/**
 * One active entry per local day. A same-day entry replaces the old row, which
 * is kept (soft-deleted) so the history stays auditable and undo can restore it.
 * A typed weight keeps that day's muscle / fat % from an earlier photo entry.
 */
export async function saveWeight(chatId: number, e: NewWeight): Promise<WeightEntry> {
    const existing = await db
        .from('tg_weight_logs')
        .select('*')
        .eq('chat_id', chatId)
        .eq('local_date', e.local_date)
        .is('deleted_at', null)
        .maybeSingle();
    fail(existing.error);
    const old = existing.data as WeightEntry | null;

    let muscle = e.skeletal_muscle_kg;
    let fat = e.body_fat_pct;
    if (old) {
        if (e.source === 'text') {
            muscle = muscle ?? old.skeletal_muscle_kg;
            fat = fat ?? old.body_fat_pct;
        }
        const upd = await db.from('tg_weight_logs').update({ deleted_at: new Date().toISOString() }).eq('id', old.id);
        fail(upd.error);
    }

    const ins = await db
        .from('tg_weight_logs')
        .insert({
            chat_id: chatId,
            weight_kg: e.weight_kg,
            skeletal_muscle_kg: muscle,
            body_fat_pct: fat,
            source: e.source,
            local_date: e.local_date,
            raw: e.raw ?? null,
            replaces_id: old?.id ?? null,
        })
        .select('*')
        .single();
    fail(ins.error);
    return ins.data as WeightEntry;
}

/** Soft-deletes an entry; with `restore` the entry it replaced comes back. */
export async function removeWeight(chatId: number, id: number, restore: boolean): Promise<WeightEntry | null> {
    const entry = await getEntry(chatId, id);
    if (!entry) return null;
    const upd = await db.from('tg_weight_logs').update({ deleted_at: new Date().toISOString() }).eq('id', id);
    fail(upd.error);
    if (restore && entry.replaces_id) {
        const res = await db.from('tg_weight_logs').update({ deleted_at: null }).eq('id', entry.replaces_id).eq('chat_id', chatId);
        fail(res.error);
    }
    return entry;
}

export async function createPending(chatId: number, p: Omit<PendingWeight, 'id' | 'chat_id'> & { raw?: unknown }): Promise<PendingWeight> {
    const { data, error } = await db.from('tg_pending_weights').insert({ chat_id: chatId, ...p, raw: p.raw ?? null }).select('*').single();
    fail(error);
    return data as PendingWeight;
}

export async function getPending(chatId: number, id: number): Promise<PendingWeight | null> {
    const { data, error } = await db.from('tg_pending_weights').select('*').eq('chat_id', chatId).eq('id', id).maybeSingle();
    fail(error);
    return (data as PendingWeight | null) ?? null;
}

export async function updatePending(id: number, patch: Partial<Omit<PendingWeight, 'id' | 'chat_id'>>): Promise<void> {
    const { error } = await db.from('tg_pending_weights').update(patch).eq('id', id);
    fail(error);
}

export async function deletePending(id: number): Promise<void> {
    const { error } = await db.from('tg_pending_weights').delete().eq('id', id);
    fail(error);
}
