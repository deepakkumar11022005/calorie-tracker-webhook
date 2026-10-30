import { renderSettings } from './settings';
import { renderToday } from './today';
import { renderTrend } from './trend';
import type { BotContext } from './types';

export async function cmdStart(ctx: BotContext, created: boolean): Promise<void> {
    const { text, kb } = renderSettings(ctx.user);
    const intro = [
        created ? '👋 <b>Welcome to your calorie tracker!</b>' : '👋 <b>Calorie tracker</b>',
        '',
        '📸 Send a photo of your food (or type what you ate) and I\'ll log it.',
        '',
        '/today — today\'s summary',
        '/weight <code>98.4</code> — log your weight (or send an InBody photo)',
        '/trend — week, month and 3-month trends',
        '',
    ].join('\n');
    await ctx.reply(`${intro}${text}`, { parse_mode: 'HTML', reply_markup: kb });
}

export async function cmdToday(ctx: BotContext): Promise<void> {
    const { text, kb } = await renderToday(ctx.user);
    await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
}

export async function cmdTrend(ctx: BotContext): Promise<void> {
    const { text, kb } = await renderTrend(ctx.user, 'w', 0);
    await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
}
