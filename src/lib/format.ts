/** Escape text for Telegram's HTML parse mode. */
export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const cap = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);

export const fmtInt = (n: number): string => Math.round(n).toLocaleString('en-US');

export const round1 = (n: number): number => Math.round(n * 10) / 10;
export const round2 = (n: number): number => Math.round(n * 100) / 100;

/** 8.0 -> "8", 8.25 -> "8.25". */
export const fmtNum = (n: number): string => (Number.isInteger(n) ? String(n) : String(round2(n)));

export function bar(pct: number, width = 10): string {
    const filled = Math.max(0, Math.min(width, Math.round((pct / 100) * width)));
    return '▓'.repeat(filled) + '░'.repeat(width - filled);
}
