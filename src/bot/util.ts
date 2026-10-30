import { Api, InlineKeyboard } from 'grammy';

/** Edits a message in place; an identical edit ("message is not modified") is not an error. */
export async function safeEdit(api: Api, chatId: number, messageId: number, text: string, kb?: InlineKeyboard): Promise<void> {
    try {
        await api.editMessageText(chatId, messageId, text, { parse_mode: 'HTML', reply_markup: kb ?? new InlineKeyboard() });
    } catch (err) {
        const e = err as { description?: string; message?: string };
        if (/message is not modified/i.test(String(e.description ?? e.message))) return;
        throw err;
    }
}

export const cancelKb = (): InlineKeyboard => new InlineKeyboard().text('✖ Cancel', 'cx');

export const truncate = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
