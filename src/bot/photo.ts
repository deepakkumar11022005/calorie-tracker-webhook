import { analyzeLeftoverPhoto, analyzePhoto, PhotoKind } from '../services/gemini';
import { addItems, getSession, isExpired } from '../services/sessions';
import { allowAiCall, downloadTelegramFile } from '../services/telegramFiles';
import { setAwaiting } from '../services/users';
import { createCard, moveCardToBottom } from './card';
import type { BotContext } from './types';
import { safeEdit } from './util';
import { showBodyScan } from './weight';

const BODY_HINT = /weight|inbody|body|scale|scan/i;
const FOOD_HINT = /meal|food|lunch|dinner|breakfast|snack|eat/i;

export async function handlePhoto(ctx: BotContext): Promise<void> {
    const msg = ctx.message;
    if (!msg) return;
    const user = ctx.user;

    let fileId: string | undefined;
    let mime = 'image/jpeg';
    if (msg.photo?.length) {
        fileId = msg.photo[msg.photo.length - 1].file_id;
    } else if (msg.document?.mime_type?.startsWith('image/')) {
        fileId = msg.document.file_id;
        mime = msg.document.mime_type;
    }
    if (!fileId) {
        await ctx.reply('Please send a photo (a meal or an InBody screen).');
        return;
    }
    if (!allowAiCall(user.chat_id)) {
        await ctx.reply("You're sending a lot of requests. Please try again in a bit.");
        return;
    }

    const placeholder = await ctx.reply('🔍 Analyzing…');
    const placeholderId = placeholder.message_id;

    try {
        const image = await downloadTelegramFile(ctx.api, fileId);
        const caption = msg.caption?.trim();
        const aw = user.awaiting;

        if (aw?.type === 'leftover') {
            const items = await analyzeLeftoverPhoto(image, mime, caption);
            await setAwaiting(user, null);
            if (items.length === 0) {
                await safeEdit(ctx.api, user.chat_id, placeholderId, "I couldn't spot any leftover food. The plate looks clean!");
                return;
            }
            await createCard(ctx, items, 'leftover', placeholderId);
            return;
        }

        let forced: PhotoKind | undefined;
        if (aw?.type === 'add_item') forced = 'food';
        else if (caption && BODY_HINT.test(caption)) forced = 'body_scan';
        else if (caption && FOOD_HINT.test(caption)) forced = 'food';

        const result = await analyzePhoto(image, mime, caption, forced);

        if (result.type === 'food') {
            if (result.items.length === 0) {
                await safeEdit(ctx.api, user.chat_id, placeholderId, "I couldn't spot any food in that photo. Try another one!");
                return;
            }
            if (aw?.type === 'add_item') {
                const session = await getSession(aw.sessionId, user.chat_id);
                if (session && session.status === 'open' && !isExpired(session) && session.message_id) {
                    await addItems(session.id, result.items);
                    await setAwaiting(user, null);
                    await moveCardToBottom(ctx, session);
                    await ctx.api.deleteMessage(user.chat_id, placeholderId).catch(() => {});
                    return;
                }
                await setAwaiting(user, null);
            }
            await createCard(ctx, result.items, 'photo', placeholderId);
            return;
        }

        if (result.type === 'body_scan') {
            await showBodyScan(ctx, result.body, placeholderId);
            return;
        }

        await safeEdit(
            ctx.api,
            user.chat_id,
            placeholderId,
            "🤔 I couldn't tell if that's a meal or a body scan. Send it again with the caption <b>meal</b> or <b>weight</b>.",
        );
    } catch (err) {
        console.error('Photo handling failed:', err);
        await safeEdit(ctx.api, user.chat_id, placeholderId, "⚠️ I couldn't analyse that photo. Please try again.").catch(() => {});
    }
}
