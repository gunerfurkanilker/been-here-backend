export enum SubscriptionTier {
    FREE = 'FREE',
    PREMIUM = 'PREMIUM',
}

export enum GlobalRank {
    WANDERER = 'WANDERER', // Seviye 1: Çaylak (0 - 500)
    EXPLORER = 'EXPLORER', // Seviye 2: Gezgin (500 - 2.500)
    PATHFINDER = 'PATHFINDER', // Seviye 3: Kaşif (2.500 - 10.000)
    ELITE_TRAVELER = 'ELITE_TRAVELER', // Seviye 4: Elit Gezgin (10.000 - 50.000)
    MASTER_OF_ROUTES = 'MASTER_OF_ROUTES', // Seviye 5: Rota Üstadı (50.000+)
}

export enum PlaceStatus {
    ACTIVE = 'ACTIVE',
    CLOSED_TEMPORARILY = 'CLOSED_TEMPORARILY',
    CLOSED_PERMANENTLY = 'CLOSED_PERMANENTLY',
}

export enum VerificationType {
    GEO_VERIFIED = 'GEO_VERIFIED', // Anlık GPS / Geofence doğrulaması (+50 Puan)
    PHOTO_VERIFIED = 'PHOTO_VERIFIED', // EXIF GPS + Timestamp doğrulaması (+20 Puan)
    MANUAL = 'MANUAL', // Doğrulanmamış manuel giriş (+5 Puan, Hype etkilemez)
}

export enum RouteStatus {
    DRAFT = 'DRAFT',
    PRIVATE_MEMORY = 'PRIVATE_MEMORY', // Kişisel olarak anılaştırılmış (Private) rota (Free kotası: toplam max 5)
    PUBLISHED = 'PUBLISHED', // Toplulukla paylaşılmış (Public) ve aynı zamanda kullanıcının anılarında yer alan rota (Sınırsız)
    ARCHIVED = 'ARCHIVED',
}

export enum StayType {
    PINNED_PLACE = 'PINNED_PLACE',
    HOTEL_3_STAR = 'HOTEL_3_STAR',
    HOTEL_5_STAR = 'HOTEL_5_STAR',
    BOUTIQUE_BUNGALOW = 'BOUTIQUE_BUNGALOW',
    CAMPING_CARAVAN = 'CAMPING_CARAVAN',
    HOSTEL_PENSION = 'HOSTEL_PENSION',
    FRIEND_FAMILY = 'FRIEND_FAMILY',
}

export enum UiCategory {
    FOOD = 'FOOD',
    ACCOMMODATION = 'ACCOMMODATION',
    DESTINATION = 'DESTINATION',
    ACTIVITY = 'ACTIVITY',
}

export enum RouteDateMode {
    FLEXIBLE = 'FLEXIBLE',
    CURRENT_OR_PAST_TRIP = 'CURRENT_OR_PAST_TRIP',
    UPCOMING_WEEKEND = 'UPCOMING_WEEKEND',
    CUSTOM_RANGE = 'CUSTOM_RANGE',
    SEASONS = 'SEASONS',
}

export enum Hemisphere {
    NORTHERN = 'NORTHERN',
    SOUTHERN = 'SOUTHERN',
}

export enum RoutePlanningMode {
    DAILY = 'DAILY',
    FLEXIBLE = 'FLEXIBLE',
}

export enum RouteSeason {
    SUMMER = 'SUMMER',
    SPRING = 'SPRING',
    AUTUMN = 'AUTUMN',
    WINTER = 'WINTER',
}

export enum RouteDeckSourceMode {
    ORIGINAL_ROUTE = 'ORIGINAL_ROUTE',
    TRAVELER_ROUTES = 'TRAVELER_ROUTES',
}

export enum RouteAccommodationType {
    HOTEL = 'HOTEL',
    BOUTIQUE_HOTEL = 'BOUTIQUE_HOTEL',
    HOSTEL = 'HOSTEL',
    BUNGALOW = 'BUNGALOW',
    APARTMENT_VILLA = 'APARTMENT_VILLA',
    CAMPING_CARAVAN = 'CAMPING_CARAVAN',
    FRIEND_FAMILY = 'FRIEND_FAMILY',
}

