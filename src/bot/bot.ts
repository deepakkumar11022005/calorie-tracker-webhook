import { Bot } from 'grammy';
import { config } from '../config';
import { getOrCreateUser, setAwaiting } from '../services/users';
import { handleCallback } from './callbacks';
import { cmdStart, cmdToday, cmdTrend } from './commands';
import { handlePhoto } from './photo';
import { handleText } from './text';
import type { BotContext } from './types';
import { cmdWeight } from './weight';

const SEEN_LIMIT = 2000;

export function createBot(): Bot<BotContext> {
    const bot = new Bot<BotContext>(config.telegramToken);

    // Telegram re-sends an update when it doesn't get a 2xx in time; drop repeats.
    const seen = new Set<number>();
    bot.use(async (ctx, next) => {
        const id = ctx.update.update_id;
        if (seen.has(id)) return;
        seen.add(id);
        if (seen.size > SEEN_LIMIT) seen.delete(seen.values().next().value as number);
        await next();
    });

    // Personal bot: only allow-listed private chats get any response.
    bot.use(async (ctx, next) => {
        const chatId = ctx.chat?.id ?? ctx.from?.id;
        if (!chatId || ctx.chat?.type !== 'private' || !config.allowedChatIds.includes(chatId)) {
            console.warn(`Ignoring update from chat ${chatId ?? 'unknown'}`);
            return;
        }
        await next();
    });

    // One update at a time per chat, so rapid taps cannot race each other.
    const tails = new Map<number, Promise<void>>();
    bot.use(async (ctx, next) => {
        const id = ctx.chat?.id ?? (ctx.from?.id as number);
        const tail = tails.get(id) ?? Promise.resolve();
        let release!: () => void;
        const mine = new Promise<void>(resolve => (release = resolve));
        const chain = tail.then(() => mine);
        tails.set(id, chain);
        await tail;
        try {
            await next();
        } finally {
            release();
            if (tails.get(id) === chain) tails.delete(id);
        }
    });

    // Load the user; any slash command abandons a pending prompt.
    bot.use(async (ctx, next) => {
        const chatId = (ctx.chat?.id ?? ctx.from?.id) as number;
        const { user, created } = await getOrCreateUser(chatId);
        ctx.user = user;
        if (ctx.message?.text?.startsWith('/')) await setAwaiting(user, null);
        (ctx as BotContext & { created?: boolean }).created = created;
        await next();
    });

    bot.command('start', ctx => cmdStart(ctx, (ctx as BotContext & { created?: boolean }).created === true));
    bot.command('today', cmdToday);
    bot.command('weight', cmdWeight);
    bot.command('trend', cmdTrend);

    bot.on('message:photo', handlePhoto);
    bot.on('message:document', async ctx => {
        if (ctx.message.document.mime_type?.startsWith('image/')) await handlePhoto(ctx);
        else await ctx.reply('Please send a photo (a meal or an InBody screen).');
    });
    bot.on('message:text', handleText);
    bot.on('callback_query:data', handleCallback);

    bot.catch(async err => {
        console.error('Unhandled bot error:', err.error);
        await err.ctx.reply('⚠️ Something went wrong. Please try again.').catch(() => {});
    });

    return bot;
}

export const BOT_COMMANDS = [
    { command: 'today', description: "Today's summary" },
    { command: 'weight', description: 'Log your weight (or send an InBody photo)' },
    { command: 'trend', description: 'Week / month / 3-month trends' },
    { command: 'start', description: 'Settings and help' },
];
