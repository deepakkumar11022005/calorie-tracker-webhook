import { createClient } from '@supabase/supabase-js';
import { config } from '../config';

export const db = createClient(config.supabaseUrl, config.supabaseKey, { auth: { persistSession: false } });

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
