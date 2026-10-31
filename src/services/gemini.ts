import { GoogleGenAI, Type } from '@google/genai';
import { config } from '../config';
import { FoodItem, sanitizeItem, sanitizeItems } from '../lib/nutrition';

const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });

const TIMEOUT_MS = 45_000;

/** Flash models "think" by default, which adds many seconds to simple parsing; turn it off. */
const fast = /flash/i.test(config.geminiModel) ? { thinkingConfig: { thinkingBudget: 0 } } : {};

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        try {
            return await Promise.race([
                fn(),
                new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Gemini request timed out')), TIMEOUT_MS)),
            ]);
        } catch (err) {
            const msg = String((err as Error)?.message ?? err);
            const transient = /503|429|UNAVAILABLE|overloaded|RESOURCE_EXHAUSTED/i.test(msg);
            if (attempt >= 2 || !transient) throw err;
            await new Promise(r => setTimeout(r, 1500));
        }
    }
}

const foodItemSchema = {
    type: Type.OBJECT,
    properties: {
        dish: { type: Type.STRING },
        qty: { type: Type.NUMBER },
        unit: { type: Type.STRING },
        kcal: { type: Type.NUMBER },
        protein_g: { type: Type.NUMBER },
        carbs_g: { type: Type.NUMBER },
        fat_g: { type: Type.NUMBER },
    },
    required: ['dish', 'qty', 'unit', 'kcal', 'protein_g', 'carbs_g', 'fat_g'],
};

const ITEM_RULES = `For each distinct food item give: "dish" (name only, no quantity), "qty" (number of units), "unit" (e.g. "pieces", "bowl", "cup", "g", "serving"), and the TOTAL kcal, protein_g, carbs_g and fat_g for that quantity. Use typical Indian portion sizes when the food is Indian.`;

async function generateJson(contents: unknown, schema: unknown): Promise<any> {
    const res = await withRetry(() =>
        ai.models.generateContent({
            model: config.geminiModel,
            contents: contents as any,
            config: { responseMimeType: 'application/json', responseSchema: schema as any, temperature: 0.2, ...fast },
        }),
    );
    try {
        return JSON.parse(res.text ?? 'null');
    } catch {
        throw new Error('Gemini returned invalid JSON');
    }
}

export type PhotoKind = 'food' | 'body_scan';

export interface BodyScan {
    weight_kg: number | null;
    skeletal_muscle_kg: number | null;
    body_fat_pct: number | null;
    height_cm: number | null;
}

export type PhotoAnalysis =
    | { type: 'food'; items: FoodItem[] }
    | { type: 'body_scan'; body: BodyScan }
    | { type: 'unclear' };

const nullableNumber = { type: Type.NUMBER, nullable: true };

export async function analyzePhoto(image: Buffer, mimeType: string, hint?: string, forced?: PhotoKind): Promise<PhotoAnalysis> {
    const forcedLine = forced ? `The user says this image is a ${forced === 'food' ? 'meal / food' : 'body-composition scale or weighing-scale display'}; classify it that way.` : '';
    const hintLine = hint ? `The user's caption: "${hint.slice(0, 200)}".` : '';

    const prompt = `Classify the image as "food" (a meal, dish or drink), "body_scan" (a screen or printout of a body-composition analyser such as InBody, or a weighing-scale display), or "unclear".
${forcedLine} ${hintLine}
If "food": list every distinct item separately in "items". ${ITEM_RULES}
If "body_scan": fill "body" by reading the values exactly as displayed: weight in kg, skeletal muscle mass in kg, percent body fat, and height in cm. Use null for anything that is not clearly legible. Never guess, infer or calculate a value.`;

    const schema = {
        type: Type.OBJECT,
        properties: {
            image_type: { type: Type.STRING, enum: ['food', 'body_scan', 'unclear'] },
            items: { type: Type.ARRAY, items: foodItemSchema },
            body: {
                type: Type.OBJECT,
                nullable: true,
                properties: {
                    weight_kg: nullableNumber,
                    skeletal_muscle_kg: nullableNumber,
                    body_fat_pct: nullableNumber,
                    height_cm: nullableNumber,
                },
            },
        },
        required: ['image_type'],
    };

    const json = await generateJson(
        [{ role: 'user', parts: [{ inlineData: { data: image.toString('base64'), mimeType } }, { text: prompt }] }],
        schema,
    );

    const kind = forced ?? json?.image_type;
    if (kind === 'food') return { type: 'food', items: sanitizeItems(json?.items) };
    if (kind === 'body_scan') {
        const b = json?.body ?? {};
        const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
        return {
            type: 'body_scan',
            body: {
                weight_kg: n(b.weight_kg),
                skeletal_muscle_kg: n(b.skeletal_muscle_kg),
                body_fat_pct: n(b.body_fat_pct),
                height_cm: n(b.height_cm),
            },
        };
    }
    return { type: 'unclear' };
}

