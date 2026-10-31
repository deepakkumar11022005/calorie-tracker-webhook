import crypto from 'crypto';
import express from 'express';
import type { Bot } from 'grammy';
import { config } from './config';
import type { BotContext } from './bot/types';

function safeEqual(a: string | undefined, b: string): boolean {
    if (!a) return false;
    const ab = Buffer.from(a);
    const bb = Buffer.from(b);
    return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/**
 * `ready` resolves once the bot is initialised. The server starts listening before
 * that (AppSail kills an instance that is not listening within 10 seconds), and a
 * cold start is often triggered by the very first Telegram update, so updates wait
 * for `ready` instead of being dropped.
 */
export function createApp(bot: Bot<BotContext>, ready: Promise<void>) {
    const app = express();
    app.use(express.json({ limit: '1mb' }));

    app.get('/health', (_req, res) => {
        res.status(200).json({ status: 'ok' });
    });

    app.post('/telegram', (req, res) => {
        if (!safeEqual(req.header('x-telegram-bot-api-secret-token'), config.webhookSecret)) {
            res.sendStatus(403);
            return;
        }
        // Acknowledge first; Gemini calls can take longer than Telegram will wait.
        res.sendStatus(200);
        ready.then(() => bot.handleUpdate(req.body)).catch(err => console.error('Update failed:', err));
    });

    return app;
}
