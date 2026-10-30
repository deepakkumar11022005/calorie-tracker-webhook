import { createClient } from '@supabase/supabase-js';
import { config } from '../config';

export const db = createClient(config.supabaseUrl, config.supabaseKey, { auth: { persistSession: false } });

const REQUIRED_TABLES = ['tg_users', 'tg_log_sessions', 'tg_session_items', 'tg_meals', 'tg_weight_logs', 'tg_pending_weights'];

/** Fails fast at startup with an actionable message instead of on the first user message. */
export async function checkDatabase(): Promise<void> {
    for (const table of REQUIRED_TABLES) {
        const { error } = await db.from(table).select('*', { head: true, count: 'exact' }).limit(1);
        if (error) {
            throw new Error(
                `Database check failed on "${table}": ${error.message}. ` +
                    'Run the Telegram section of schema.sql in the Supabase SQL editor, and make sure SUPABASE_KEY is the service-role key.',
            );
        }
    }
}

/** Supabase returns up to 1000 rows per request; this walks every page. */
export async function pageAll<T>(
    make: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
): Promise<T[]> {
    const out: T[] = [];
    const size = 1000;
    for (let from = 0; ; from += size) {
        const { data, error } = await make(from, from + size - 1);
        if (error) throw new Error(error.message);
        const rows = (data ?? []) as T[];
        out.push(...rows);
        if (rows.length < size) break;
    }
    return out;
}