export enum RouteTransportType {
    RENTAL_CAR = 'RENTAL_CAR',
    PUBLIC_TRANSIT = 'PUBLIC_TRANSIT',
    PERSONAL_VEHICLE = 'PERSONAL_VEHICLE',
    FLIGHT = 'FLIGHT',
    TRAIN_BUS = 'TRAIN_BUS',
    TAXI_TRANSFER = 'TAXI_TRANSFER',
    WALKING_BIKE = 'WALKING_BIKE',
}

const UI_CATEGORY_NORMALIZATION_MAP = new Map<string, UiCategory>([
    ['FOOD', UiCategory.FOOD],
    ['ACCOMMODATION', UiCategory.ACCOMMODATION],
    ['STAY', UiCategory.ACCOMMODATION],
    ['DESTINATION', UiCategory.DESTINATION],
    ['ACTIVITY', UiCategory.ACTIVITY],
]);

/**
 * Gelen kategori sorgularını (örn. mobildeki 'STAY') standart UiCategory enum değerine eşler.
 */
export function normalizeUiCategory(
    category?: string | null,
): UiCategory | null {
    if (!category) return null;
    const normalized = category.trim().toUpperCase();
    if (!normalized) return null;
    return UI_CATEGORY_NORMALIZATION_MAP.get(normalized) ?? null;
}

export const GLOBAL_RANK_LABELS: Record<GlobalRank, string> = {
    [GlobalRank.WANDERER]: 'Wanderer',
    [GlobalRank.EXPLORER]: 'Explorer',
    [GlobalRank.PATHFINDER]: 'Pathfinder',
    [GlobalRank.ELITE_TRAVELER]: 'Elite Traveler',
    [GlobalRank.MASTER_OF_ROUTES]: 'Master of Routes',
};

export const STAY_TYPE_LABELS_TR: Record<StayType, string> = {
    [StayType.PINNED_PLACE]: "PİN'li Mekan / Villa",
    [StayType.HOTEL_3_STAR]: '3★ Otel',
    [StayType.HOTEL_5_STAR]: '5★ Resort / Otel',
    [StayType.BOUTIQUE_BUNGALOW]: 'Butik Otel / Bungalov',
    [StayType.CAMPING_CARAVAN]: 'Kamp / Karavan',
    [StayType.HOSTEL_PENSION]: 'Hostel / Pansiyon',
    [StayType.FRIEND_FAMILY]: 'Arkadaş / Aile Yanı',
};

export const ROUTE_ACCOMMODATION_TYPE_LABELS_TR: Record<
    RouteAccommodationType,
    string
> = {
    [RouteAccommodationType.HOTEL]: 'Otel',
    [RouteAccommodationType.BOUTIQUE_HOTEL]: 'Butik Otel',
    [RouteAccommodationType.HOSTEL]: 'Hostel',
    [RouteAccommodationType.BUNGALOW]: 'Bungalov',
    [RouteAccommodationType.APARTMENT_VILLA]: 'Apart / Villa',
    [RouteAccommodationType.CAMPING_CARAVAN]: 'Kamp / Karavan',
    [RouteAccommodationType.FRIEND_FAMILY]: 'Arkadaş / Aile Yanı',
};

export const ROUTE_TRANSPORT_TYPE_LABELS_TR: Record<
    RouteTransportType,
    string
> = {
    [RouteTransportType.RENTAL_CAR]: 'Kiralık Araç',
    [RouteTransportType.PUBLIC_TRANSIT]: 'Toplu Taşıma',
    [RouteTransportType.PERSONAL_VEHICLE]: 'Şahsi Araç',
    [RouteTransportType.FLIGHT]: 'Uçak',
    [RouteTransportType.TRAIN_BUS]: 'Tren / Otobüs',
    [RouteTransportType.TAXI_TRANSFER]: 'Taksi / Transfer',
    [RouteTransportType.WALKING_BIKE]: 'Yürüyüş / Bisiklet',
};

export const CURRENCY_SYMBOLS: Record<string, string> = {
    TRY: '₺',
    EUR: '€',
    USD: '$',
    GBP: '£',
};
