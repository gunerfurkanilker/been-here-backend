import { UiCategory } from '../enums';
import { DeckCategory } from './deck-categories.constants';

/**
 * OpenStreetMap etiketlerinden uygulama kategorilerine eşleme.
 *
 * İlk sürümde alınan gruplar (1–10): müze ve sanat, tarih ve miras, inanç
 * yapıları, manzara ve doğa, park ve bahçe, gezi ve eğlence, kafe ve tatlı,
 * restoran, gece hayatı, çarşı ve pazar. Konaklama, spor ve spa sonraya bırakıldı.
 *
 * Popülerlik (2026-12-16): yalnızca Wikidata öğesi olan mekanlar alınır ve
 * öğenin Wikipedia/Wikimedia bağlantı (sitelinks) sayısı türün eşiğini
 * (`minSitelinks`) geçmelidir: müze/antik kent/kale gibi güçlü türlerde 1,
 * çoğu türde 2, sayıca çok olan cami/park/anıt/kaynakta 3. Fast food, fırın,
 * kahveci, hediyelik, kitapçı ve AVM hiç alınmaz.
 *
 * Aktarım bu tabloyla (1) `osmium tags-filter` ifadelerini üretir, (2) her OSM
 * elemanı için deste kategorilerini, UI kategorisini, okunabilir etiketi ve
 * tahmini ziyaret süresini belirler. Eşleşmeyen veya küratörlük kuralına
 * takılan elemanlar hiç alınmaz.
 */

export type OsmTags = Readonly<Record<string, string>>;

interface OsmCategoryRule {
    key: string;
    values: readonly string[];
    deck: DeckCategory | null;
    ui: UiCategory;
    label: string | ((tags: OsmTags) => string);
    durationMinutes: number;
    /** Mekanın alınması için Wikidata öğesinin en az kaç sitelink'i olmalı. */
    minSitelinks: number;
    /** Ek küratörlük koşulu: false dönerse eleman bu kurala uymaz. */
    accept?: (tags: OsmTags) => boolean;
}

/** Geçerli Wikidata öğe kimliği (`Q123`); yoksa `null`. */
export function resolveWikidataId(tags: OsmTags): string | null {
    const value = tags.wikidata?.trim();
    return value && /^Q\d+$/.test(value) ? value : null;
}

const WORSHIP_LABELS: Record<string, string> = {
    muslim: 'Cami',
    christian: 'Kilise',
    jewish: 'Sinagog',
    buddhist: 'Budist Tapınağı',
    hindu: 'Hindu Tapınağı',
};

const worshipLabel = (tags: OsmTags): string => {
    if (tags.building === 'mosque') return 'Cami';
    if (tags.building === 'church' || tags.building === 'cathedral')
        return 'Kilise';
    return WORSHIP_LABELS[tags.religion ?? ''] ?? 'İbadethane';
};

const CUISINE_LABELS: ReadonlyArray<[string, string]> = [
    ['kebab', 'Kebapçı'],
    ['seafood', 'Balık Restoranı'],
    ['fish', 'Balık Restoranı'],
    ['pizza', 'Pizzacı'],
    ['burger', 'Burgerci'],
    ['meyhane', 'Meyhane'],
    ['turkish', 'Türk Mutfağı'],
    ['italian', 'İtalyan Mutfağı'],
    ['sushi', 'Suşi'],
    ['japanese', 'Japon Mutfağı'],
    ['chinese', 'Çin Mutfağı'],
    ['steak_house', 'Et Restoranı'],
    ['vegan', 'Vegan'],
    ['vegetarian', 'Vejetaryen'],
];

const restaurantLabel = (tags: OsmTags): string => {
    const cuisines = (tags.cuisine ?? '')
        .split(';')
        .map((c) => c.trim().toLowerCase());
    for (const [cuisine, label] of CUISINE_LABELS) {
        if (cuisines.includes(cuisine)) return label;
    }
    return 'Restoran';
};

const EXCLUDED_MEMORIAL_TYPES = new Set([
    'plaque',
    'blue_plaque',
    'stolperstein',
    'ghost_bike',
    'bench',
]);

