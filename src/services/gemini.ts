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
        size: { type: Type.STRING, enum: ['small', 'medium', 'large'] },
        prep_method: { type: Type.STRING },
        kcal: { type: Type.NUMBER },
        protein_g: { type: Type.NUMBER },
        carbs_g: { type: Type.NUMBER },
        fat_g: { type: Type.NUMBER },
    },
    required: ['dish', 'qty', 'unit', 'size', 'prep_method', 'kcal', 'protein_g', 'carbs_g', 'fat_g'],
};

const ITEM_RULES = `For each distinct food item return:
- "dish": name only (no quantity or size words).
- "qty": count of that item.
- "unit": e.g. "pieces", "bowl", "cup", "g", "serving".
- "size": "small", "medium" or "large" — judge from the image or description. A small dosa ≈ 6-7 inches, a large one ≈ 10-12 inches. A small bowl ≈ 150 ml, a large bowl ≈ 400 ml.
- "prep_method": how it was cooked — e.g. "oil roasted", "deep fried", "steamed", "dry roasted", "ghee roasted", "boiled", "raw", "shallow fried", "tandoor". This MUST affect the calorie count.
- "kcal", "protein_g", "carbs_g", "fat_g": TOTAL for that qty × size × prep_method.

CRITICAL calorie adjustment rules:
1. SIZE matters: a large dosa has ~2× the batter of a small one → ~2× the base calories. Scale every item by its actual size, not a fixed "1 dosa = X kcal".
2. OIL/GHEE matters: a crispy oil-roasted dosa adds 80-120 kcal of oil vs a dry-roast dosa. If the food looks oily/shiny/glistening, add oil calories. Deep fried items absorb 15-25% of their weight in oil.
3. PREPARATION matters: poori (deep fried) ≈ 150 kcal vs plain chapati (dry) ≈ 100 kcal. Vada (deep fried) vs idli (steamed) — same base but very different calories.
4. ACCOMPANIMENTS: count visible chutneys, sambar, dal, curry, raita separately. A bowl of sambar ≈ 100-150 kcal, coconut chutney ≈ 50-80 kcal per serving.

Indian food reference ranges (medium size, adjust up/down for large/small):
- Idli (steamed): 40-50 kcal each
- Plain dosa (dry roast): 100-120 kcal | Masala dosa (oil roast): 200-250 kcal | Ghee roast dosa: 250-300 kcal
- Chapati/roti (dry): 90-110 kcal | Paratha (oil/ghee): 200-280 kcal | Poori (deep fried): 140-170 kcal
- Rice (1 cup cooked): 200-220 kcal | Biryani rice (1 cup): 280-350 kcal
- Sambar (1 bowl): 100-150 kcal | Rasam (1 bowl): 50-70 kcal
- Sabzi/curry varies hugely: dry sabzi 80-120 kcal/serving, gravy curry 150-250 kcal/serving
- Vada (deep fried): 130-170 kcal each | Bonda: 150-180 kcal each
These are guidelines — adjust based on what you actually see.`;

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
If "food": list every distinct item separately in "items".

PHOTO ANALYSIS INSTRUCTIONS — look carefully at:
1. SIZE: Compare items to the plate, bowl or hand if visible. Count how many items are present. Estimate if each item is small, medium or large.
2. COOKING METHOD: Look for oil sheen, glistening surface, golden-brown frying, charred marks, crispy edges, puffiness (fried vs steamed vs dry). An oily dosa glistens; a dry-roast one looks matte.
3. THICKNESS & DENSITY: A thick paratha has more flour and ghee than a thin chapati. Stuffed items (aloo paratha, masala dosa) have more calories than plain ones.
4. ACCOMPANIMENTS: Identify every side dish, chutney, sambar, pickle, raita, dal visible on the plate — each is a separate item.
5. QUANTITY: If you see 3 idlis, qty=3. If you see a large heap of rice, estimate in cups.

${ITEM_RULES}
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
Only for "log_food" fill "items".

Pay attention to size and preparation cues in the message: "big dosa" → large, "small cup" → small, "oily paratha" → oil/ghee roasted, "plain roti" → dry, "fried egg" → shallow fried. If no size is mentioned, assume medium. If no method is mentioned, use the most common preparation for that dish.

${ITEM_RULES}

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

/** Analyzes a photo of a plate with leftover food and estimates what remains uneaten. */
export async function analyzeLeftoverPhoto(image: Buffer, mimeType: string, hint?: string): Promise<FoodItem[]> {
    const hintLine = hint ? `The user's caption: "${hint.slice(0, 200)}".` : '';

    const prompt = `The user already logged a meal and could not finish everything. This photo shows the REMAINING food left on the plate.
${hintLine}
Estimate every distinct leftover food item visible. Only list food that is STILL ON THE PLATE — not what was eaten.

LEFTOVER ANALYSIS INSTRUCTIONS:
1. Identify each remaining food item separately.
2. Estimate the REMAINING quantity — e.g. "half a dosa left", "about 1/3 cup rice remaining", "2 idlis untouched".
3. If a plate looks mostly empty with just scraps/smears, estimate very low calories.
4. If the plate is nearly full, most of the original portion remains.
5. Look at bite marks, torn pieces, and empty spots to judge how much was eaten vs left.

${ITEM_RULES}`;

    const schema = {
        type: Type.OBJECT,
        properties: {
            items: { type: Type.ARRAY, items: foodItemSchema },
        },
        required: ['items'],
    };

    const json = await generateJson(
        [{ role: 'user', parts: [{ inlineData: { data: image.toString('base64'), mimeType } }, { text: prompt }] }],
        schema,
    );
    return sanitizeItems(json?.items);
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
