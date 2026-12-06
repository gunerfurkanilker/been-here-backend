/**
 * Been Here — Google Places tür sınıflandırma sabitleri (Single Source of Truth).
 * Hem PlacesService hem de RoutesService bu dosyayı referans alır.
 */

export const HIGH_VALUE_LANDMARK_TYPES: ReadonlySet<string> = new Set([
    'tourist_attraction',
    'historical_landmark',
    'historical_place',
    'cultural_landmark',
    'monument',
    'museum',
    'national_park',
    'archaeological_site',
    'castle',
    'palace',
]);

export const DESTINATION_GOOGLE_TYPES: ReadonlySet<string> = new Set([
    // Tarih & Simge
    'tourist_attraction',
    'historical_landmark',
    'historical_place',
    'cultural_landmark',
    'monument',
    'landmark',
    'archaeological_site',
    'castle',
    'palace',
    'fortress',
    'bridge',
    'fountain',
    'statue',
    'sculpture',
    'memorial',
    'lighthouse',
    'windmill',
    'pagoda',
    'pavilion',
    // Müze & Kültür
    'museum',
    'art_gallery',
    'performing_arts_theater',
    'opera_house',
    'philharmonic_hall',
    'amphitheatre',
    'cultural_center',
    'planetarium',
    // Manzara & Meydan
    'observation_deck',
    'scenic_spot',
    'lookout',
    'viewpoint',
    'plaza',
    'town_square',
    // Doğa Harikaları
    'national_park',
    'state_park',
    'nature_preserve',
    'natural_feature',
    'botanical_garden',
    'beach',
    'island',
    'peninsula',
    'bay',
    'lagoon',
    'fjord',
    'cove',
    'cape',
    'mountain_peak',
    'volcano',
    'cave',
    'canyon',
    'gorge',
    'valley',
    'waterfall',
    'lake',
    'river',
    'hot_spring',
    'geyser',
    'glacier',
    'reef',
    'forest',
    'dune',
    'oasis',
    'wildlife_park',
    'vineyard',
    // Çarşı
    'bazaar',
    'flea_market',
]);

export const WORSHIP_PLACE_TYPES: ReadonlySet<string> = new Set([
    'mosque',
    'church',
    'cathedral',
    'synagogue',
    'hindu_temple',
    'buddhist_temple',
    'place_of_worship',
    'shrine',
    'monastery',
]);

export const ACTIVITY_GOOGLE_TYPES: ReadonlySet<string> = new Set([
    'hiking_area',
    'marina',
    'harbor',
    'pier',
    'amusement_park',
    'theme_park',
    'water_park',
    'ferris_wheel',
    'observation_wheel',
    'aquarium',
    'zoo',
    'safari_park',
    'ski_resort',
    'adventure_sports_center',
    'water_sports_center',
    'diving_center',
    'surfing_spot',
    'kayaking_area',
    'rafting_area',
    'paragliding_spot',
    'thermal_bath',
    'hammam',
    'turkish_bath',
    'concert_hall',
    'amphitheater',
    'live_music_venue',
    'jazz_club',
    'stadium',
    'arena',
    'casino',
]);

export const FOOD_GOOGLE_TYPES: ReadonlySet<string> = new Set([
    'restaurant',
    'cafe',
    'coffee_shop',
    'bakery',
    'pastry_shop',
    'patisserie',
    'tea_house',
    'bar',
    'pub',
    'wine_bar',
    'cocktail_bar',
    'lounge_bar',
    'beer_garden',
    'bistro',
    'brasserie',
    'steak_house',
    'seafood_restaurant',
    'fine_dining_restaurant',
    'breakfast_restaurant',
    'brunch_restaurant',
    'lunch_restaurant',
    'dessert_shop',
    'dessert_restaurant',
    'ice_cream_shop',
    'gelato_shop',
    'chocolate_shop',
    'pizza_restaurant',
    'hamburger_restaurant',
    'kebab_shop',
    'turkish_restaurant',
    'italian_restaurant',
    'japanese_restaurant',
    'sushi_restaurant',
    'ramen_restaurant',
    'chinese_restaurant',
    'thai_restaurant',
    'indian_restaurant',
    'mexican_restaurant',
    'french_restaurant',
    'greek_restaurant',
    'mediterranean_restaurant',
    'middle_eastern_restaurant',
    'spanish_restaurant',
    'korean_restaurant',
    'vietnamese_restaurant',
    'american_restaurant',
    'barbecue_restaurant',
    'vegan_restaurant',
    'vegetarian_restaurant',
    'tapas_restaurant',
    'noodle_shop',
    'winery',
    'brewery',
    'distillery',
]);