/** Sıra önemlidir: ilk eşleşen kural mekanın etiketini ve süresini belirler. */
export const OSM_CATEGORY_RULES: readonly OsmCategoryRule[] = [
    // 1. Müze ve sanat
    {
        key: 'tourism',
        values: ['museum'],
        deck: DeckCategory.MUSEUM_ART,
        ui: UiCategory.DESTINATION,
        label: 'Müze',
        minSitelinks: 1,
        durationMinutes: 120,
    },
    {
        key: 'tourism',
        values: ['gallery'],
        deck: DeckCategory.MUSEUM_ART,
        ui: UiCategory.DESTINATION,
        label: 'Sanat Galerisi',
        minSitelinks: 2,
        durationMinutes: 60,
    },
    {
        key: 'amenity',
        values: ['arts_centre'],
        deck: DeckCategory.MUSEUM_ART,
        ui: UiCategory.ACTIVITY,
        label: 'Sanat Merkezi',
        minSitelinks: 2,
        durationMinutes: 90,
    },
    {
        key: 'amenity',
        values: ['theatre'],
        deck: DeckCategory.MUSEUM_ART,
        ui: UiCategory.ACTIVITY,
        label: 'Tiyatro',
        minSitelinks: 2,
        durationMinutes: 150,
    },
    {
        key: 'amenity',
        values: ['cinema'],
        deck: DeckCategory.MUSEUM_ART,
        ui: UiCategory.ACTIVITY,
        label: 'Sinema',
        minSitelinks: 3,
        durationMinutes: 150,
    },
    // 2. Tarih ve miras
    {
        key: 'historic',
        values: ['archaeological_site'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Antik Kent & Ören Yeri',
        minSitelinks: 1,
        durationMinutes: 120,
    },
    {
        key: 'historic',
        values: ['castle'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: (tags) =>
            ['palace', 'stately', 'manor'].includes(tags.castle_type ?? '')
                ? 'Saray & Köşk'
                : 'Kale',
        minSitelinks: 1,
        durationMinutes: 90,
    },
    {
        key: 'historic',
        values: ['fort'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Kale & Tabya',
        minSitelinks: 1,
        durationMinutes: 60,
    },
    {
        key: 'historic',
        values: ['ruins'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Tarihi Kalıntı',
        minSitelinks: 2,
        durationMinutes: 60,
    },
    {
        key: 'historic',
        values: ['ship'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Tarihi Gemi',
        minSitelinks: 2,
        durationMinutes: 45,
    },
    {
        key: 'historic',
        values: ['city_gate'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Tarihi Kapı',
        minSitelinks: 2,
        durationMinutes: 20,
    },
    {
        key: 'historic',
        values: ['monument'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Anıt',
        minSitelinks: 2,
        durationMinutes: 30,
    },
    {
        key: 'historic',
        values: ['memorial'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Anıt & Hatıra',
        minSitelinks: 3,
        durationMinutes: 20,
        accept: (tags) => !EXCLUDED_MEMORIAL_TYPES.has(tags.memorial ?? ''),
    },
    {
        key: 'historic',
        values: ['tomb'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Türbe & Mezar',
        minSitelinks: 2,
        durationMinutes: 20,
    },
    // 3. İnanç yapıları
    {
        key: 'amenity',
        values: ['place_of_worship'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: worshipLabel,
        minSitelinks: 3,
        durationMinutes: 30,
    },
    {
        key: 'building',
        values: ['mosque', 'church', 'cathedral'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: worshipLabel,
        minSitelinks: 3,
        durationMinutes: 30,
    },
    // 4. Manzara ve doğa
    {
        key: 'tourism',
        values: ['viewpoint'],
        deck: DeckCategory.SCENIC,
        ui: UiCategory.DESTINATION,
        label: 'Seyir Noktası',
        minSitelinks: 2,
        durationMinutes: 30,
    },
    {
        key: 'natural',
        values: ['peak', 'volcano'],
        deck: DeckCategory.SCENIC,
        ui: UiCategory.ACTIVITY,
        label: (tags) => (tags.natural === 'volcano' ? 'Volkan' : 'Zirve'),
        minSitelinks: 2,
        durationMinutes: 180,
    },
    {
        key: 'natural',
        values: ['cliff'],
        deck: DeckCategory.SCENIC,
        ui: UiCategory.DESTINATION,
        label: 'Yar & Kayalık',
        minSitelinks: 2,
        durationMinutes: 30,
    },
    {
        key: 'natural',
        values: ['beach'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Plaj',
        minSitelinks: 2,
        durationMinutes: 180,
    },
    {
        key: 'natural',
        values: ['bay'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Koy',
        minSitelinks: 2,
        durationMinutes: 120,
    },
    {
        key: 'natural',
        values: ['waterfall'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Şelale',
        minSitelinks: 1,
        durationMinutes: 60,
    },
    {
        key: 'waterway',
        values: ['waterfall'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Şelale',
        minSitelinks: 1,
        durationMinutes: 60,
    },
    {
        key: 'natural',
        values: ['cave_entrance'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Mağara',
        minSitelinks: 1,
        durationMinutes: 60,
    },
    {
        key: 'natural',
        values: ['hot_spring'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.ACTIVITY,
        label: 'Kaplıca & Termal Kaynak',
        minSitelinks: 1,
        durationMinutes: 120,
    },
    {
        key: 'natural',
        values: ['spring'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Kaynak',
        minSitelinks: 3,
        durationMinutes: 20,
    },
    {
        key: 'boundary',
        values: ['national_park'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Milli Park',
        minSitelinks: 1,
        durationMinutes: 240,
    },
    // 5. Park ve bahçe
    {
        key: 'leisure',
        values: ['nature_reserve'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Tabiat Alanı',
        minSitelinks: 1,
        durationMinutes: 120,
    },
    {
        key: 'leisure',
        values: ['park'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Park',
        minSitelinks: 3,
        durationMinutes: 45,
    },
    {
        key: 'leisure',
        values: ['garden'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: (tags) =>
            tags['garden:type'] === 'botanical' ? 'Botanik Bahçesi' : 'Bahçe',
        minSitelinks: 3,
        durationMinutes: 45,
    },
    {
        key: 'tourism',
        values: ['picnic_site'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.ACTIVITY,
        label: 'Piknik Alanı',
        minSitelinks: 3,
        durationMinutes: 90,
    },
    // 6. Gezi ve eğlence
    {
        key: 'tourism',
        values: ['zoo'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.ACTIVITY,
        label: 'Hayvanat Bahçesi',
        minSitelinks: 1,
        durationMinutes: 180,
    },
    {
        key: 'tourism',
        values: ['aquarium'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.ACTIVITY,
        label: 'Akvaryum',
        minSitelinks: 1,
        durationMinutes: 120,
    },
    {
        key: 'tourism',
        values: ['theme_park'],
        deck: null,
        ui: UiCategory.ACTIVITY,
        label: 'Tema Parkı',
        minSitelinks: 1,
        durationMinutes: 240,
    },
    {
        key: 'leisure',
        values: ['water_park'],
        deck: null,
        ui: UiCategory.ACTIVITY,
        label: 'Su Parkı',
        minSitelinks: 2,
        durationMinutes: 240,
    },
    {
        key: 'leisure',
        values: ['marina'],
        deck: DeckCategory.SCENIC,
        ui: UiCategory.DESTINATION,
        label: 'Marina',
        minSitelinks: 2,
        durationMinutes: 45,
    },
    {
        key: 'tourism',
        values: ['attraction'],
        deck: null,
        ui: UiCategory.DESTINATION,
        label: 'Gezilecek Yer',
        minSitelinks: 2,
        durationMinutes: 60,
    },
    // 7. Kafe ve tatlı
    {
        key: 'amenity',
        values: ['cafe'],
        deck: DeckCategory.CAFE_PASTRY,
        ui: UiCategory.FOOD,
        label: 'Kafe',
        minSitelinks: 2,
        durationMinutes: 45,
    },
    {
        key: 'amenity',
        values: ['ice_cream'],
        deck: DeckCategory.CAFE_PASTRY,
        ui: UiCategory.FOOD,
        label: 'Dondurmacı',
        minSitelinks: 2,
        durationMinutes: 20,
    },
    {
        key: 'shop',
        values: ['pastry', 'confectionery'],
        deck: DeckCategory.CAFE_PASTRY,
        ui: UiCategory.FOOD,
        label: (tags) =>
            tags.shop === 'confectionery' ? 'Tatlıcı & Şekerci' : 'Pastane',
        minSitelinks: 2,
        durationMinutes: 30,
    },
    // 8. Restoran ve yemek
    {
        key: 'amenity',
        values: ['restaurant'],
        deck: DeckCategory.RESTAURANT,
        ui: UiCategory.FOOD,
        label: restaurantLabel,
        minSitelinks: 2,
        durationMinutes: 75,
    },
    // 9. Gece hayatı
    {
        key: 'amenity',
        values: ['nightclub'],
        deck: DeckCategory.NIGHTLIFE,
        ui: UiCategory.ACTIVITY,
        label: 'Gece Kulübü',
        minSitelinks: 2,
        durationMinutes: 180,
    },
    {
        key: 'amenity',
        values: ['bar', 'pub', 'biergarten'],
        deck: DeckCategory.NIGHTLIFE,
        ui: UiCategory.ACTIVITY,
        label: (tags) =>
            tags.amenity === 'pub'
                ? 'Pub'
                : tags.amenity === 'biergarten'
                  ? 'Bira Bahçesi'
                  : 'Bar',
        minSitelinks: 2,
        durationMinutes: 90,
    },
    // 10. Çarşı ve pazar
    {
        key: 'amenity',
        values: ['marketplace'],
        deck: DeckCategory.MARKET,
        ui: UiCategory.ACTIVITY,
        label: 'Pazar & Çarşı',
        minSitelinks: 2,
        durationMinutes: 60,
    },
    {
        key: 'shop',
        values: ['antiques'],
        deck: DeckCategory.MARKET,
        ui: UiCategory.ACTIVITY,
        label: 'Antikacı',
        minSitelinks: 2,
        durationMinutes: 30,
    },
    {
        key: 'shop',
        values: ['craft'],
        deck: DeckCategory.MARKET,
        ui: UiCategory.ACTIVITY,
        label: 'El Sanatları',
        minSitelinks: 2,
        durationMinutes: 30,
    },
];

/**
 * Hiçbir kurala uymayan ama tarihi eser olarak tescilli (`heritage=*`) yapılar
 * için yedek kural. `osmium` süzgecinde de yer alır.
 */
const HERITAGE_FALLBACK_RULE: OsmCategoryRule = {
    key: 'heritage',
    values: [],
    deck: DeckCategory.HISTORIC,
    ui: UiCategory.DESTINATION,
    label: 'Tarihi Yapı',
    minSitelinks: 2,
    durationMinutes: 30,
};

/** Erişimi kapalı (özel mülk vb.) elemanlar hiç alınmaz. */
const EXCLUDED_ACCESS_VALUES = new Set(['private', 'no']);

export interface OsmPlaceClassification {
    deck_categories: DeckCategory[];
    ui_category: UiCategory;
    category_label: string;
    estimated_duration_minutes: number;
    /** İlk eşleşen etiket, örn. "tourism=museum". */
    primary_tag: string;
    wikidata_id: string;
    /** Eşleşen kuralların en düşük sitelink eşiği. */
    min_sitelinks: number;
}

/** Elemanın görünen adı (`name`, yoksa `name:tr`, yoksa `name:en`). */
export function resolveOsmName(tags: OsmTags): string | null {
    for (const key of ['name', 'name:tr', 'name:en']) {
        const value = tags[key]?.trim();
        if (value) return value;
    }
    return null;
}

/**
 * OSM etiketlerini uygulama kategorilerine çevirir. Adsız, erişimi kapalı,
 * Wikidata öğesi olmayan ya da hiçbir kurala uymayan elemanlar için `null`
 * döner (aktarılmaz). Sitelink eşiği (`min_sitelinks`) aktarımda Wikidata'dan
 * çekilen sayıyla karşılaştırılır.
 */
export function classifyOsmPlace(tags: OsmTags): OsmPlaceClassification | null {
    if (!resolveOsmName(tags)) return null;
    const wikidataId = resolveWikidataId(tags);
    if (!wikidataId) return null;
    if (EXCLUDED_ACCESS_VALUES.has((tags.access ?? '').trim().toLowerCase())) {
        return null;
    }

    const matched = OSM_CATEGORY_RULES.filter((rule) => {
        const value = tags[rule.key]?.trim().toLowerCase();
        if (!value || !rule.values.includes(value)) return false;
        return rule.accept ? rule.accept(tags) : true;
    });
    if (matched.length === 0 && tags.heritage?.trim()) {
        matched.push(HERITAGE_FALLBACK_RULE);
    }
    if (matched.length === 0) return null;

    const primary = matched[0];
    const deckCategories = (
        Object.values(DeckCategory) as DeckCategory[]
    ).filter((category) => matched.some((rule) => rule.deck === category));
    // Tescilli tarihi yapılar (örn. tarihi han içindeki kafe) tarih filtresinde de görünür.
    if (
        tags.heritage?.trim() &&
        !deckCategories.includes(DeckCategory.HISTORIC)
    ) {
        deckCategories.push(DeckCategory.HISTORIC);
    }

    return {
        deck_categories: deckCategories,
        ui_category: primary.ui,
        category_label:
            typeof primary.label === 'function'
                ? primary.label(tags)
                : primary.label,
        estimated_duration_minutes: primary.durationMinutes,
        primary_tag: `${primary.key}=${tags[primary.key]?.trim().toLowerCase() ?? ''}`,
        wikidata_id: wikidataId,
        min_sitelinks: Math.min(...matched.map((rule) => rule.minSitelinks)),
    };
}

/**
 * `osmium tags-filter` ifadeleri (nwr = node/way/relation). Süzgeç geniş tutulur;
 * Wikidata, ad ve küratörlük kontrolü `classifyOsmPlace` ile Node tarafında,
 * sitelink eşiği aktarımda yapılır.
 */
export function buildOsmiumTagFilterExpressions(): string[] {
    const byKey = new Map<string, Set<string>>();
    for (const rule of OSM_CATEGORY_RULES) {
        const set = byKey.get(rule.key) ?? new Set<string>();
        rule.values.forEach((v) => set.add(v));
        byKey.set(rule.key, set);
    }
    const expressions = Array.from(byKey.entries()).map(
        ([key, values]) => `nwr/${key}=${Array.from(values).join(',')}`,
    );
    expressions.push(`nwr/${HERITAGE_FALLBACK_RULE.key}`);
    return expressions;
}
