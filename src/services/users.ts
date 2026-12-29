import { db } from './supabase';

export type SettingKey = 'goal' | 'target' | 'start' | 'height' | 'tz';

export type Awaiting =
    | { type: 'add_item'; sessionId: number }
    | { type: 'edit_item'; sessionId: number; itemId: number }
    | { type: 'leftover' }
    | { type: 'weight' }
    | { type: 'weight_fix'; pendingId: number; field: 'weight' | 'muscle' | 'fat' }
    | { type: 'setting'; key: SettingKey };

export interface User {
    chat_id: number;
    tz: string;
    daily_goal_kcal: number;
    height_cm: number | null;
    start_weight_kg: number | null;
    target_weight_kg: number | null;
    awaiting: Awaiting | null;
}

const DEFAULTS = {
    tz: 'Asia/Kolkata',
    daily_goal_kcal: 2000,
    height_cm: 173,
    start_weight_kg: 100,
    target_weight_kg: 80,
};

export async function getOrCreateUser(chatId: number): Promise<{ user: User; created: boolean }> {
    const found = await db.from('tg_users').select('*').eq('chat_id', chatId).maybeSingle();
    if (found.error) throw new Error(found.error.message);
    if (found.data) return { user: found.data as User, created: false };

    const ins = await db.from('tg_users').insert({ chat_id: chatId, ...DEFAULTS }).select('*').single();
    if (ins.error) throw new Error(ins.error.message);
    return { user: ins.data as User, created: true };
}

export async function updateUser(chatId: number, patch: Partial<Omit<User, 'chat_id'>>): Promise<User> {
    const { data, error } = await db.from('tg_users').update(patch).eq('chat_id', chatId).select('*').single();
    if (error) throw new Error(error.message);
    return data as User;
}

export async function setAwaiting(user: User, awaiting: Awaiting | null): Promise<void> {
    if (user.awaiting === null && awaiting === null) return;
    const { error } = await db.from('tg_users').update({ awaiting }).eq('chat_id', user.chat_id);
    if (error) throw new Error(error.message);
    user.awaiting = awaiting;
}