export const ACCOMMODATION_GOOGLE_TYPES: ReadonlySet<string> = new Set([
    'lodging',
    'hotel',
    'resort_hotel',
    'boutique_hotel',
    'extended_stay_hotel',
    'motel',
    'hostel',
    'bed_and_breakfast',
    'inn',
    'guest_house',
    'farmstay',
    'japanese_inn',
    'ryokan',
    'cottage',
    'cabin',
    'chalet',
    'villa',
    'bungalow',
    'campground',
    'camping_cabin',
    'rv_park',
    'glamping_site',
    'private_guest_room',
    'mobile_home_park',
]);

export const EXCLUDED_NON_CURATED_GOOGLE_TYPES: ReadonlySet<string> = new Set([
    // Destination'dan çıkarılanlar
    'picnic_ground',
    'park',
    'garden',
    'arboretum',
    'woods',
    'wildlife_refuge',
    'visitor_center',
    'city_hall',
    'library',
    'university',
    'art_studio',
    'market',
    'farmers_market',
    'dog_park',
    'playground',
    // Activity'den çıkarılanlar
    'bowling_alley',
    'movie_theater',
    'drive_in_movie_theater',
    'escape_room_center',
    'go_kart_track',
    'miniature_golf_course',
    'golf_course',
    'ice_skating_rink',
    'skateboard_park',
    'climbing_gym',
    'rock_climbing',
    'amusement_center',
    'sports_complex',
    'fishing_pond',
    'fishing_pier',
    'fishing_charter',
    'horseback_riding_service',
    'stables',
    'event_venue',
    'festival',
    'fairground',
    'tour_agency',
    'sightseeing_tour_agency',
    'boat_tour_agency',
    'cruise_agency',
    'canoe_and_kayak_tour_agency',
    'balloon_ride_tour_agency',
    'walking_area',
    'cycling_park',
    'biking_trail',
    'off_roading_area',
    'spa',
    'sauna',
    'wellness_center',
    'public_bath',
    'night_club',
    'comedy_club',
    // Food'dan çıkarılanlar
    'meal_takeaway',
    'meal_delivery',
    'food_court',
    'fast_food_restaurant',
    'sandwich_shop',
    'bagel_shop',
    'donut_shop',
    'acai_shop',
    'smoothie_shop',
    'juice_shop',
    'diner',
    'food',
    'chocolate_factory',
]);

/**
 * `tourist_attraction` gibi ikincil bir etiketi olsa bile,
 * `primaryType` bu listedeyse kesinlikle reddedilecek Google Place türleri.
 */
export const HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES: ReadonlySet<string> = new Set([
    'picnic_ground',
    'dog_park',
    'playground',
    'bowling_alley',
    'movie_theater',
    'drive_in_movie_theater',
    'escape_room_center',
    'go_kart_track',
    'miniature_golf_course',
    'golf_course',
    'ice_skating_rink',
    'skateboard_park',
    'climbing_gym',
    'amusement_center',
    'sports_complex',
    'fishing_pond',
    'horseback_riding_service',
    'stables',
    'tour_agency',
    'sightseeing_tour_agency',
    'boat_tour_agency',
    'cruise_agency',
    'canoe_and_kayak_tour_agency',
    'balloon_ride_tour_agency',
    'fast_food_restaurant',
    'meal_takeaway',
    'meal_delivery',
    'food_court',
    'sandwich_shop',
    'bagel_shop',
    'donut_shop',
    'acai_shop',
    'smoothie_shop',
    'juice_shop',
    'diner',
    'sauna',
    'wellness_center',
    'public_bath',
]);

