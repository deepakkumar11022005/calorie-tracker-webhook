import type { Api } from 'grammy';
import { config } from '../config';

const MAX_BYTES = 10 * 1024 * 1024;

export async function downloadTelegramFile(api: Api, fileId: string): Promise<Buffer> {
    const file = await api.getFile(fileId);
    if (!file.file_path) throw new Error('Telegram returned no file path');
    if (file.file_size && file.file_size > MAX_BYTES) throw new Error('Image is too large');

    const res = await fetch(`https://api.telegram.org/file/bot${config.telegramToken}/${file.file_path}`);
    if (!res.ok) throw new Error(`Telegram file download failed: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
}

const windows = new Map<number, number[]>();

/** Simple per-chat sliding window to cap Gemini usage. Returns false when over the limit. */
export function allowAiCall(chatId: number, limit = 40, windowMs = 60 * 60 * 1000): boolean {
    const now = Date.now();
    const recent = (windows.get(chatId) ?? []).filter(t => now - t < windowMs);
    if (recent.length >= limit) {
        windows.set(chatId, recent);
        return false;
    }
    recent.push(now);
    windows.set(chatId, recent);
    return true;
}
