import 'dotenv/config';

function required(name: string): string {
    const value = process.env[name]?.trim();
    if (!value) throw new Error(`Missing required environment variable: ${name}`);
    return value;
}

const usePolling = process.env.USE_POLLING === 'true';

/** PUBLIC_URL wins; otherwise use the URL Render or Railway expose to the container. */
function derivePublicUrl(): string {
    const explicit = process.env.PUBLIC_URL?.trim();
    if (explicit) return explicit.replace(/\/$/, '');
    const render = process.env.RENDER_EXTERNAL_URL?.trim();
    if (render) return render.replace(/\/$/, '');
    const railway = process.env.RAILWAY_PUBLIC_DOMAIN?.trim();
    if (railway) return `https://${railway}`;
    return '';
}

const allowedChatIds = required('TELEGRAM_ALLOWED_CHAT_ID')
    .split(',')
    .map(s => Number(s.trim()))
    .filter(n => Number.isFinite(n) && n !== 0);

if (allowedChatIds.length === 0) {
    throw new Error('TELEGRAM_ALLOWED_CHAT_ID must contain at least one numeric chat id');
}

export const config = {
    // Catalyst AppSail injects X_ZOHO_CATALYST_LISTEN_PORT; other hosts use PORT.
    port: Number(process.env.X_ZOHO_CATALYST_LISTEN_PORT) || Number(process.env.PORT) || 3000,
    telegramToken: required('TELEGRAM_BOT_TOKEN'),
    // The webhook secret is only needed when Telegram pushes updates to us.
    webhookSecret: usePolling ? (process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ?? '') : required('TELEGRAM_WEBHOOK_SECRET'),
    allowedChatIds,
    geminiApiKey: required('GEMINI_API_KEY'),
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
    supabaseUrl: required('SUPABASE_URL'),
    supabaseKey: required('SUPABASE_KEY'),
    publicUrl: derivePublicUrl(),
    usePolling,
};
