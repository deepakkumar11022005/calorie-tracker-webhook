import { createApp } from './app';
import { BOT_COMMANDS, createBot } from './bot/bot';
import { config } from './config';
import { checkDatabase } from './services/supabase';

async function main(): Promise<void> {
    await checkDatabase();

    const bot = createBot();
    await bot.init();
    await bot.api.setMyCommands(BOT_COMMANDS);
    console.log(`Bot @${bot.botInfo.username} ready`);

    // The HTTP server always runs: it serves /health for the hosting platform
    // and, in webhook mode, receives Telegram's updates on POST /telegram.
    const app = createApp(bot);
    const server = app.listen(config.port, () => console.log(`Server is running on port ${config.port}`));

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

    // Platforms send SIGTERM on redeploy; finish in-flight requests, then exit.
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
