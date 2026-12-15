import { UiCategory } from '../enums';
import { DeckCategory } from './deck-categories.constants';

/**
 * OpenStreetMap etiketlerinden uygulama kategorilerine eşleme.
 *
 * İlk sürümde alınan gruplar (1–10): müze ve sanat, tarih ve miras, inanç
 * yapıları, manzara ve doğa, park ve bahçe, gezi ve eğlence, kafe ve tatlı,
 * restoran, gece hayatı, çarşı ve pazar. Konaklama, spor ve spa sonraya bırakıldı.
 *
 * 2026-12-15 küratörlük: 81 bin mekanın çoğu gezi planı için gürültüydü. Artık
 * güçlü türler (müze, antik kent, plaj...) hariç mekan yalnızca Wikidata/
 * Wikipedia/heritage işaretliyse alınır; fast food, fırın, kahveci, hediyelik,
 * kitapçı ve AVM hiç alınmaz; restoran/kafe/bar yalnızca işaretliyse.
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
    /**
     * Küratörlük: `all` = türün hepsi keşfe değer (müze, antik kent, plaj...);
     * `notable` = yalnızca Wikidata/Wikipedia/tescil (heritage) işaretliler;
     * `notable_or_large` = işaretli ya da alanı büyük (park, bahçe).
     */
    keep: 'all' | 'notable' | 'notable_or_large';
    /** Ek küratörlük koşulu: false dönerse eleman bu kurala uymaz. */
    accept?: (tags: OsmTags) => boolean;
}

const hasAny = (tags: OsmTags, keys: readonly string[]): boolean =>
    keys.some((k) => Boolean(tags[k]?.trim()));

/**
 * Mekanın "keşfe değer" olduğunu gösteren işaret: Wikidata/Wikipedia bağlantısı
 * ya da tescilli tarihi eser etiketi. OSM'de bilinen yer ile sıradan işletme
 * arasındaki farkı gösteren en güvenilir işaret budur.
 */
export const isNotableOsmPlace = (tags: OsmTags): boolean =>
    hasAny(tags, ['wikidata', 'wikipedia', 'heritage']);

