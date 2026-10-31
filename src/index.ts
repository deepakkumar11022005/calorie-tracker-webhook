import { createApp } from './app';
import { BOT_COMMANDS, createBot } from './bot/bot';
import { config } from './config';
import { checkDatabase } from './services/supabase';

async function main(): Promise<void> {
    const bot = createBot();

    let markReady!: () => void;
    let markFailed!: (err: unknown) => void;
    const ready = new Promise<void>((resolve, reject) => {
        markReady = resolve;
        markFailed = reject;
    });
    ready.catch(() => {}); // reported below; avoids an unhandled-rejection warning

    // Listen first: hosts check that the port is open soon after start, and on a
    // sleeping free-tier instance the first Telegram update is what wakes it up.
    // Updates received while the bot is still starting wait for `ready`.
    const app = createApp(bot, ready);
    const server = app.listen(config.port, () => console.log(`Server is running on port ${config.port}`));

    try {
        await checkDatabase();
        await bot.init();
        await bot.api.setMyCommands(BOT_COMMANDS);
        markReady();
        console.log(`Bot @${bot.botInfo.username} ready`);
    } catch (err) {
        markFailed(err);
        throw err;
    }

    if (config.usePolling) {
        await bot.api.deleteWebhook();
        console.log('Receiving updates by long polling');
        bot.start({ allowed_updates: ['message', 'callback_query'] }).catch(err => {
            console.error('Polling stopped:', err);
            process.exit(1);
        });
    } else if (config.publicUrl) {
        await bot.api.setWebhook(`${config.publicUrl}/telegram`, {
            secret_token: config.webhookSecret,
            allowed_updates: ['message', 'callback_query'],
        });
        console.log(`Webhook set to ${config.publicUrl}/telegram`);
    } else {
        console.warn('No public URL found: set PUBLIC_URL, or USE_POLLING=true. The bot will not receive messages yet.');
    }

    // Platforms send SIGTERM on redeploy or scale-down; finish in-flight requests, then exit.
    const shutdown = (signal: string) => {
        console.log(`${signal} received, shutting down`);
        if (config.usePolling) void bot.stop();
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 10_000).unref();
    };
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch(err => {
    console.error('Failed to start:', err instanceof Error ? err.message : err);
    process.exit(1);
});
