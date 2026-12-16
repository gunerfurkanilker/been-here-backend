export const DEFAULT_GEMINI_AI_OVERVIEW_MODEL = 'gemini-3.5-flash-lite';

export const AI_OVERVIEW_MAX_SOURCES = 4;

/** Wikipedia kaynaklı özetlerde ai_overview_translations[lang].model alanına yazılan değer. */
export const WIKIPEDIA_OVERVIEW_MODEL = 'wikipedia';
/** Wikipedia'da karşılığı bulunamayan mekan+dil için tekrar denemeden önce beklenecek süre. */
/** en.wikipedia özeti LibreTranslate ile istek diline çevrildiğinde model alanına yazılan değer. */
export const WIKIPEDIA_TRANSLATED_OVERVIEW_MODEL = 'wikipedia+libretranslate';
/** Çevrilemeyen yedek dil özetinin bellekte tutulma süresi (DB'ye yazılmaz). */
export const UNTRANSLATED_SUMMARY_TTL_MS = 60 * 60 * 1000;
export const WIKIPEDIA_MISS_TTL_MS = 6 * 60 * 60 * 1000;

export const AI_OVERVIEW_JSON_SCHEMA: Record<string, unknown> = {
    type: 'object',
    properties: {
        summary: {
            type: 'string',
            description:
                '1-2 concise, accurate, grounded sentences summarizing what the place is for travelers.',
        },
        section_title: {
            type: 'string',
            description:
                'Short contextual section title combining the place and city (e.g. "Viyana\'daki Neue Burg").',
        },
        bullets: {
            type: 'array',
            minItems: 2,
            maxItems: 3,
            items: {
                type: 'object',
                properties: {
                    title: {
                        type: 'string',
                        description: 'Short bullet heading (2-4 words).',
                    },
                    text: {
                        type: 'string',
                        description:
                            '1-2 concise, factual sentences explaining this highlight.',
                    },
                },
                required: ['title', 'text'],
            },
        },
    },
    required: ['summary', 'section_title', 'bullets'],
};

export const PLACE_NAME_STOPWORDS = new Set<string>([
    'antik',
    'kenti',
    'kent',
    'oren',
    'yeri',
    'yer',
    'arkeolojik',
    'alani',
    'alan',
    'muzesi',
    'muze',
    'tarihi',
    'turistik',
    'bolgesi',
    'bolge',
    'merkezi',
    'merkez',
    'ancient',
    'city',
    'ruins',
    'archaeological',
    'site',
    'museum',
    'historical',
    'landmark',
    'area',
    'center',
    'the',
    'of',
    've',
    'and',
]);