/**
 * SQL filtreleri için kürasyon onaylı tüm Google Place türleri
 * (DESTINATION ∪ ACTIVITY ∪ FOOD ∪ ACCOMMODATION ∪ WORSHIP).
 */
export const APPROVED_CURATED_GOOGLE_TYPES_ARRAY: readonly string[] =
    Object.freeze(
        Array.from(
            new Set([
                ...DESTINATION_GOOGLE_TYPES,
                ...ACTIVITY_GOOGLE_TYPES,
                ...FOOD_GOOGLE_TYPES,
                ...ACCOMMODATION_GOOGLE_TYPES,
                ...WORSHIP_PLACE_TYPES,
            ]),
        ),
    );

/**
 * Discovery Deck (Keşif Destesi) için izin verilen Google Place türleri
 * (DESTINATION ∪ ACTIVITY ∪ FOOD ∪ WORSHIP — ACCOMMODATION hariç).
 */
export const DISCOVERY_DECK_ALLOWED_GOOGLE_TYPES_ARRAY: readonly string[] =
    Object.freeze(
        Array.from(
            new Set([
                ...DESTINATION_GOOGLE_TYPES,
                ...ACTIVITY_GOOGLE_TYPES,
                ...FOOD_GOOGLE_TYPES,
                ...WORSHIP_PLACE_TYPES,
            ]),
        ),
    );

export const ACCOMMODATION_GOOGLE_TYPES_ARRAY: readonly string[] =
    Object.freeze(Array.from(ACCOMMODATION_GOOGLE_TYPES));

export const EXCLUDED_NON_CURATED_GOOGLE_TYPES_ARRAY: readonly string[] =
    Object.freeze(Array.from(EXCLUDED_NON_CURATED_GOOGLE_TYPES));

export const HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES_ARRAY: readonly string[] =
    Object.freeze(Array.from(HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES));

export const HIGH_VALUE_LANDMARK_TYPES_ARRAY: readonly string[] = Object.freeze(
    Array.from(HIGH_VALUE_LANDMARK_TYPES),
);

/**
 * Google Places tarafından dönen dinamik alt türleri (`*_restaurant`, `*_museum` vb.)
 * kürasyon kurallarına göre değerlendirir.
 * `_park` ve `_garden` son eklerine kesinlikle izin verilmez.
 */
export function isApprovedConceptPatternType(type: string): boolean {
    const normalized = type.trim().toLowerCase();
    if (!normalized || EXCLUDED_NON_CURATED_GOOGLE_TYPES.has(normalized)) {
        return false;
    }

    return (
        normalized.endsWith('_restaurant') ||
        normalized.endsWith('_cafe') ||
        normalized.endsWith('_bar') ||
        normalized.endsWith('_hotel') ||
        normalized.endsWith('_museum') ||
        normalized.endsWith('_beach') ||
        normalized.endsWith('_temple') ||
        normalized.endsWith('_shrine')
    );
}

/**
 * Discovery Deck için dinamik alt tür değerlendirmesi.
 * `isApprovedConceptPatternType` ile aynıdır ancak `*_hotel` hariç tutulur.
 */
export function isDiscoveryDeckConceptPatternType(type: string): boolean {
    const normalized = type.trim().toLowerCase();
    if (!normalized || EXCLUDED_NON_CURATED_GOOGLE_TYPES.has(normalized)) {
        return false;
    }

    return (
        normalized.endsWith('_restaurant') ||
        normalized.endsWith('_cafe') ||
        normalized.endsWith('_bar') ||
        normalized.endsWith('_museum') ||
        normalized.endsWith('_beach') ||
        normalized.endsWith('_temple') ||
        normalized.endsWith('_shrine')
    );
}
