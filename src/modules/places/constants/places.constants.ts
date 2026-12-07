export const PLACE_REFRESH_QUEUE = 'place-refresh';

export const GOOGLE_MAPS_SOLUTION_ID = 'gmp_git_agentskills_v1';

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

export const GOOGLE_PLACES_SEARCH_TEXT_URL =
    'https://places.googleapis.com/v1/places:searchText';

export const GOOGLE_PLACES_SEARCH_FIELD_MASK =
    'places.id,places.displayName,places.location,places.types,places.primaryType,places.primaryTypeDisplayName,places.businessStatus,places.regularOpeningHours,places.utcOffsetMinutes,places.addressComponents,places.formattedAddress,places.shortFormattedAddress,places.rating,places.userRatingCount,places.editorialSummary,places.photos';

export const AUTO_SEED_MAX_TARGETS = 2;

export const AUTO_SEED_ATTEMPT_COOLDOWN_MS = 15 * 60 * 1000;

export const AUTO_SEED_RATE_LIMIT_COOLDOWN_MS = 10 * 60 * 1000;

export const AUTO_SEED_PHOTO_BATCH_SIZE = 8;

export const AUTO_SEED_FATAL_HTTP_STATUSES = new Set<number>([400, 403, 429]);

export const AUTO_SEED_CURATED_CATEGORIES: ReadonlyArray<{
    includedType: string;
    querySuffixTr: string;
    querySuffixEn: string;
}> = [
    {
        includedType: 'tourist_attraction',
        querySuffixTr: 'gezilecek turistik yerler',
        querySuffixEn: 'top tourist attractions',
    },
    {
        includedType: 'historical_landmark',
        querySuffixTr: 'tarihi yerler ve anıtlar',
        querySuffixEn: 'historical landmarks',
    },
    {
        includedType: 'museum',
        querySuffixTr: 'müzeler ve sanat galerileri',
        querySuffixEn: 'best museums',
    },
    {
        includedType: 'park',
        querySuffixTr: 'parklar ve manzara noktaları',
        querySuffixEn: 'parks and scenic viewpoints',
    },
    {
        includedType: 'restaurant',
        querySuffixTr: 'en iyi yerel restoranlar',
        querySuffixEn: 'best local restaurants',
    },
    {
        includedType: 'cafe',
        querySuffixTr: 'en iyi kafeler',
        querySuffixEn: 'best cafes',
    },
];

export const EXTENDED_DURATION_GOOGLE_TYPES = new Set<string>([
    'museum',
    'theme_park',
    'amusement_park',
    'water_park',
    'national_park',
    'zoo',
    'safari_park',
    'archaeological_site',
    'ski_resort',
]);

export const NON_VENUE_GOOGLE_TYPES = new Set<string>([
    'locality',
    'sublocality',
    'sublocality_level_1',
    'sublocality_level_2',
    'sublocality_level_3',
    'sublocality_level_4',
    'sublocality_level_5',
    'neighborhood',
    'political',
    'administrative_area_level_1',
    'administrative_area_level_2',
    'administrative_area_level_3',
    'administrative_area_level_4',
    'administrative_area_level_5',
    'administrative_area_level_6',
    'administrative_area_level_7',
    'country',
    'continent',
    'postal_code',
    'postal_code_prefix',
    'postal_code_suffix',
    'postal_town',
    'route',
    'street_address',
    'street_number',
    'intersection',
    'plus_code',
    'geocode',
    'colloquial_area',
    'archipelago',
    'floor',
    'room',
    'post_box',
    'general_contractor',
]);

export const COMMERCIAL_EXCLUDED_GOOGLE_TYPES = new Set<string>([
    // Retail & Stores
    'clothing_store',
    'wholesaler',
    'shoe_store',
    'jewelry_store',
    'electronics_store',
    'furniture_store',
    'hardware_store',
    'home_goods_store',
    'home_improvement_store',
    'pet_store',
    'toy_store',
    'convenience_store',
    'supermarket',
    'grocery_store',
    'auto_parts_store',
    'cell_phone_store',
    'liquor_store',
    'florist',
    'bicycle_store',
    'sporting_goods_store',
    'discount_store',
    'warehouse_store',
    // Corporate, Finance, Automotive & Daily Services
    'real_estate_agency',
    'insurance_agency',
    'accounting',
    'lawyer',
    'legal_services',
    'bank',
    'atm',
    'finance',
    'car_dealer',
    'car_rental',
    'car_repair',
    'car_wash',
    'gas_station',
    'electric_vehicle_charging_station',
    'plumber',
    'electrician',
    'locksmith',
    'moving_company',
    'storage',
    'laundry',
    'dry_cleaning',
    'tailor',
    'funeral_home',
    'cemetery',
    'roofing_contractor',
    'painter',
    'general_contractor',
    'consultant',
    'marketing_agency',
    'travel_agency',
    'courier_service',
    'telecommunications_service_provider',
    // Healthcare & Personal Care
    'hospital',
    'doctor',
    'dentist',
    'dental_clinic',
    'medical_clinic',
    'pharmacy',
    'drugstore',
    'physiotherapist',
    'veterinary_care',
    'medical_lab',
    'hair_care',
    'hair_salon',
    'barber_shop',
    'beauty_salon',
    'nail_salon',
    'skin_care_clinic',
    'tanning_studio',
    'massage',
    // Non-university Schools, Government Offices & Transit Infrastructure
    'school',
    'primary_school',
    'secondary_school',
    'preschool',
    'driving_school',
    'local_government_office',
    'government_office',
    'courthouse',
    'embassy',
    'post_office',
    'police',
    'fire_station',
    'parking',
    'rest_stop',
    'transit_depot',
    'transit_station',
    'bus_station',
    'bus_stop',
    'subway_station',
    'train_station',
    'light_rail_station',
    'taxi_stand',
    'ferry_terminal',
    'airport',
    'heliport',
]);

export const CONDITIONAL_LANDMARK_STORE_TYPES = new Set<string>([
    'shopping_mall',
    'department_store',
    'book_store',
    'gift_shop',
    'store',
]);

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
