import { SelectableContinentCode } from '../../../common/constants/geography.constants';
import {
    PlaceAiOverviewBullet,
    PlaceAiOverviewSource,
    PlaceMediaGalleryItem,
} from '../entities/place.entity';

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