export type TextIntent = 'log_food' | 'question' | 'other';

/** Classifies a free-text message and, when it logs food, estimates the items. */
export async function parseTextMessage(text: string, forceFood = false): Promise<{ intent: TextIntent; items: FoodItem[] }> {
    const prompt = `Classify the user's message to a calorie-tracking bot.
- "log_food": the user says they ate/drank something or explicitly asks to log it (e.g. "ate 2 dosa and chutney", "log a coffee").${forceFood ? ' The user is describing food to add, so treat it as log_food.' : ''}
- "question": a question or request for advice/summary (including "how many calories in a banana?" - asking is NOT logging).
- "other": anything else.
Only for "log_food" fill "items". ${ITEM_RULES}

Message: "${text.slice(0, 500)}"`;

    const schema = {
        type: Type.OBJECT,
        properties: {
            intent: { type: Type.STRING, enum: ['log_food', 'question', 'other'] },
            items: { type: Type.ARRAY, items: foodItemSchema },
        },
        required: ['intent'],
    };

    const json = await generateJson(prompt, schema);
    const intent: TextIntent = forceFood ? 'log_food' : json?.intent === 'log_food' || json?.intent === 'question' ? json.intent : 'other';
    return { intent, items: intent === 'log_food' ? sanitizeItems(json?.items) : [] };
}

/** Re-estimates one item for a new amount typed by the user (e.g. "1/2 bowl"). */
export async function reestimateItem(item: FoodItem, amountText: string): Promise<FoodItem | null> {
    const prompt = `The food item "${item.dish}" was logged as ${item.qty} ${item.unit} (${item.kcal} kcal). The user now says the amount is: "${amountText.slice(0, 100)}".
Return that single item with the new "qty" and "unit" and the TOTAL kcal, protein_g, carbs_g and fat_g for the new amount.`;
    const json = await generateJson(prompt, foodItemSchema);
    return sanitizeItem({ ...json, dish: item.dish });
}

async function generateText(prompt: string): Promise<string> {
    const res = await withRetry(() => ai.models.generateContent({ model: config.geminiModel, contents: prompt, config: { ...fast } }));
    return (res.text ?? '').trim();
}

export async function answerQuestion(question: string, context: string): Promise<string> {
    const prompt = `You are a supportive, concise Telegram nutrition coach.
STRICT GROUNDING: the ONLY source of truth about the user's numbers is the data below. Never invent or estimate their totals, weights or trends; if the data does not contain it, say you don't have it.
Reply in plain text with no markdown or HTML, at most 3 short sentences, a couple of emojis at most.

DATA:
${context}

User: "${question.slice(0, 500)}"`;
    return (await generateText(prompt)) || "I'm having trouble thinking of a reply right now.";
}

export async function suggestMeal(remainingKcal: number, mealsToday: string): Promise<string> {
    const prompt = `Suggest one specific meal or snack (with rough kcal) for someone with ${Math.max(0, remainingKcal)} kcal left today.
Meals already eaten today:
${mealsToday}
Reply in plain text, no markdown, 1-2 short sentences, one emoji.`;
    return (await generateText(prompt)) || 'I could not come up with a suggestion right now.';
}
