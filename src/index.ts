import { createApp } from './app';
import { BOT_COMMANDS, createBot } from './bot/bot';
import { config } from './config';

async function main(): Promise<void> {
    const bot = createBot();
    await bot.init();
    await bot.api.setMyCommands(BOT_COMMANDS);

    if (config.usePolling) {
        await bot.api.deleteWebhook();
        console.log(`Long polling as @${bot.botInfo.username}`);
        await bot.start({ allowed_updates: ['message', 'callback_query'] });
        return;
    }

    const app = createApp(bot);
    app.listen(config.port, async () => {
        console.log(`Server is running on port ${config.port}`);
        if (config.publicUrl) {
            try {
                await bot.api.setWebhook(`${config.publicUrl}/telegram`, {
                    secret_token: config.webhookSecret,
                    allowed_updates: ['message', 'callback_query'],
                });
                console.log(`Webhook set to ${config.publicUrl}/telegram`);
            } catch (err) {
                console.error('Failed to set the Telegram webhook:', err);
            }
        } else {
            console.warn('PUBLIC_URL is not set: register the webhook yourself or use USE_POLLING=true');
        }
    });
}

main().catch(err => {
    console.error('Failed to start:', err);
    process.exit(1);
});
