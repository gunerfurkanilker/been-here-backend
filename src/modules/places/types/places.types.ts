import { SelectableContinentCode } from '../../../common/constants/geography.constants';
import {
    Place,
    PlaceAiOverviewBullet,
    PlaceAiOverviewSource,
    PlaceMediaGalleryItem,
} from '../entities/place.entity';

export type GoogleAddressComponent = {
    longText?: string;
    shortText?: string;
    types?: string[];
};

export type GooglePlacePhoto = {
    name?: string;
    widthPx?: number;
    heightPx?: number;
    authorAttributions?: Array<{
        displayName?: string;
        uri?: string;
        photoUri?: string;
    }>;
};

export type GooglePlaceApiPayload = {
    id: string;
    displayName?: { text?: string; languageCode?: string };
    location?: { latitude?: number; longitude?: number };
    types?: string[];
    primaryType?: string;
    primaryTypeDisplayName?: { text?: string; languageCode?: string };
    businessStatus?: string;
    regularOpeningHours?: {
        weekdayDescriptions?: string[];
    };
    addressComponents?: GoogleAddressComponent[];
    formattedAddress?: string;
    shortFormattedAddress?: string;
    rating?: number;
    userRatingCount?: number;
    editorialSummary?: { text?: string };
    photos?: GooglePlacePhoto[];
    [key: string]: unknown;
};

export interface GooglePlaceCandidate {
    google_place_id: string;
    name: string;
    lat: number;
    lng: number;
    country_code?: string;
    country_name?: string | null;
    city?: string | null;
    district?: string | null;
    types: string[];
    business_status?: string;
    weekday_descriptions?: string[];
    short_summary?: string | null;
    category_label?: string | null;
    average_rating?: number;
    verified_visit_count?: number;
    estimated_duration_minutes?: number;
    photo_urls?: string[];
    media_gallery?: PlaceMediaGalleryItem[];
    raw_payload: Record<string, unknown>;
}

export interface PlaceWarningsInfo {
    is_closed: boolean;
    status_warning: string | null;
    opening_hours_warning: string | null;
    community_warning_badges: Array<{ label: string; votes: number }>;
    warnings: string[];
}

export interface PlaceDiscoveryEnrichedFields {
    continent: SelectableContinentCode;
    country_name: string | null;
    category_label: string;
    short_summary: string | null;
    average_rating: number;
    verified_visit_count: number;
    estimated_duration_minutes: number;
    photo_urls: string[];
    media_gallery: PlaceMediaGalleryItem[];
    photo_authors: Array<string | null>;
    distance_km: number | null;
    related_route_ids: string[];
}

export type AutoSeedSkippedReason =
    | 'GOOGLE_PLACES_DISABLED'
    | 'NO_API_KEY'
    | 'NO_TARGETS'
    | 'COOLDOWN'
    | 'RATE_LIMITED';

export interface SeedTopRatedPlacesOptions {
    cities?: string[];
    countryCodes?: string[];
    lang?: string;
    targetCount?: number;
    minRating?: number;
    maxPhotosPerPlace?: number;
}

export interface SeedTopRatedPlacesResult {
    seededCount: number;
    savedPlaces: Place[];
    skippedReason?: AutoSeedSkippedReason;
}

export type PlaceAiOverviewUnavailableReason =
    'NO_API_KEY' | 'GENERATION_FAILED' | 'NOT_FOUND' | 'RATE_LIMITED';

export interface PlaceAiOverviewResponse {
    place_id: string;
    lang: string;
    available: boolean;
    cached: boolean;
    model: string | null;
    summary: string | null;
    section_title: string | null;
    bullets: PlaceAiOverviewBullet[];
    sources: PlaceAiOverviewSource[];
    generated_at: string | null;
    reason?: PlaceAiOverviewUnavailableReason;
    /** Metnin dili istenen dilden farklıysa (çeviri yapılamadı) metnin gerçek dili, örn. "en". */
    content_lang?: string;
    /** Metin başka dilden çevrildiyse kaynak dil, örn. "en". */
    translated_from?: string;
}

export type AutoSeedLocationTarget = {
    key: string;
    city: string | null;
    countryCode: string | null;
    countryName: string | null;
    queryPrefix: string;
    regionCode?: string;
};

export type CollectedAutoSeedCandidate = {
    raw: GooglePlaceApiPayload;
    name: string;
    lat: number;
    lng: number;
    countryCode: string;
    countryName: string | null;
    city: string | null;
    district: string | null;
};

/**
 * Google Places Text Search çağrısı için ek konum kısıtları.
 * `regionCode` sonuçları ilgili ülkeye yönlendirir; `allowedCountryCodes` verildiğinde
 * bu ülkeler dışındaki adaylar foto çözümleme ve upsert öncesinde elenir.
 */
export interface GoogleTextSearchOptions {
    regionCode?: string;
    allowedCountryCodes?: string[];
    /** Upsert sırasında mekan takma adı (alias) olarak saklanacak sorgu; verilmezse arama metni kullanılır. */
    aliasQuery?: string;
}
