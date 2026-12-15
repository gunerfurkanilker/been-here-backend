/**
 * Keşif Destesi (Discovery Deck) kategori filtresi.
 *
 * Stitch "Discovery Deck — Flip-to-Detail" tasarımındaki 8 kategori, mekanın
 * Google `types` dizisinden türetilir (ayrı bir kolon yok). Bir mekan birden
 * fazla kategoriye girebilir; çoklu seçimde kategoriler VEYA ile birleşir.
 */
export enum DeckCategory {
    MUSEUM_ART = 'MUSEUM_ART',
    CAFE_PASTRY = 'CAFE_PASTRY',
    HISTORIC = 'HISTORIC',
    SCENIC = 'SCENIC',
    PARK_NATURE = 'PARK_NATURE',
    RESTAURANT = 'RESTAURANT',
    MARKET = 'MARKET',
    NIGHTLIFE = 'NIGHTLIFE',
}

interface DeckCategoryMatcher {
    /** Birebir eşleşen Google türleri. */
    types: readonly string[];
    /** Dinamik alt türler için son ekler (örn. `_museum` → `art_museum`). */
    suffixes: readonly string[];
}

export const DECK_CATEGORY_MATCHERS: Readonly<
    Record<DeckCategory, DeckCategoryMatcher>
> = Object.freeze({
    [DeckCategory.MUSEUM_ART]: {
        types: [
            'museum',
            'art_gallery',
            'art_studio',
            'cultural_center',
            'planetarium',
            'sculpture',
        ],
        suffixes: ['_museum'],
    },
    [DeckCategory.CAFE_PASTRY]: {
        types: [
            'cafe',
            'coffee_shop',
            'tea_house',
            'bakery',
            'pastry_shop',
            'patisserie',
            'dessert_shop',
            'dessert_restaurant',
            'ice_cream_shop',
            'gelato_shop',
            'chocolate_shop',
            'confectionery',
        ],
        suffixes: ['_cafe'],
    },
    [DeckCategory.HISTORIC]: {
        types: [
            'historical_landmark',
            'historical_place',
            'cultural_landmark',
            'monument',
            'landmark',
            'archaeological_site',
            'castle',
            'palace',
            'fortress',
            'memorial',
            'statue',
            'fountain',
            'lighthouse',
            'windmill',
            'pagoda',
            'pavilion',
            'mosque',
            'church',
            'cathedral',
            'synagogue',
            'hindu_temple',
            'buddhist_temple',
            'place_of_worship',
            'shrine',
            'monastery',
        ],
        suffixes: ['_temple', '_shrine'],
    },
    [DeckCategory.SCENIC]: {
        types: [
            'observation_deck',
            'scenic_spot',
            'lookout',
            'viewpoint',
            'vista_point',
            'mountain_peak',
            'bridge',
            'ferris_wheel',
            'observation_wheel',
            'cape',
            'fjord',
            'canyon',
            'gorge',
            'glacier',
            'volcano',
        ],
        suffixes: [],
    },
    [DeckCategory.PARK_NATURE]: {
        types: [
            'park',
            'national_park',
            'state_park',
            'garden',
            'botanical_garden',
            'arboretum',
            'nature_preserve',
            'natural_feature',
            'beach',
            'island',
            'peninsula',
            'bay',
            'lagoon',
            'cove',
            'lake',
            'river',
            'waterfall',
            'cave',
            'valley',
            'forest',
            'woods',
            'dune',
            'oasis',
            'hot_spring',
            'geyser',
            'reef',
            'hiking_area',
            'wildlife_park',
            'wildlife_refuge',
            'safari_park',
            'zoo',
            'vineyard',
        ],
        suffixes: ['_beach'],
    },
    [DeckCategory.RESTAURANT]: {
        types: [
            'restaurant',
            'bistro',
            'brasserie',
            'steak_house',
            'kebab_shop',
            'noodle_shop',
        ],
        suffixes: ['_restaurant'],
    },
    [DeckCategory.MARKET]: {
        types: [
            'bazaar',
            'market',
            'flea_market',
            'farmers_market',
            'shopping_mall',
            'gift_shop',
            'souvenir_store',
        ],
        suffixes: [],
    },
    [DeckCategory.NIGHTLIFE]: {
        types: [
            'bar',
            'pub',
            'wine_bar',
            'cocktail_bar',
            'lounge_bar',
            'beer_garden',
            'brewery',
            'night_club',
            'karaoke',
            'comedy_club',
            'live_music_venue',
            'jazz_club',
            'concert_hall',
            'performing_arts_theater',
            'opera_house',
            'philharmonic_hall',
            'amphitheatre',
            'amphitheater',
            'event_venue',
            'casino',
            'stadium',
            'arena',
        ],
        suffixes: ['_bar'],
    },
});

const DECK_CATEGORY_VALUES = new Set<string>(Object.values(DeckCategory));

/**
 * Virgülle ayrılmış kategori listesini (örn. "MUSEUM_ART,RESTAURANT") ayrıştırır.
 * Bilinmeyen değerler sessizce atlanır; sıra korunur, tekrarlar elenir.
 */
export function parseDeckCategories(input?: string | null): DeckCategory[] {
    if (!input) return [];
    const result: DeckCategory[] = [];
    for (const token of input.split(',')) {
        const normalized = token.trim().toUpperCase();
        if (
            DECK_CATEGORY_VALUES.has(normalized) &&
            !result.includes(normalized as DeckCategory)
        ) {
            result.push(normalized as DeckCategory);
        }
    }
    return result;
}

/** Seçili kategorilerin birleşik tür ve son ek listesi (SQL filtresi için). */
export function resolveDeckCategoryMatchers(categories: DeckCategory[]): {
    types: string[];
    suffixes: string[];
} {
    const types = new Set<string>();
    const suffixes = new Set<string>();
    for (const category of categories) {
        const matcher = DECK_CATEGORY_MATCHERS[category];
        matcher.types.forEach((t) => types.add(t));
        matcher.suffixes.forEach((s) => suffixes.add(s));
    }
    return { types: Array.from(types), suffixes: Array.from(suffixes) };
}

/** Bir mekanın Google türleri seçili kategorilerden en az birine uyuyor mu? */
export function matchesDeckCategories(
    googleTypes: readonly unknown[] | null | undefined,
    categories: DeckCategory[],
): boolean {
    if (categories.length === 0) return true;
    const { types, suffixes } = resolveDeckCategoryMatchers(categories);
    const typeSet = new Set(types);
    return (Array.isArray(googleTypes) ? googleTypes : []).some((raw) => {
        if (typeof raw !== 'string') return false;
        const t = raw.trim().toLowerCase();
        return typeSet.has(t) || suffixes.some((s) => t.endsWith(s));
    });
}

/**
 * Mekanın Google türlerinden girdiği deste kategorileri (enum sırasıyla).
 * Mobil arama listesindeki tür hapları bu alanı kullanır.
 */
export function resolvePlaceDeckCategories(
    googleTypes: readonly unknown[] | null | undefined,
): DeckCategory[] {
    return (Object.values(DeckCategory) as DeckCategory[]).filter((category) =>
        matchesDeckCategories(googleTypes, [category]),
    );
}