/** "Büyük" park/bahçe eşiği: 5 hektar. Semt parkları bunun altında kalır. */
export const LARGE_AREA_THRESHOLD_M2 = 50_000;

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
        keep: 'all',
        durationMinutes: 120,
    },
    {
        key: 'tourism',
        values: ['gallery'],
        deck: DeckCategory.MUSEUM_ART,
        ui: UiCategory.DESTINATION,
        label: 'Sanat Galerisi',
        keep: 'all',
        durationMinutes: 60,
    },
    {
        key: 'amenity',
        values: ['arts_centre'],
        deck: DeckCategory.MUSEUM_ART,
        ui: UiCategory.ACTIVITY,
        label: 'Sanat Merkezi',
        keep: 'notable',
        durationMinutes: 90,
    },
    {
        key: 'amenity',
        values: ['theatre'],
        deck: DeckCategory.MUSEUM_ART,
        ui: UiCategory.ACTIVITY,
        label: 'Tiyatro',
        keep: 'notable',
        durationMinutes: 150,
    },
    {
        key: 'amenity',
        values: ['cinema'],
        deck: DeckCategory.MUSEUM_ART,
        ui: UiCategory.ACTIVITY,
        label: 'Sinema',
        keep: 'notable',
        durationMinutes: 150,
    },
    // 2. Tarih ve miras
    {
        key: 'historic',
        values: ['archaeological_site'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Antik Kent & Ören Yeri',
        keep: 'all',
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
        keep: 'all',
        durationMinutes: 90,
    },
    {
        key: 'historic',
        values: ['fort'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Kale & Tabya',
        keep: 'all',
        durationMinutes: 60,
    },
    {
        key: 'historic',
        values: ['ruins'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Tarihi Kalıntı',
        keep: 'notable',
        durationMinutes: 60,
    },
    {
        key: 'historic',
        values: ['ship'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Tarihi Gemi',
        keep: 'all',
        durationMinutes: 45,
    },
    {
        key: 'historic',
        values: ['city_gate'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Tarihi Kapı',
        keep: 'all',
        durationMinutes: 20,
    },
    {
        key: 'historic',
        values: ['monument'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Anıt',
        keep: 'notable',
        durationMinutes: 30,
    },
    {
        key: 'historic',
        values: ['memorial'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Anıt & Hatıra',
        keep: 'notable',
        durationMinutes: 20,
        accept: (tags) => !EXCLUDED_MEMORIAL_TYPES.has(tags.memorial ?? ''),
    },
    {
        key: 'historic',
        values: ['tomb'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: 'Türbe & Mezar',
        keep: 'notable',
        durationMinutes: 20,
    },
    // 3. İnanç yapıları
    {
        key: 'amenity',
        values: ['place_of_worship'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: worshipLabel,
        keep: 'notable',
        durationMinutes: 30,
    },
    {
        key: 'building',
        values: ['mosque', 'church', 'cathedral'],
        deck: DeckCategory.HISTORIC,
        ui: UiCategory.DESTINATION,
        label: worshipLabel,
        keep: 'notable',
        durationMinutes: 30,
    },
    // 4. Manzara ve doğa
    {
        key: 'tourism',
        values: ['viewpoint'],
        deck: DeckCategory.SCENIC,
        ui: UiCategory.DESTINATION,
        label: 'Seyir Noktası',
        keep: 'all',
        durationMinutes: 30,
    },
    {
        key: 'natural',
        values: ['peak', 'volcano'],
        deck: DeckCategory.SCENIC,
        ui: UiCategory.ACTIVITY,
        label: (tags) => (tags.natural === 'volcano' ? 'Volkan' : 'Zirve'),
        keep: 'notable',
        durationMinutes: 180,
    },
    {
        key: 'natural',
        values: ['cliff'],
        deck: DeckCategory.SCENIC,
        ui: UiCategory.DESTINATION,
        label: 'Yar & Kayalık',
        keep: 'notable',
        durationMinutes: 30,
    },
    {
        key: 'natural',
        values: ['beach'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Plaj',
        keep: 'all',
        durationMinutes: 180,
    },
    {
        key: 'natural',
        values: ['bay'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Koy',
        keep: 'notable',
        durationMinutes: 120,
    },
    {
        key: 'natural',
        values: ['waterfall'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Şelale',
        keep: 'all',
        durationMinutes: 60,
    },
    {
        key: 'waterway',
        values: ['waterfall'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Şelale',
        keep: 'all',
        durationMinutes: 60,
    },
    {
        key: 'natural',
        values: ['cave_entrance'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Mağara',
        keep: 'notable',
        durationMinutes: 60,
    },
    {
        key: 'natural',
        values: ['hot_spring'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.ACTIVITY,
        label: 'Kaplıca & Termal Kaynak',
        keep: 'all',
        durationMinutes: 120,
    },
    {
        key: 'natural',
        values: ['spring'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Kaynak',
        keep: 'notable',
        durationMinutes: 20,
    },
    {
        key: 'boundary',
        values: ['national_park'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Milli Park',
        keep: 'all',
        durationMinutes: 240,
    },
    // 5. Park ve bahçe
    {
        key: 'leisure',
        values: ['nature_reserve'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Tabiat Alanı',
        keep: 'all',
        durationMinutes: 120,
    },
    {
        key: 'leisure',
        values: ['park'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: 'Park',
        keep: 'notable_or_large',
        durationMinutes: 45,
    },
    {
        key: 'leisure',
        values: ['garden'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.DESTINATION,
        label: (tags) =>
            tags['garden:type'] === 'botanical' ? 'Botanik Bahçesi' : 'Bahçe',
        keep: 'notable_or_large',
        durationMinutes: 45,
    },
    {
        key: 'tourism',
        values: ['picnic_site'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.ACTIVITY,
        label: 'Piknik Alanı',
        keep: 'notable',
        durationMinutes: 90,
    },
    // 6. Gezi ve eğlence
    {
        key: 'tourism',
        values: ['zoo'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.ACTIVITY,
        label: 'Hayvanat Bahçesi',
        keep: 'all',
        durationMinutes: 180,
    },
    {
        key: 'tourism',
        values: ['aquarium'],
        deck: DeckCategory.PARK_NATURE,
        ui: UiCategory.ACTIVITY,
        label: 'Akvaryum',
        keep: 'all',
        durationMinutes: 120,
    },
    {
        key: 'tourism',
        values: ['theme_park'],
        deck: null,
        ui: UiCategory.ACTIVITY,
        label: 'Tema Parkı',
        keep: 'all',
        durationMinutes: 240,
    },
    {
        key: 'leisure',
        values: ['water_park'],
        deck: null,
        ui: UiCategory.ACTIVITY,
        label: 'Su Parkı',
        keep: 'all',
        durationMinutes: 240,
    },
    {
        key: 'leisure',
        values: ['marina'],
        deck: DeckCategory.SCENIC,
        ui: UiCategory.DESTINATION,
        label: 'Marina',
        keep: 'notable',
        durationMinutes: 45,
    },
    {
        key: 'tourism',
        values: ['attraction'],
        deck: null,
        ui: UiCategory.DESTINATION,
        label: 'Gezilecek Yer',
        keep: 'all',
        durationMinutes: 60,
    },
    // 7. Kafe ve tatlı
    {
        key: 'amenity',
        values: ['cafe'],
        deck: DeckCategory.CAFE_PASTRY,
        ui: UiCategory.FOOD,
        label: 'Kafe',
        keep: 'notable',
        durationMinutes: 45,
    },
    {
        key: 'amenity',
        values: ['ice_cream'],
        deck: DeckCategory.CAFE_PASTRY,
        ui: UiCategory.FOOD,
        label: 'Dondurmacı',
        keep: 'notable',
        durationMinutes: 20,
    },
    {
        key: 'shop',
        values: ['pastry', 'confectionery'],
        deck: DeckCategory.CAFE_PASTRY,
        ui: UiCategory.FOOD,
        label: (tags) =>
            tags.shop === 'confectionery' ? 'Tatlıcı & Şekerci' : 'Pastane',
        keep: 'notable',
        durationMinutes: 30,
    },
    // 8. Restoran ve yemek
    {
        key: 'amenity',
        values: ['restaurant'],
        deck: DeckCategory.RESTAURANT,
        ui: UiCategory.FOOD,
        label: restaurantLabel,
        keep: 'notable',
        durationMinutes: 75,
    },
    // 9. Gece hayatı
    {
        key: 'amenity',
        values: ['nightclub'],
        deck: DeckCategory.NIGHTLIFE,
        ui: UiCategory.ACTIVITY,
        label: 'Gece Kulübü',
        keep: 'notable',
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
        keep: 'notable',
        durationMinutes: 90,
    },
    // 10. Çarşı ve pazar
    {
        key: 'amenity',
        values: ['marketplace'],
        deck: DeckCategory.MARKET,
        ui: UiCategory.ACTIVITY,
        label: 'Pazar & Çarşı',
        keep: 'notable',
        durationMinutes: 60,
    },
    {
        key: 'shop',
        values: ['antiques'],
        deck: DeckCategory.MARKET,
        ui: UiCategory.ACTIVITY,
        label: 'Antikacı',
        keep: 'notable',
        durationMinutes: 30,
    },
    {
        key: 'shop',
        values: ['craft'],
        deck: DeckCategory.MARKET,
        ui: UiCategory.ACTIVITY,
        label: 'El Sanatları',
        keep: 'notable',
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
    keep: 'all',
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
 * hiçbir kurala uymayan ya da kuralın küratörlük koşulunu (`keep`) sağlamayan
 * elemanlar için `null` döner (aktarılmaz). `areaM2` alan geometrili
 * elemanların yüzölçümüdür (park/bahçe eşiği için).
 */
export function classifyOsmPlace(
    tags: OsmTags,
    context: { areaM2?: number | null } = {},
): OsmPlaceClassification | null {
    if (!resolveOsmName(tags)) return null;
    if (EXCLUDED_ACCESS_VALUES.has((tags.access ?? '').trim().toLowerCase())) {
        return null;
    }

    const notable = isNotableOsmPlace(tags);
    const matched = OSM_CATEGORY_RULES.filter((rule) => {
        const value = tags[rule.key]?.trim().toLowerCase();
        if (!value || !rule.values.includes(value)) return false;
        if (rule.accept && !rule.accept(tags)) return false;
        if (rule.keep === 'all') return true;
        if (notable) return true;
        return (
            rule.keep === 'notable_or_large' &&
            (context.areaM2 ?? 0) >= LARGE_AREA_THRESHOLD_M2
        );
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
    };
}

/**
 * `osmium tags-filter` ifadeleri (nwr = node/way/relation). Süzgeç geniş tutulur;
 * küratörlük (`accept`) ve ad kontrolü `classifyOsmPlace` ile Node tarafında yapılır.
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
