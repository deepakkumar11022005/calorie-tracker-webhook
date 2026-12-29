import type { FoodItem } from '../lib/nutrition';
import type { MealType } from '../lib/time';
import { db } from './supabase';

export interface Session {
    id: number;
    chat_id: number;
    message_id: number | null;
    meal_type: MealType;
    source: 'photo' | 'text' | 'leftover';
    status: 'open' | 'closed';
    expires_at: string;
}

export interface SessionItem extends FoodItem {
    id: number;
    session_id: number;
    idx: number;
    selected: boolean;
    status: 'pending' | 'logged' | 'removed';
    meal_id: number | null;
}

function fail(error: { message: string } | null): void {
    if (error) throw new Error(error.message);
}

export async function createSession(chatId: number, mealType: MealType, source: Session['source']): Promise<Session> {
    const { data, error } = await db
        .from('tg_log_sessions')
        .insert({ chat_id: chatId, meal_type: mealType, source })
        .select('*')
        .single();
    fail(error);
    return data as Session;
}

export async function getSession(id: number, chatId: number): Promise<Session | null> {
    const { data, error } = await db.from('tg_log_sessions').select('*').eq('id', id).eq('chat_id', chatId).maybeSingle();
    fail(error);
    return (data as Session | null) ?? null;
}

export async function getSessionWithItems(id: number, chatId: number): Promise<{ session: Session; items: SessionItem[] } | null> {
    const [sRes, iRes] = await Promise.all([
        db.from('tg_log_sessions').select('*').eq('id', id).eq('chat_id', chatId).maybeSingle(),
        db.from('tg_session_items').select('*').eq('session_id', id).order('idx', { ascending: true }),
    ]);
    fail(sRes.error);
    fail(iRes.error);
    const session = sRes.data as Session | null;
    if (!session) return null;
    return { session, items: (iRes.data ?? []) as SessionItem[] };
}

export async function updateSession(id: number, patch: Partial<Pick<Session, 'message_id' | 'meal_type' | 'status'>>): Promise<void> {
    const { error } = await db.from('tg_log_sessions').update(patch).eq('id', id);
    fail(error);
}

export const isExpired = (s: Session): boolean => new Date(s.expires_at).getTime() < Date.now();

export async function listItems(sessionId: number): Promise<SessionItem[]> {
    const { data, error } = await db.from('tg_session_items').select('*').eq('session_id', sessionId).order('idx', { ascending: true });
    fail(error);
    return (data ?? []) as SessionItem[];
}

export async function addItems(sessionId: number, items: FoodItem[]): Promise<void> {
    const existing = await listItems(sessionId);
    const base = existing.reduce((max, i) => Math.max(max, i.idx), 0);
    const rows = items.map((it, i) => ({ session_id: sessionId, idx: base + i + 1, ...it }));
    const { error } = await db.from('tg_session_items').insert(rows);
    fail(error);
}

export async function getItem(itemId: number, sessionId: number): Promise<SessionItem | null> {
    const { data, error } = await db.from('tg_session_items').select('*').eq('id', itemId).eq('session_id', sessionId).maybeSingle();
    fail(error);
    return (data as SessionItem | null) ?? null;
}

export async function updateItem(itemId: number, patch: Partial<Omit<SessionItem, 'id' | 'session_id'>>): Promise<void> {
    const { error } = await db.from('tg_session_items').update(patch).eq('id', itemId);
    fail(error);
}

export async function updateItems(ids: number[], patch: Partial<Omit<SessionItem, 'id' | 'session_id'>>): Promise<void> {
    if (ids.length === 0) return;
    const { error } = await db.from('tg_session_items').update(patch).in('id', ids);
    fail(error);
}
