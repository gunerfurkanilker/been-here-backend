/**
 * Keşif Destesi (Discovery Deck) kategori filtresi.
 *
 * Stitch "Discovery Deck — Flip-to-Detail" tasarımındaki 8 kategori. OSM
 * aktarımı mekanın etiketlerinden kategorileri `places.deck_categories`
 * kolonuna yazar (bkz. `osm-place-categories.constants.ts`). Bir mekan birden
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
