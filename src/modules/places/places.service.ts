import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    Logger,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { In, Repository, SelectQueryBuilder } from 'typeorm';
import { Place, PlaceMediaGalleryItem } from './entities/place.entity';
import { PlaceList } from './entities/place-list.entity';
import { PlaceListItem } from './entities/place-list-item.entity';
import { Route } from '../routes/entities/route.entity';
import { RouteStop } from '../routes/entities/route-stop.entity';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { GeographyService } from '../geography/geography.service';
import {
    normalizeUiCategory,
    PlaceStatus,
    RouteStatus,
    UiCategory,
} from '../../common/enums';
import {
    expandCityFilterVariants,
    getContinentCountryMatchers,
    parseMultiContinentFilter,
    parseMultiCountryFilter,
    resolveCountryMetadata,
    resolveRegionCountryMatchers,
    SelectableContinentCode,
} from '../../common/constants/geography.constants';
import {
    AddPlaceToListDto,
    AddPlaceVibesDto,
    AddPlaceWarningsDto,
    CreatePlaceListDto,
    FetchGooglePlacesDto,
    NearbyPlacesQueryDto,
    PlaceRelatedRoutesQueryDto,
    PlacesFeedQueryDto,
    SearchPlacesQueryDto,
} from './dto/places.dto';

export const PLACE_REFRESH_QUEUE = 'place-refresh';

type GoogleAddressComponent = {
    longText?: string;
    shortText?: string;
    types?: string[];
};

type GooglePlacePhoto = {
    name?: string;
    widthPx?: number;
    heightPx?: number;
    authorAttributions?: Array<{
        displayName?: string;
        uri?: string;
        photoUri?: string;
    }>;
};

type GooglePlaceApiPayload = {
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
    photo_urls: string[];
    media_gallery: PlaceMediaGalleryItem[];
    photo_authors: Array<string | null>;
    distance_km: number | null;
    related_route_ids: string[];
}

@Injectable()
export class PlacesService {
    private static readonly GOOGLE_MAPS_SOLUTION_ID = 'gmp_git_agentskills_v1';
    private static readonly NON_VENUE_GOOGLE_TYPES = new Set<string>([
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
    private static readonly COMMERCIAL_EXCLUDED_GOOGLE_TYPES = new Set<string>([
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
    private static readonly HIGH_VALUE_LANDMARK_TYPES = new Set<string>([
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
    private static readonly CONDITIONAL_LANDMARK_STORE_TYPES = new Set<string>([
        'shopping_mall',
        'department_store',
        'book_store',
        'gift_shop',
        'store',
    ]);
    private static readonly WORSHIP_PLACE_TYPES = new Set<string>([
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
    private static readonly FOOD_GOOGLE_TYPES = new Set<string>([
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
        'diner',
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
        'chocolate_factory',
        'juice_shop',
        'smoothie_shop',
        'acai_shop',
        'bagel_shop',
        'donut_shop',
        'sandwich_shop',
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
        'food_court',
        'meal_takeaway',
        'meal_delivery',
        'food',
        'winery',
        'brewery',
        'distillery',
    ]);
    private static readonly ACCOMMODATION_GOOGLE_TYPES = new Set<string>([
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
    ]);
    private static readonly ACTIVITY_GOOGLE_TYPES = new Set<string>([
        'hiking_area',
        'walking_area',
        'cycling_park',
        'biking_trail',
        'off_roading_area',
        'marina',
        'harbor',
        'pier',
        'amusement_park',
        'theme_park',
        'water_park',
        'roller_coaster',
        'ferris_wheel',
        'amusement_center',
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
        'balloon_ride_tour_agency',
        'tour_agency',
        'sightseeing_tour_agency',
        'boat_tour_agency',
        'cruise_agency',
        'canoe_and_kayak_tour_agency',
        'rafting',
        'spa',
        'thermal_bath',
        'hammam',
        'turkish_bath',
        'public_bath',
        'sauna',
        'wellness_center',
        'night_club',
        'comedy_club',
        'jazz_club',
        'live_music_venue',
        'concert_hall',
        'amphitheater',
        'movie_theater',
        'drive_in_movie_theater',
        'bowling_alley',
        'escape_room_center',
        'go_kart_track',
        'miniature_golf_course',
        'golf_course',
        'ice_skating_rink',
        'skateboard_park',
        'climbing_gym',
        'rock_climbing',
        'horseback_riding_service',
        'stables',
        'fishing_charter',
        'fishing_pier',
        'fishing_pond',
        'stadium',
        'arena',
        'sports_complex',
        'observation_wheel',
        'casino',
        'event_venue',
        'festival',
        'fairground',
    ]);
    private static readonly DESTINATION_GOOGLE_TYPES = new Set<string>([
        'tourist_attraction',
        'historical_landmark',
        'historical_place',
        'cultural_landmark',
        'monument',
        'landmark',
        'archaeological_site',
        'museum',
        'art_gallery',
        'art_studio',
        'performing_arts_theater',
        'opera_house',
        'philharmonic_hall',
        'amphitheatre',
        'cultural_center',
        'planetarium',
        'visitor_center',
        'library',
        'university',
        'castle',
        'palace',
        'fortress',
        'bridge',
        'fountain',
        'statue',
        'sculpture',
        'memorial',
        'observation_deck',
        'scenic_spot',
        'lookout',
        'viewpoint',
        'plaza',
        'town_square',
        'city_hall',
        'lighthouse',
        'windmill',
        'pagoda',
        'pavilion',
        'park',
        'national_park',
        'state_park',
        'nature_preserve',
        'natural_feature',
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
        'woods',
        'forest',
        'dune',
        'oasis',
        'botanical_garden',
        'garden',
        'arboretum',
        'picnic_ground',
        'wildlife_park',
        'wildlife_refuge',
        'market',
        'farmers_market',
        'flea_market',
        'bazaar',
        'vineyard',
    ]);
    private static readonly PLACE_NAME_STOPWORDS = new Set<string>([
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
    private readonly logger = new Logger(PlacesService.name);
    private hasCleanedMockPlaces = false;

    constructor(
        @InjectRepository(Place)
        private readonly placeRepo: Repository<Place>,
        private readonly configService: ConfigService,
        @Optional()
        @InjectQueue(PLACE_REFRESH_QUEUE)
        private readonly placeRefreshQueue?: Queue,
        @Optional()
        @InjectRepository(PlaceList)
        private readonly placeListRepo?: Repository<PlaceList>,
        @Optional()
        @InjectRepository(PlaceListItem)
        private readonly placeListItemRepo?: Repository<PlaceListItem>,
        @Optional()
        private readonly usersService?: UsersService,
        @Optional()
        @InjectRepository(Route)
        private readonly routeRepo?: Repository<Route>,
        @Optional()
        @InjectRepository(RouteStop)
        private readonly routeStopRepo?: Repository<RouteStop>,
        @Optional()
        private readonly geographyService?: GeographyService,
    ) {}

    /**
     * Google Place types dizisini 4 ana UI kategorisine (FOOD, ACCOMMODATION, ACTIVITY, DESTINATION) eşler.
     */
    mapGoogleTypesToUiCategory(types: string[]): UiCategory {
        const normalized = (Array.isArray(types) ? types : [])
            .filter((t): t is string => typeof t === 'string')
            .map((t) => t.trim().toLowerCase())
            .filter(Boolean);

        for (const t of normalized) {
            if (
                PlacesService.FOOD_GOOGLE_TYPES.has(t) ||
                t.endsWith('_restaurant') ||
                t.endsWith('_cafe') ||
                t.endsWith('_bar')
            ) {
                return UiCategory.FOOD;
            }
            if (
                PlacesService.ACCOMMODATION_GOOGLE_TYPES.has(t) ||
                t.endsWith('_hotel')
            ) {
                return UiCategory.ACCOMMODATION;
            }
        }

        const hasDestinationLandmark = normalized.some(
            (t) =>
                PlacesService.HIGH_VALUE_LANDMARK_TYPES.has(t) ||
                PlacesService.WORSHIP_PLACE_TYPES.has(t) ||
                t === 'natural_feature' ||
                t === 'park' ||
                t === 'beach' ||
                t === 'university' ||
                t === 'fountain' ||
                t === 'bridge',
        );

        if (
            !hasDestinationLandmark &&
            normalized.some((t) => PlacesService.ACTIVITY_GOOGLE_TYPES.has(t))
        ) {
            return UiCategory.ACTIVITY;
        }

        return UiCategory.DESTINATION;
    }

    mapBusinessStatusToPlaceStatus(businessStatus?: string): PlaceStatus {
        if (businessStatus === 'CLOSED_PERMANENTLY') {
            return PlaceStatus.CLOSED_PERMANENTLY;
        }
        if (businessStatus === 'CLOSED_TEMPORARILY') {
            return PlaceStatus.CLOSED_TEMPORARILY;
        }
        return PlaceStatus.ACTIVE;
    }

    /**
     * Google regularOpeningHours.weekdayDescriptions dizisinden kapalı günleri ("Pazartesi: Kapalı" / "Monday: Closed") ayrıştırır.
     */
    parseOpeningHours(weekdayDescriptions?: string[]): {
        weekday_descriptions: string[];
        closed_days: string[];
    } | null {
        if (!weekdayDescriptions || weekdayDescriptions.length === 0) {
            return null;
        }

        const closedDays: string[] = [];
        for (const line of weekdayDescriptions) {
            const parts = line.split(':');
            if (parts.length >= 2) {
                const dayName = parts[0].trim();
                const hoursText = parts.slice(1).join(':').trim().toLowerCase();
                if (
                    hoursText.includes('kapalı') ||
                    hoursText.includes('closed')
                ) {
                    closedDays.push(dayName);
                }
            }
        }

        return {
            weekday_descriptions: weekdayDescriptions,
            closed_days: closedDays,
        };
    }

    /**
     * Mekan için kapalı olma durumu, haftalık kapalı gün ve topluluk saha uyarılarını (Yüksek UV, Tırmanış vb.) üretir.
     * Örn: "İzmir Arkeoloji Müzesi Pazartesi günleri kapalıdır."
     */
    buildPlaceWarnings(place: Place): PlaceWarningsInfo {
        let statusWarning: string | null = null;
        if (place.status === PlaceStatus.CLOSED_PERMANENTLY) {
            statusWarning = `${place.default_name} kalıcı olarak kapanmıştır.`;
        } else if (place.status === PlaceStatus.CLOSED_TEMPORARILY) {
            statusWarning = `${place.default_name} geçici olarak kapalıdır.`;
        }

        let openingHoursWarning: string | null = null;
        const closedDays = place.opening_hours?.closed_days ?? [];
        if (closedDays.length > 0) {
            openingHoursWarning = `${place.default_name} ${closedDays.join(', ')} günleri kapalıdır.`;
        }

        // Topluluk saha uyarılarını oy sayısına göre büyükten küçüğe sırala
        const communityWarningBadges = Object.entries(
            place.community_warnings || {},
        )
            .filter(([, votes]) => votes > 0)
            .sort((a, b) => b[1] - a[1])
            .map(([label, votes]) => ({ label, votes }));

        const warnings: string[] = [];
        if (statusWarning) warnings.push(statusWarning);
        if (openingHoursWarning) warnings.push(openingHoursWarning);
        if (communityWarningBadges.length > 0) {
            const topLabels = communityWarningBadges
                .slice(0, 3)
                .map((b) => `${b.label} (${b.votes} oy)`)
                .join(', ');
            warnings.push(`Gezgin Saha Uyarısı: ${topLabels}`);
        }

        return {
            is_closed: place.status !== PlaceStatus.ACTIVE,
            status_warning: statusWarning,
            opening_hours_warning: openingHoursWarning,
            community_warning_badges: communityWarningBadges,
            warnings,
        };
    }

    /**
     * Kullanıcının verilen mekanları hangi kişisel listelerinde (Flag) tuttuğunu haritalar.
     * Sahibinden.com tarzı hızlı liste seçimi ve kart üzerindeki bayrak durumu için kullanılır.
     */
    private async getFlaggedListMapForUser(
        userId?: string,
        placeIds: string[] = [],
    ): Promise<Map<string, string[]>> {
        const result = new Map<string, string[]>();
        if (!userId || placeIds.length === 0 || !this.placeListItemRepo) {
            return result;
        }

        const items = await this.placeListItemRepo.find({
            where: {
                user_id: userId,
                place_id: In(placeIds),
            },
        });

        for (const item of items) {
            const existing = result.get(item.place_id) ?? [];
            existing.push(item.list_id);
            result.set(item.place_id, existing);
        }
        return result;
    }

    private static readonly GOOGLE_TYPE_LABELS_TR: ReadonlyArray<
        readonly [string, string]
    > = [
        ['bakery', 'Kafe & Fırın'],
        ['cafe', 'Kafe & Fırın'],
        ['coffee_shop', 'Kafe & Fırın'],
        ['winery', 'Gastronomi & Bağ Evi'],
        ['bar', 'Bar & Gece Hayatı'],
        ['night_club', 'Bar & Gece Hayatı'],
        ['seafood_restaurant', 'Deniz Ürünleri & Lezzet'],
        ['restaurant', 'Gastronomi & Lezzet'],
        ['food', 'Gastronomi & Lezzet'],
        ['meal_takeaway', 'Gastronomi & Lezzet'],
        ['buddhist_temple', 'Tapınak & Kültür'],
        ['hindu_temple', 'Tapınak & Kültür'],
        ['mosque', 'Tarihi & Kültür'],
        ['church', 'Tarihi & Kültür'],
        ['synagogue', 'Tarihi & Kültür'],
        ['place_of_worship', 'Tapınak & Kültür'],
        ['historical_landmark', 'Tarihi & Manzara'],
        ['archaeological_site', 'Tarihi & Manzara'],
        ['monument', 'Tarihi Simge'],
        ['museum', 'Müze & Kültür'],
        ['art_gallery', 'Müze & Sanat'],
        ['national_park', 'Doğa & Manzara'],
        ['natural_feature', 'Doğa & Manzara'],
        ['park', 'Doğa & Park'],
        ['beach', 'Sahil & Koy'],
        ['hiking_area', 'Doğa & Yürüyüş'],
        ['campground', 'Kamp & Doğa Konaklaması'],
        ['rv_park', 'Kamp & Doğa Konaklaması'],
        ['resort_hotel', 'Konaklama & Resort'],
        ['bed_and_breakfast', 'Butik Konaklama'],
        ['cottage', 'Butik Konaklama'],
        ['hostel', 'Hostel & Pansiyon'],
        ['hotel', 'Konaklama & Otel'],
        ['motel', 'Konaklama & Otel'],
        ['lodging', 'Konaklama & Butik Otel'],
        ['amusement_park', 'Aktivite & Eğlence'],
        ['theme_park', 'Aktivite & Eğlence'],
        ['water_park', 'Su Parkı & Eğlence'],
        ['zoo', 'Aktivite & Doğa'],
        ['aquarium', 'Aktivite & Keşif'],
        ['stadium', 'Aktivite & Etkinlik'],
        ['arena', 'Aktivite & Etkinlik'],
        ['concert_hall', 'Kültür & Sahne'],
        ['performing_arts_theater', 'Kültür & Sahne'],
        ['opera_house', 'Kültür & Sahne'],
        ['university', 'Kampüs & Kültür'],
        ['library', 'Kültür & Kütüphane'],
        ['castle', 'Tarihi & Manzara'],
        ['palace', 'Tarihi & Manzara'],
        ['fountain', 'Tarihi Simge'],
        ['cathedral', 'Tarihi & Kültür'],
        ['market', 'Çarşı & Yerel Pazar'],
        ['farmers_market', 'Çarşı & Yerel Pazar'],
        ['flea_market', 'Çarşı & Antika Pazarı'],
        ['shopping_mall', 'Tarihi Çarşı & Alışveriş'],
        ['book_store', 'Kültür & Kitabevi'],
        ['marina', 'Sahil & Marina'],
        ['ski_resort', 'Kış Sporları & Doğa'],
        ['spa', 'Spa & Deneyim'],
        ['hammam', 'Tarihi Hamam & Spa'],
        ['turkish_bath', 'Tarihi Hamam & Spa'],
        ['tourist_attraction', 'Tarihi & Manzara'],
        ['landmark', 'Tarihi Simge'],
        ['point_of_interest', 'Keşif Noktası'],
    ];

    /**
     * Mekan için okunabilir Türkçe kategori etiketi üretir.
     */
    resolveCategoryLabel(
        place: Pick<Place, 'category_label' | 'ui_category' | 'google_types'>,
    ): string {
        const explicitLabel = place.category_label?.trim();
        if (explicitLabel) {
            return explicitLabel;
        }

        const lowerTypes = new Set(
            (Array.isArray(place.google_types) ? place.google_types : [])
                .filter((t): t is string => typeof t === 'string')
                .map((t) => t.trim().toLowerCase()),
        );

        for (const [googleType, label] of PlacesService.GOOGLE_TYPE_LABELS_TR) {
            if (lowerTypes.has(googleType)) {
                return label;
            }
        }

        switch (normalizeUiCategory(place.ui_category)) {
            case UiCategory.FOOD:
                return 'Gastronomi & Lezzet';
            case UiCategory.ACCOMMODATION:
                return 'Konaklama & Butik Otel';
            case UiCategory.ACTIVITY:
                return 'Aktivite & Deneyim';
            case UiCategory.DESTINATION:
            default:
                return 'Tarihi & Keşif';
        }
    }

    private formatPhotoAuthor(item?: PlaceMediaGalleryItem): string | null {
        if (!item) return null;
        const display = item.author_display_name?.trim();
        const username = item.author_username?.trim();
        if (display && username) {
            const handle = username.startsWith('@') ? username : `@${username}`;
            return `${display} (${handle})`;
        }
        if (display) return display;
        if (username) {
            return username.startsWith('@') ? username : `@${username}`;
        }
        return null;
    }

    /**
     * Mobil PlaceDiscoveryItem modeliyle birebir uyumlu keşif alanlarını üretir.
     */
    enrichPlaceDiscoveryFields(
        place: Place,
        opts?: { distanceKm?: number | null; relatedRouteIds?: string[] },
    ): PlaceDiscoveryEnrichedFields {
        const countryMeta = resolveCountryMetadata(place.country_code);
        const continent: SelectableContinentCode =
            countryMeta?.continent ?? 'EUROPE';
        const countryName = countryMeta?.name_tr ?? place.country_code ?? null;

        const rawMediaGallery = Array.isArray(place.media_gallery)
            ? place.media_gallery.filter(
                  (item): item is PlaceMediaGalleryItem =>
                      Boolean(
                          item &&
                          typeof item.url === 'string' &&
                          item.url.trim().length > 0,
                      ),
              )
            : [];

        const rawPhotoUrls = Array.isArray(place.photo_urls)
            ? place.photo_urls.filter(
                  (url): url is string =>
                      typeof url === 'string' && url.trim().length > 0,
              )
            : [];

        const photoUrls =
            rawPhotoUrls.length > 0
                ? rawPhotoUrls
                : rawMediaGallery.map((m) => m.url);

        const mediaGalleryByUrl = new Map(
            rawMediaGallery.map((item) => [item.url, item]),
        );

        const mediaGallery: PlaceMediaGalleryItem[] =
            rawMediaGallery.length > 0
                ? rawMediaGallery.map((item) => ({
                      url: item.url,
                      author_username: item.author_username ?? null,
                      author_display_name: item.author_display_name ?? null,
                  }))
                : photoUrls.map((url) => ({
                      url,
                      author_username: null,
                      author_display_name: null,
                  }));

        const photoAuthors = photoUrls.map((url, idx) =>
            this.formatPhotoAuthor(
                mediaGalleryByUrl.get(url) ?? rawMediaGallery[idx],
            ),
        );

        const parsedRating = Number(place.average_rating ?? 0);
        const parsedVisitCount = Number(place.verified_visit_count ?? 0);

        return {
            continent,
            country_name: countryName,
            category_label: this.resolveCategoryLabel(place),
            short_summary: place.short_summary ?? null,
            average_rating: Number.isFinite(parsedRating) ? parsedRating : 0,
            verified_visit_count: Number.isFinite(parsedVisitCount)
                ? parsedVisitCount
                : 0,
            photo_urls: photoUrls,
            media_gallery: mediaGallery,
            photo_authors: photoAuthors,
            distance_km: opts?.distanceKm ?? null,
            related_route_ids: opts?.relatedRouteIds ?? [],
        };
    }

    /**
     * Verilen mekanların durak olarak geçtiği yayınlanmış (PUBLISHED) rota ID'lerini gruplar.
     */
    async getRelatedPublishedRouteIdsMap(
        placeIds: string[],
    ): Promise<Map<string, string[]>> {
        const result = new Map<string, string[]>();
        const uniquePlaceIds = Array.from(
            new Set(placeIds.filter((id): id is string => Boolean(id))),
        );
        if (
            uniquePlaceIds.length === 0 ||
            !this.routeStopRepo ||
            !this.routeRepo ||
            typeof this.routeStopRepo.find !== 'function' ||
            typeof this.routeRepo.find !== 'function'
        ) {
            return result;
        }

        const stops = await this.routeStopRepo.find({
            where: { place_id: In(uniquePlaceIds) },
        });
        if (!Array.isArray(stops) || stops.length === 0) {
            return result;
        }

        const candidateRouteIds = Array.from(
            new Set(
                stops
                    .map((s) => s.route_id)
                    .filter((id): id is string => Boolean(id)),
            ),
        );
        if (candidateRouteIds.length === 0) {
            return result;
        }

        const publishedRoutes = await this.routeRepo.find({
            where: {
                id: In(candidateRouteIds),
                status: RouteStatus.PUBLISHED,
            },
        });
        const publishedRouteIdSet = new Set(
            (Array.isArray(publishedRoutes) ? publishedRoutes : [])
                .filter((r) => r.status === RouteStatus.PUBLISHED)
                .map((r) => r.id),
        );

        for (const stop of stops) {
            if (!publishedRouteIdSet.has(stop.route_id)) {
                continue;
            }
            const existing = result.get(stop.place_id) ?? [];
            if (!existing.includes(stop.route_id)) {
                existing.push(stop.route_id);
            }
            result.set(stop.place_id, existing);
        }

        return result;
    }

    private calculateDistanceKm(
        fromLat: number,
        fromLng: number,
        place: Place,
    ): number | null {
        const coords = place.location?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) {
            return null;
        }
        const [placeLng, placeLat] = coords;
        if (!Number.isFinite(placeLat) || !Number.isFinite(placeLng)) {
            return null;
        }

        const toRad = (deg: number) => (deg * Math.PI) / 180;
        const dLat = toRad(placeLat - fromLat);
        const dLng = toRad(placeLng - fromLng);
        const a =
            Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(toRad(fromLat)) *
                Math.cos(toRad(placeLat)) *
                Math.sin(dLng / 2) *
                Math.sin(dLng / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return Math.round(6371 * c * 100) / 100;
    }

    private splitCommaTokens(raw?: string): string[] {
        if (!raw) return [];
        return raw
            .split(',')
            .map((token) => token.trim())
            .filter((token) => {
                const lower = token.toLowerCase().replace(/\u0307/g, '');
                return Boolean(lower) && lower !== 'all' && lower !== 'tümü';
            });
    }

    private applyGeographyFilters(
        qb: SelectQueryBuilder<Place>,
        filters: {
            continent?: string;
            continents?: string;
            regions?: string;
            country_code?: string;
            country_codes?: string;
            city?: string;
            cities?: string;
            district?: string;
            districts?: string;
        },
    ): void {
        const hasContinentParam = Boolean(
            filters.continent?.trim() || filters.continents?.trim(),
        );
        const hasRegionsParam = Boolean(filters.regions?.trim());
        const hasMultiCountriesParam = Boolean(filters.country_codes?.trim());
        const hasMultiCitiesParam = Boolean(filters.cities?.trim());
        const hasMultiDistrictsParam = Boolean(filters.districts?.trim());
        const isMultiPillMode =
            hasContinentParam ||
            hasRegionsParam ||
            hasMultiCountriesParam ||
            hasMultiCitiesParam ||
            hasMultiDistrictsParam;

        if (!isMultiPillMode) {
            if (filters.city?.trim()) {
                const singleCityVariants = Array.from(
                    new Set(
                        expandCityFilterVariants(filters.city).map((v) =>
                            v.toLowerCase(),
                        ),
                    ),
                );
                if (singleCityVariants.length > 0) {
                    qb.andWhere(
                        `(place.city ILIKE :city OR LOWER(place.city) IN (:...singleCityVariants) OR normalize_search_text(COALESCE(place.city, '')) IN (:...singleCityVariants))`,
                        {
                            city: filters.city.trim(),
                            singleCityVariants,
                        },
                    );
                } else {
                    qb.andWhere('place.city ILIKE :city', {
                        city: filters.city.trim(),
                    });
                }
            }
            if (filters.country_code?.trim()) {
                const { codes } = parseMultiCountryFilter(filters.country_code);
                if (codes.length > 0) {
                    qb.andWhere(
                        'UPPER(place.country_code) IN (:...singleCountryCodes)',
                        { singleCountryCodes: codes },
                    );
                }
            }
            if (filters.district?.trim()) {
                qb.andWhere('place.district ILIKE :district', {
                    district: filters.district.trim(),
                });
            }
        } else {
            const countryCodesSet = new Set<string>();

            const continentInputs = [
                filters.continent,
                filters.continents,
            ].filter((v): v is string => Boolean(v && v.trim()));
            for (const continent of parseMultiContinentFilter(
                continentInputs,
            )) {
                const { codes } = getContinentCountryMatchers(continent);
                for (const code of codes) {
                    countryCodesSet.add(code);
                }
            }

            if (filters.regions?.trim()) {
                const regionMatchers = resolveRegionCountryMatchers(
                    filters.regions,
                );
                for (const code of regionMatchers.codes) {
                    countryCodesSet.add(code);
                }
            }

            const countryInputs = [
                filters.country_code,
                filters.country_codes,
            ].filter((v): v is string => Boolean(v && v.trim()));
            if (countryInputs.length > 0) {
                const countryMatchers = parseMultiCountryFilter(countryInputs);
                for (const code of countryMatchers.codes) {
                    countryCodesSet.add(code);
                }
            }

            const cityTokens = [
                ...this.splitCommaTokens(filters.cities),
                ...this.splitCommaTokens(filters.city),
            ];
            const citiesLowerSet = new Set<string>();
            for (const variant of expandCityFilterVariants(cityTokens)) {
                citiesLowerSet.add(variant.toLowerCase());
                citiesLowerSet.add(variant.toLocaleLowerCase('tr-TR'));
                citiesLowerSet.add(
                    variant.toLowerCase().replace(/\u0307/g, ''),
                );
            }

            const districtTokens = [
                ...this.splitCommaTokens(filters.districts),
                ...this.splitCommaTokens(filters.district),
            ];
            const districtsLowerSet = new Set<string>();
            for (const token of districtTokens) {
                districtsLowerSet.add(token.toLowerCase());
                districtsLowerSet.add(token.toLocaleLowerCase('tr-TR'));
                districtsLowerSet.add(
                    token.toLowerCase().replace(/\u0307/g, ''),
                );
                const asciiNorm = this.normalizePlaceText(token);
                if (asciiNorm) {
                    districtsLowerSet.add(asciiNorm);
                }
            }

            const requestedContinentTokens = [
                ...this.splitCommaTokens(filters.continent),
                ...this.splitCommaTokens(filters.continents),
            ].filter((t) => t.toLowerCase() !== 'global');
            const requestedRegionTokens = this.splitCommaTokens(
                filters.regions,
            );
            const requestedCountryTokens = [
                ...this.splitCommaTokens(filters.country_code),
                ...this.splitCommaTokens(filters.country_codes),
            ];
            const hasNonGlobalLocationRequest =
                requestedContinentTokens.length > 0 ||
                requestedRegionTokens.length > 0 ||
                requestedCountryTokens.length > 0 ||
                cityTokens.length > 0 ||
                districtTokens.length > 0;

            const geoCountryCodes = Array.from(countryCodesSet);
            const geoCitiesLower = Array.from(citiesLowerSet);
            const geoDistrictsLower = Array.from(districtsLowerSet);

            const orClauses: string[] = [];
            const geoParams: Record<string, unknown> = {};

            if (geoCountryCodes.length > 0) {
                orClauses.push(
                    'UPPER(place.country_code) IN (:...geoCountryCodes)',
                );
                geoParams.geoCountryCodes = geoCountryCodes;
            }
            if (geoCitiesLower.length > 0) {
                orClauses.push(
                    `LOWER(place.city) IN (:...geoCitiesLower) OR normalize_search_text(COALESCE(place.city, '')) IN (:...geoCitiesLower)`,
                );
                geoParams.geoCitiesLower = geoCitiesLower;
            }
            if (geoDistrictsLower.length > 0) {
                orClauses.push(
                    `LOWER(place.district) IN (:...geoDistrictsLower) OR normalize_search_text(COALESCE(place.district, '')) IN (:...geoDistrictsLower)`,
                );
                geoParams.geoDistrictsLower = geoDistrictsLower;
            }

            if (orClauses.length > 0) {
                qb.andWhere(`(${orClauses.join(' OR ')})`, geoParams);
            } else if (hasNonGlobalLocationRequest) {
                qb.andWhere('1 = 0');
            }
        }
    }

    private hasPlacePhoto(place: {
        photo_urls?: unknown;
        media_gallery?: unknown;
    }): boolean {
        if (
            Array.isArray(place.photo_urls) &&
            place.photo_urls.some(
                (url) => typeof url === 'string' && url.trim().length > 0,
            )
        ) {
            return true;
        }
        if (
            Array.isArray(place.media_gallery) &&
            place.media_gallery.some(
                (item) =>
                    Boolean(item) &&
                    typeof item === 'object' &&
                    typeof (item as { url?: unknown }).url === 'string' &&
                    ((item as { url: string }).url?.trim().length ?? 0) > 0,
            )
        ) {
            return true;
        }
        return false;
    }

    private applyHasPhotoFilter(qb: SelectQueryBuilder<Place>): void {
        qb.andWhere(
            `(jsonb_array_length(COALESCE(place.photo_urls, '[]'::jsonb)) > 0 OR jsonb_array_length(COALESCE(place.media_gallery, '[]'::jsonb)) > 0)`,
        );
    }

    /**
     * TRD 4.1: DB-First PostGIS + Çoklu Dil JSONB + Trigram Fuzzy Arama Sorgusu
     * Kullanıcıya iki ayrı arama modu sunar:
     * 1 - NEARBY ("Yakınımdaki Konumları Göster")
     * 2 - GLOBAL ("Konum Bağımsız Genel Arama")
     * Not: Kapalı mekanlar da sonuçlarda gösterilir (gereksiz Google API çağrısını önlemek için),
     * ancak aktif mekanların altında sıralanır ve status_warning / opening_hours_warning ile döner.
     */
    async searchPlaces(dto: SearchPlacesQueryDto, currentUser?: User | null) {
        const apiKey = this.configService
            ?.get<string>('googlePlaces.apiKey')
            ?.trim();
        if (apiKey) {
            await this.cleanUnreferencedMockPlacesOnce(apiKey);
        }

        const userLanguage = dto.lang || 'tr';
        const limit = dto.limit ?? 20;
        const searchMode =
            dto.search_mode ??
            (dto.lat !== undefined && dto.lng !== undefined
                ? 'NEARBY'
                : 'GLOBAL');

        const qb = this.placeRepo.createQueryBuilder('place');
        this.applyHasPhotoFilter(qb);

        if (dto.q && dto.q.trim().length > 0) {
            const searchQuery = dto.q.trim();
            // Hem tam alt kelime (ILIKE/LIKE) hem de yazım hatası toleranslı Trigram (word_similarity >= 0.3) araması
            qb.andWhere(
                `(
                    normalize_search_text(place.default_name) LIKE '%' || normalize_search_text(:rawQ) || '%'
                    OR normalize_search_text(COALESCE(place.name_translations ->> :lang, '')) LIKE '%' || normalize_search_text(:rawQ) || '%'
                    OR normalize_search_text(COALESCE(place.name_translations::text, '')) LIKE '%' || normalize_search_text(:rawQ) || '%'
                    OR word_similarity(normalize_search_text(:rawQ), normalize_search_text(place.default_name)) >= 0.3
                    OR word_similarity(normalize_search_text(:rawQ), normalize_search_text(COALESCE(place.name_translations ->> :lang, ''))) >= 0.3
                )`,
                { rawQ: searchQuery, lang: userLanguage },
            );
        }

        // Yalnızca NEARBY ("Yakınımdaki Konumları Göster") seçildiğinde konum yarıçapı filtresi uygulanır;
        // GLOBAL ("Konum Bağımsız Genel Arama") modunda tüm veritabanında konum kısıtsız aranır.
        if (
            searchMode === 'NEARBY' &&
            dto.lat !== undefined &&
            dto.lng !== undefined
        ) {
            const radiusInMeters = dto.radius ?? 5000;
            qb.andWhere(
                `ST_DWithin(place.location, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography, :radius)`,
                { lng: dto.lng, lat: dto.lat, radius: radiusInMeters },
            );
        }

        this.applyGeographyFilters(qb, dto);

        const normalizedCategory = normalizeUiCategory(dto.ui_category);
        if (normalizedCategory) {
            qb.andWhere('place.ui_category = :uiCategory', {
                uiCategory: normalizedCategory,
            });
        }

        if (dto.google_type) {
            qb.andWhere(`place.google_types @> :googleType::jsonb`, {
                googleType: JSON.stringify([dto.google_type]),
            });
        }

        if (dto.vibe) {
            qb.andWhere(`place.community_vibes ? :vibe`, { vibe: dto.vibe });
        }

        // Önce ACTIVE olanlar, sonra benzerlik skoru, mesafe (NEARBY) ve verified_hype_score
        qb.orderBy(
            `CASE WHEN place.status = 'ACTIVE' THEN 0 ELSE 1 END`,
            'ASC',
        );

        if (dto.q && dto.q.trim().length > 0) {
            qb.addOrderBy(
                `GREATEST(
                    word_similarity(normalize_search_text(:rawQ), normalize_search_text(place.default_name)),
                    word_similarity(normalize_search_text(:rawQ), normalize_search_text(COALESCE(place.name_translations ->> :lang, '')))
                )`,
                'DESC',
            ).addOrderBy('place.verified_hype_score', 'DESC');
        } else if (
            searchMode === 'NEARBY' &&
            dto.lat !== undefined &&
            dto.lng !== undefined
        ) {
            qb.addOrderBy(
                'ST_Distance(place.location, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography)',
                'ASC',
            ).addOrderBy('place.verified_hype_score', 'DESC');
        } else {
            qb.addOrderBy('place.verified_hype_score', 'DESC');
        }

        let places: Place[];
        let totalCount: number;
        const limitedQb = qb.limit(limit);
        if (typeof limitedQb.getManyAndCount === 'function') {
            [places, totalCount] = await limitedQb.getManyAndCount();
        } else {
            places = await limitedQb.getMany();
            totalCount = places.length;
        }
        const rawFetchedCount = places.length;
        places = places.filter((p) => this.hasPlacePhoto(p));
        const filteredOutCount = rawFetchedCount - places.length;
        if (filteredOutCount > 0) {
            totalCount = Math.max(0, totalCount - filteredOutCount);
        }
        const placeIds = places.map((p) => p.id);
        const [flaggedMap, relatedRouteIdsMap] = await Promise.all([
            this.getFlaggedListMapForUser(currentUser?.id, placeIds),
            this.getRelatedPublishedRouteIdsMap(placeIds),
        ]);

        const hasCoordinates = dto.lat !== undefined && dto.lng !== undefined;
        const enrichedItems = places.map((place) => {
            const flaggedInListIds = flaggedMap.get(place.id) ?? [];
            const distanceKm = hasCoordinates
                ? this.calculateDistanceKm(dto.lat!, dto.lng!, place)
                : null;
            return {
                ...place,
                ...this.enrichPlaceDiscoveryFields(place, {
                    distanceKm,
                    relatedRouteIds: relatedRouteIdsMap.get(place.id) ?? [],
                }),
                is_flagged: flaggedInListIds.length > 0,
                flagged_in_list_ids: flaggedInListIds,
                ...this.buildPlaceWarnings(place),
            };
        });

        const trimmedQueryLength = dto.q?.trim().length ?? 0;

        return {
            search_mode: searchMode,
            items: enrichedItems,
            count: enrichedItems.length,
            total_count: Math.max(totalCount, enrichedItems.length),
            can_fetch_from_google: trimmedQueryLength >= 3,
            min_google_query_length: 3,
            google_fetch_prompt:
                "Aradığınız mekanı bulamadınız mı? Google Haritalar'da Ara",
        };
    }

    /**
     * Arama ekranı ilk açıldığında (henüz arama yapılmadan önce) aşağı doğru Infinite Scroll (Sonsuz Kaydırma)
     * olarak akan mekan vitrini. Kullanıcının daha önce tercih ettiği (rotalarına eklediği veya flag'lediği)
     * mekan kategorileri ve vibe'ları öncelikli olacak şekilde rastgele keşif mekanlarıyla harmanlanır.
     */
    async getPersonalizedPlacesFeed(
        query: PlacesFeedQueryDto,
        currentUser?: User | null,
    ) {
        const page = query.page ?? 1;
        const limit = query.limit ?? 10;
        const offset = (page - 1) * limit;
        const seed = query.seed?.trim() || 'been_here_default_seed';

        const preferredCategories = new Set<string>();
        const interactedPlaceIds = new Set<string>();

        if (currentUser?.id) {
            if (this.placeListItemRepo) {
                const flaggedItems = await this.placeListItemRepo.find({
                    where: { user_id: currentUser.id },
                    take: 50,
                });
                for (const fi of flaggedItems) {
                    interactedPlaceIds.add(fi.place_id);
                }
            }

            if (this.routeRepo && this.routeStopRepo) {
                const userRoutes = await this.routeRepo.find({
                    where: { user_id: currentUser.id },
                    take: 20,
                });
                const routeIds = userRoutes.map((r) => r.id);
                if (routeIds.length > 0) {
                    const userStops = await this.routeStopRepo.find({
                        where: { route_id: In(routeIds) },
                        take: 100,
                    });
                    for (const st of userStops) {
                        interactedPlaceIds.add(st.place_id);
                    }
                }
            }

            if (interactedPlaceIds.size > 0) {
                const pastPlaces = await this.placeRepo.find({
                    where: { id: In(Array.from(interactedPlaceIds)) },
                });
                for (const pp of pastPlaces) {
                    if (pp.ui_category) {
                        preferredCategories.add(pp.ui_category);
                    }
                }
            }
        }

        const apiKey = this.configService
            ?.get<string>('googlePlaces.apiKey')
            ?.trim();
        if (apiKey) {
            await this.cleanUnreferencedMockPlacesOnce(apiKey);
        }

        const qb = this.placeRepo
            .createQueryBuilder('place')
            .where('place.status = :status', { status: PlaceStatus.ACTIVE });

        this.applyHasPhotoFilter(qb);
        this.applyGeographyFilters(qb, query);

        const normalizedCategory = normalizeUiCategory(query.ui_category);
        if (normalizedCategory) {
            qb.andWhere('place.ui_category = :uiCategory', {
                uiCategory: normalizedCategory,
            });
        }

        if (query.vibe?.trim()) {
            qb.andWhere('place.community_vibes ? :vibe', {
                vibe: query.vibe.trim(),
            });
        }

        const preferredCategoryList = Array.from(preferredCategories);
        if (preferredCategoryList.length > 0) {
            qb.orderBy(
                `CASE WHEN place.ui_category IN (:...preferredCategories) THEN 0 ELSE 1 END`,
                'ASC',
            ).setParameter('preferredCategories', preferredCategoryList);
            qb.addOrderBy('md5(place.id::text || :seed)', 'ASC').setParameter(
                'seed',
                seed,
            );
        } else {
            qb.orderBy('md5(place.id::text || :seed)', 'ASC').setParameter(
                'seed',
                seed,
            );
        }

        let places: Place[];
        let totalCount: number;
        let hasMore: boolean;
        const pagedQb = qb.skip(offset).take(limit);
        if (typeof pagedQb.getManyAndCount === 'function') {
            [places, totalCount] = await pagedQb.getManyAndCount();
            hasMore = offset + places.length < totalCount;
        } else {
            places = await pagedQb.getMany();
            totalCount = offset + places.length;
            hasMore = places.length === limit;
        }
        const rawFetchedCount = places.length;
        places = places.filter((p) => this.hasPlacePhoto(p));
        const filteredOutCount = rawFetchedCount - places.length;
        if (filteredOutCount > 0) {
            totalCount = Math.max(0, totalCount - filteredOutCount);
            hasMore = offset + places.length < totalCount;
        }
        const placeIds = places.map((p) => p.id);
        const [flaggedMap, relatedRouteIdsMap] = await Promise.all([
            this.getFlaggedListMapForUser(currentUser?.id, placeIds),
            this.getRelatedPublishedRouteIdsMap(placeIds),
        ]);

        const enrichedItems = places.map((place) => {
            const flaggedInListIds = flaggedMap.get(place.id) ?? [];
            return {
                ...place,
                ...this.enrichPlaceDiscoveryFields(place, {
                    relatedRouteIds: relatedRouteIdsMap.get(place.id) ?? [],
                }),
                is_flagged: flaggedInListIds.length > 0,
                flagged_in_list_ids: flaggedInListIds,
                is_preferred_category: preferredCategories.has(
                    place.ui_category,
                ),
                ...this.buildPlaceWarnings(place),
            };
        });

        return {
            page,
            limit,
            seed,
            has_more: hasMore,
            prioritized_categories: preferredCategoryList,
            items: enrichedItems,
            count: enrichedItems.length,
            total_count: Math.max(totalCount, enrichedItems.length),
        };
    }

    /**
     * Mekan kartındaki sekme veya çekmecede gösterilecek olan "Bu Mekanın İlintili Olduğu Rotalar" (PUBLISHED).
     */
    async getPlaceRelatedRoutes(
        placeId: string,
        query: PlaceRelatedRoutesQueryDto,
    ) {
        await this.findById(placeId, false);

        if (!this.routeRepo || !this.routeStopRepo) {
            return {
                place_id: placeId,
                items: [],
                count: 0,
            };
        }

        const page = query.page ?? 1;
        const limit = query.limit ?? 10;
        const offset = (page - 1) * limit;
        const shadowbanThreshold = this.configService.get<number>(
            'quotas.trustScoreShadowbanThreshold',
            50,
        );

        const matchingStops = await this.routeStopRepo.find({
            where: { place_id: placeId },
        });
        const candidateRouteIds = Array.from(
            new Set(matchingStops.map((s) => s.route_id)),
        );

        if (candidateRouteIds.length === 0) {
            return {
                place_id: placeId,
                page,
                limit,
                has_more: false,
                items: [],
                count: 0,
            };
        }

        const qb = this.routeRepo
            .createQueryBuilder('route')
            .innerJoin(User, 'creator', 'creator.id = route.user_id')
            .where('route.id IN (:...candidateRouteIds)', { candidateRouteIds })
            .andWhere('route.status = :status', {
                status: RouteStatus.PUBLISHED,
            })
            .andWhere('creator.trust_score >= :shadowbanThreshold', {
                shadowbanThreshold,
            })
            .orderBy('route.is_boosted', 'DESC')
            .addOrderBy('route.fork_count', 'DESC')
            .addOrderBy('route.swipe_right_count', 'DESC')
            .addOrderBy('route.created_at', 'DESC')
            .skip(offset)
            .take(limit);

        const routes = await qb.getMany();

        const enrichedRoutes = await Promise.all(
            routes.map(async (r) => {
                const stops = await this.routeStopRepo!.find({
                    where: { route_id: r.id },
                    order: { order_index: 'ASC' },
                });
                const topPlaceIds = stops.slice(0, 7).map((s) => s.place_id);
                const places =
                    topPlaceIds.length > 0
                        ? await this.placeRepo.find({
                              where: { id: In(topPlaceIds) },
                          })
                        : [];
                const placeNameMap = new Map(
                    places.map((p) => [p.id, p.default_name]),
                );
                const previewPlaceNames = topPlaceIds
                    .map((pid) => placeNameMap.get(pid))
                    .filter((name): name is string => Boolean(name));

                return {
                    ...r,
                    preview_place_names: previewPlaceNames,
                    total_stops_count: stops.length,
                };
            }),
        );

        return {
            place_id: placeId,
            page,
            limit,
            has_more: enrichedRoutes.length === limit,
            items: enrichedRoutes,
            count: enrichedRoutes.length,
        };
    }

    /**
     * Manifesto 5.1.2: Yakındaki Benzer Noktalar ve Konum Bazlı Keşif (Contextual Nearby Discovery)
     * Keşif önerilerinde sadece ACTIVE mekanlar önerilir ve çalışma günü uyarıları eklenir.
     */
    async findNearbyContextual(placeId: string, query: NearbyPlacesQueryDto) {
        const basePlace = await this.findById(placeId, false);
        const [lng, lat] = basePlace.location.coordinates;
        const radius = query.radius ?? 3000;
        const limit = query.limit ?? 15;

        const qb = this.placeRepo
            .createQueryBuilder('place')
            .where('place.status = :status', { status: PlaceStatus.ACTIVE })
            .andWhere('place.id != :placeId', { placeId: basePlace.id })
            .andWhere('place.ui_category = :uiCategory', {
                uiCategory: basePlace.ui_category,
            })
            .andWhere(
                `ST_DWithin(place.location, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography, :radius)`,
                { lng, lat, radius },
            );

        this.applyHasPhotoFilter(qb);
        qb.orderBy('place.verified_hype_score', 'DESC').limit(limit);

        const nearbyRaw = await qb.getMany();
        const nearby = nearbyRaw.filter((p) => {
            if (!this.hasPlacePhoto(p)) {
                return false;
            }
            const coords = p.location?.coordinates;
            if (!Array.isArray(coords) || coords.length < 2) {
                return true;
            }
            return !this.arePlacesNearDuplicates(
                {
                    name: basePlace.default_name,
                    lat,
                    lng,
                    city: basePlace.city,
                    district: basePlace.district,
                },
                {
                    name: p.default_name,
                    lat: coords[1],
                    lng: coords[0],
                    city: p.city,
                    district: p.district,
                },
            );
        });
        const relatedRouteIdsMap = await this.getRelatedPublishedRouteIdsMap(
            nearby.map((p) => p.id),
        );
        const enrichedNearby = nearby.map((p) => ({
            ...p,
            ...this.enrichPlaceDiscoveryFields(p, {
                distanceKm: this.calculateDistanceKm(lat, lng, p),
                relatedRouteIds: relatedRouteIdsMap.get(p.id) ?? [],
            }),
            ...this.buildPlaceWarnings(p),
        }));

        return {
            base_place_id: basePlace.id,
            ui_category: basePlace.ui_category,
            radius_meters: radius,
            items: enrichedNearby,
            count: enrichedNearby.length,
            can_fetch_from_google: false,
        };
    }

    /**
     * TRD 4.2 Adım 3: Mekan Detayı + 30 Günlük Lazy Refresh
     */
    async findById(
        id: string,
        triggerLazyRefresh = true,
    ): Promise<Place & PlaceWarningsInfo & PlaceDiscoveryEnrichedFields> {
        const place = await this.placeRepo.findOne({ where: { id } });
        if (!place) {
            throw new NotFoundException('Mekan bulunamadı.');
        }

        if (triggerLazyRefresh && this.isPlaceStale(place.last_synced_at)) {
            void this.enqueueLazyRefresh(place.id, place.google_place_id);
        }

        const relatedRouteIdsMap = await this.getRelatedPublishedRouteIdsMap([
            place.id,
        ]);

        return {
            ...place,
            ...this.enrichPlaceDiscoveryFields(place, {
                relatedRouteIds: relatedRouteIdsMap.get(place.id) ?? [],
            }),
            ...this.buildPlaceWarnings(place),
        };
    }

    private isPlaceStale(lastSyncedAt: Date): boolean {
        const refreshDays = this.configService.get<number>(
            'googlePlaces.lazyRefreshDays',
            30,
        );
        const thresholdMs = refreshDays * 24 * 60 * 60 * 1000;
        return Date.now() - new Date(lastSyncedAt).getTime() > thresholdMs;
    }

    private async enqueueLazyRefresh(
        placeId: string,
        googlePlaceId: string,
    ): Promise<void> {
        try {
            if (this.placeRefreshQueue) {
                await this.placeRefreshQueue.add(
                    'refresh-place-data',
                    { placeId, googlePlaceId },
                    {
                        jobId: `refresh-${placeId}`,
                        removeOnComplete: true,
                        removeOnFail: 10,
                    },
                );
                return;
            }
        } catch (err) {
            this.logger.warn(
                `BullMQ enqueue failed for place ${placeId}, falling back to async refresh: ${
                    err instanceof Error ? err.message : String(err)
                }`,
            );
        }

        // Fallback if Redis/BullMQ is unavailable
        setImmediate(() => {
            this.refreshPlaceFromGoogle(placeId).catch((e) =>
                this.logger.warn(`Async place refresh error: ${String(e)}`),
            );
        });
    }

    private extractEditorialSummary(
        rawPayload?: Record<string, unknown> | null,
    ): string | null {
        if (!rawPayload || typeof rawPayload !== 'object') {
            return null;
        }
        const editorial = rawPayload.editorialSummary;
        if (
            editorial &&
            typeof editorial === 'object' &&
            'text' in editorial &&
            typeof (editorial as { text?: unknown }).text === 'string'
        ) {
            const text = (editorial as { text: string }).text.trim();
            return text || null;
        }
        return null;
    }

    /**
     * TRD 4.2: Kullanıcı tetiklemeli Google Places API çağrısı ve JSONB Upsert
     * Tek harfli ("A" vb.) aramaların Google Places API'den binlerce alakasız mekan döndürmesini
     * önlemek için en az 3 karakterli arama metni zorunludur.
     */
    async fetchAndUpsertFromGoogle(
        dto: FetchGooglePlacesDto,
    ): Promise<
        Array<Place & PlaceWarningsInfo & PlaceDiscoveryEnrichedFields>
    > {
        const trimmedQuery = dto.query?.trim() ?? '';
        if (trimmedQuery.length < 3) {
            throw new BadRequestException(
                'Google Haritalar araması için lütfen en az 3 karakterli bir mekan adı girin.',
            );
        }

        const lang = dto.lang || 'tr';
        const candidates = await this.callGooglePlacesApi(
            {
                ...dto,
                query: trimmedQuery,
            },
            lang,
        );
        const results: Place[] = [];

        for (const candidate of candidates) {
            if (
                !this.hasPlacePhoto({
                    photo_urls: candidate.photo_urls,
                    media_gallery: candidate.media_gallery,
                })
            ) {
                continue;
            }
            const upserted = await this.upsertSingleGoogleCandidate(
                candidate,
                lang,
                trimmedQuery,
            );
            if (this.hasPlacePhoto(upserted)) {
                results.push(upserted);
            }
        }

        const relatedRouteIdsMap = await this.getRelatedPublishedRouteIdsMap(
            results.map((p) => p.id),
        );
        const hasCoordinates = dto.lat !== undefined && dto.lng !== undefined;

        return results.map((place) => ({
            ...place,
            ...this.enrichPlaceDiscoveryFields(place, {
                distanceKm: hasCoordinates
                    ? this.calculateDistanceKm(dto.lat!, dto.lng!, place)
                    : null,
                relatedRouteIds: relatedRouteIdsMap.get(place.id) ?? [],
            }),
            ...this.buildPlaceWarnings(place),
        }));
    }

    async upsertSingleGoogleCandidate(
        candidate: GooglePlaceCandidate,
        userLang: string,
        searchedQuery?: string,
    ): Promise<Place> {
        let existing = await this.placeRepo.findOne({
            where: { google_place_id: candidate.google_place_id },
        });

        if (
            !existing &&
            typeof this.placeRepo?.find === 'function' &&
            Number.isFinite(candidate.lat) &&
            Number.isFinite(candidate.lng)
        ) {
            try {
                const targetCountry =
                    candidate.country_code?.trim().toUpperCase() || 'TR';
                const nearbyCandidates = await this.placeRepo.find({
                    where: {
                        country_code: targetCountry,
                        status: PlaceStatus.ACTIVE,
                    },
                    take: 200,
                });
                if (Array.isArray(nearbyCandidates)) {
                    existing =
                        nearbyCandidates.find((p) => {
                            const coords = p.location?.coordinates;
                            if (!Array.isArray(coords) || coords.length < 2) {
                                return false;
                            }
                            return this.arePlacesNearDuplicates(
                                {
                                    name: candidate.name,
                                    lat: candidate.lat,
                                    lng: candidate.lng,
                                    city: candidate.city,
                                    district: candidate.district,
                                },
                                {
                                    name: p.default_name,
                                    lat: coords[1],
                                    lng: coords[0],
                                    city: p.city,
                                    district: p.district,
                                },
                            );
                        }) ?? null;
                }
            } catch {
                // Ignore fallback lookup errors in minimal mocks
            }
        }

        const newStatus = this.mapBusinessStatusToPlaceStatus(
            candidate.business_status,
        );
        const uiCategory = this.mapGoogleTypesToUiCategory(candidate.types);
        const parsedOpeningHours = this.parseOpeningHours(
            candidate.weekday_descriptions,
        );
        const resolvedSummary =
            candidate.short_summary?.trim() ||
            this.extractEditorialSummary(candidate.raw_payload) ||
            null;
        const resolvedCategoryLabel =
            candidate.category_label?.trim() ||
            this.resolveCategoryLabel({
                category_label: null,
                ui_category: uiCategory,
                google_types: candidate.types,
            });
        const resolvedRating =
            candidate.average_rating ??
            (typeof candidate.raw_payload?.rating === 'number'
                ? candidate.raw_payload.rating
                : 0);
        const resolvedVisitCount = candidate.verified_visit_count ?? 0;
        const resolvedMediaGallery = Array.isArray(candidate.media_gallery)
            ? candidate.media_gallery
            : [];
        const resolvedPhotoUrls =
            Array.isArray(candidate.photo_urls) &&
            candidate.photo_urls.length > 0
                ? candidate.photo_urls
                : resolvedMediaGallery.map((m) => m.url);

        const cleanQueryAlias = searchedQuery?.trim() || '';
        const shouldStoreAlias =
            cleanQueryAlias.length >= 2 &&
            this.normalizePlaceText(cleanQueryAlias) !==
                this.normalizePlaceText(candidate.name);

        if (existing) {
            const nextTranslations: Record<string, string> = {
                ...(existing.name_translations || {}),
                [userLang]: candidate.name,
            };
            if (shouldStoreAlias) {
                const prevAlias = nextTranslations.alias?.trim() || '';
                if (
                    !prevAlias
                        .toLowerCase()
                        .includes(cleanQueryAlias.toLowerCase())
                ) {
                    nextTranslations.alias = prevAlias
                        ? `${prevAlias}, ${cleanQueryAlias}`
                        : cleanQueryAlias;
                }
            }
            existing.name_translations = nextTranslations;
            existing.google_types = Array.from(
                new Set([...(existing.google_types || []), ...candidate.types]),
            );
            existing.ui_category = uiCategory;
            existing.status = newStatus;
            if (candidate.country_code?.trim()) {
                existing.country_code = candidate.country_code
                    .trim()
                    .toUpperCase();
            } else if (!existing.country_code) {
                existing.country_code = 'TR';
            }
            if (candidate.city?.trim()) {
                existing.city = candidate.city.trim();
            } else if (existing.city === undefined) {
                existing.city = null;
            }
            if (candidate.district?.trim()) {
                existing.district = candidate.district.trim();
            } else if (existing.district === undefined) {
                existing.district = null;
            }
            if (!existing.short_summary?.trim() && resolvedSummary) {
                existing.short_summary = resolvedSummary;
            }
            if (!existing.category_label?.trim() && resolvedCategoryLabel) {
                existing.category_label = resolvedCategoryLabel;
            }
            if (resolvedRating > 0) {
                existing.average_rating = resolvedRating;
            } else if (existing.average_rating == null) {
                existing.average_rating = 0;
            }
            if (resolvedPhotoUrls.length > 0) {
                existing.photo_urls = resolvedPhotoUrls;
            } else if (!Array.isArray(existing.photo_urls)) {
                existing.photo_urls = [];
            }
            if (resolvedMediaGallery.length > 0) {
                existing.media_gallery = resolvedMediaGallery;
            } else if (!Array.isArray(existing.media_gallery)) {
                existing.media_gallery = [];
            }
            if (parsedOpeningHours) {
                existing.opening_hours = parsedOpeningHours;
            }
            existing.raw_google_payload = candidate.raw_payload;
            existing.last_synced_at = new Date();
            const savedExisting = await this.placeRepo.save(existing);
            if (this.geographyService) {
                await this.geographyService.ensureGeographyFromPlace({
                    country_code: savedExisting.country_code,
                    country_name: candidate.country_name ?? null,
                    city: savedExisting.city,
                    district: savedExisting.district,
                    lang: userLang,
                    image_url: savedExisting.photo_urls?.[0] ?? null,
                });
            }
            return savedExisting;
        }

        const initialTranslations: Record<string, string> = {
            [userLang]: candidate.name,
        };
        if (shouldStoreAlias) {
            initialTranslations.alias = cleanQueryAlias;
        }

        const created = this.placeRepo.create({
            google_place_id: candidate.google_place_id,
            default_name: candidate.name,
            name_translations: initialTranslations,
            location: {
                type: 'Point',
                coordinates: [candidate.lng, candidate.lat],
            },
            country_code: candidate.country_code?.trim().toUpperCase() || 'TR',
            city: candidate.city?.trim() || null,
            district: candidate.district?.trim() || null,
            google_types: candidate.types,
            ui_category: uiCategory,
            short_summary: resolvedSummary,
            category_label: resolvedCategoryLabel,
            average_rating: resolvedRating,
            verified_visit_count: resolvedVisitCount,
            photo_urls: resolvedPhotoUrls,
            media_gallery: resolvedMediaGallery,
            is_from_google_fallback: true,
            community_vibes: {},
            community_warnings: {},
            verified_hype_score: 0,
            status: newStatus,
            opening_hours: parsedOpeningHours,
            raw_google_payload: candidate.raw_payload,
            last_synced_at: new Date(),
        });

        const savedCreated = await this.placeRepo.save(created);
        if (this.geographyService) {
            await this.geographyService.ensureGeographyFromPlace({
                country_code: savedCreated.country_code,
                country_name: candidate.country_name ?? null,
                city: savedCreated.city,
                district: savedCreated.district,
                lang: userLang,
                image_url: savedCreated.photo_urls?.[0] ?? null,
            });
        }
        return savedCreated;
    }

    /**
     * Arka planda 30 günlük Lazy Refresh işleyicisi (Soft-Delete, Place Status ve Çalışma Günleri uyumlu)
     */
    async refreshPlaceFromGoogle(placeId: string): Promise<Place | null> {
        const place = await this.placeRepo.findOne({ where: { id: placeId } });
        if (!place) {
            return null;
        }

        const apiKey = this.configService
            .get<string>('googlePlaces.apiKey')
            ?.trim();
        if (apiKey) {
            try {
                const fields =
                    'id,displayName,businessStatus,types,location,regularOpeningHours,addressComponents,rating,editorialSummary,formattedAddress,photos';
                const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(
                    place.google_place_id,
                )}?fields=${fields}`;
                const response = await fetch(url, {
                    headers: {
                        'X-Goog-Api-Key': apiKey,
                        'X-Goog-Maps-Solution-ID':
                            PlacesService.GOOGLE_MAPS_SOLUTION_ID,
                    },
                });
                if (response.ok) {
                    const data =
                        (await response.json()) as GooglePlaceApiPayload;
                    place.status = this.mapBusinessStatusToPlaceStatus(
                        data.businessStatus,
                    );
                    if (
                        data.displayName?.text &&
                        data.displayName?.languageCode
                    ) {
                        place.name_translations = {
                            ...place.name_translations,
                            [data.displayName.languageCode]:
                                data.displayName.text,
                        };
                    }
                    if (Array.isArray(data.types) && data.types.length > 0) {
                        place.google_types = data.types;
                        place.ui_category = this.mapGoogleTypesToUiCategory(
                            data.types,
                        );
                    }
                    if (data.regularOpeningHours?.weekdayDescriptions) {
                        place.opening_hours = this.parseOpeningHours(
                            data.regularOpeningHours.weekdayDescriptions,
                        );
                    }
                    if (
                        Array.isArray(data.addressComponents) &&
                        data.addressComponents.length > 0
                    ) {
                        const addressMeta = this.extractAddressMetadata(
                            data.addressComponents,
                        );
                        const hasCountry = data.addressComponents.some(
                            (c) =>
                                Array.isArray(c.types) &&
                                c.types.includes('country'),
                        );
                        if (hasCountry || !place.country_code) {
                            place.country_code = addressMeta.country_code;
                        }
                        if (addressMeta.city) {
                            place.city = addressMeta.city;
                        }
                        if (addressMeta.district) {
                            place.district = addressMeta.district;
                        }
                    }
                    if (typeof data.rating === 'number' && data.rating > 0) {
                        place.average_rating = data.rating;
                    }
                    const refreshedEditorial =
                        data.editorialSummary?.text?.trim();
                    const refreshedAddress = data.formattedAddress?.trim();
                    if (refreshedEditorial) {
                        place.short_summary = refreshedEditorial;
                    } else if (
                        (!place.short_summary?.trim() ||
                            place.is_from_google_fallback) &&
                        refreshedAddress
                    ) {
                        place.short_summary = refreshedAddress;
                    }
                    if (Array.isArray(data.photos) && data.photos.length > 0) {
                        const resolvedPhotos =
                            await this.resolveGooglePlacePhotos(
                                data.photos,
                                apiKey,
                                3,
                            );
                        if (resolvedPhotos.photoUrls.length > 0) {
                            place.photo_urls = resolvedPhotos.photoUrls;
                            place.media_gallery = resolvedPhotos.mediaGallery;
                        }
                    }
                    place.raw_google_payload = data;
                }
            } catch (error) {
                this.logger.warn(
                    `Failed to refresh place ${place.google_place_id} from Google API: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
            }
        }

        place.last_synced_at = new Date();
        const savedPlace = await this.placeRepo.save(place);
        if (this.geographyService) {
            await this.geographyService.ensureGeographyFromPlace({
                country_code: savedPlace.country_code,
                city: savedPlace.city,
                district: savedPlace.district,
                lang: 'tr',
                image_url: savedPlace.photo_urls?.[0] ?? null,
            });
        }
        return savedPlace;
    }

    /**
     * Manifesto 5.1.4: Topluluk Kaynaklı Vibe Etiketleri Oylaması
     */
    async addCommunityVibes(
        placeId: string,
        dto: AddPlaceVibesDto,
    ): Promise<Place> {
        const place = await this.placeRepo.findOne({ where: { id: placeId } });
        if (!place) {
            throw new NotFoundException('Mekan bulunamadı.');
        }

        const updatedVibes: Record<string, number> = {
            ...(place.community_vibes || {}),
        };

        for (const rawVibe of dto.vibes) {
            const vibe = rawVibe.trim();
            if (!vibe) continue;
            updatedVibes[vibe] = (updatedVibes[vibe] ?? 0) + 1;
        }

        place.community_vibes = updatedVibes;
        return this.placeRepo.save(place);
    }

    /**
     * Manifesto 5.1.4: Topluluk Kaynaklı Saha Uyarıları Oylaması (Yüksek UV, Tırmanış, Yabani Yaşam vb.)
     */
    async addCommunityWarnings(
        placeId: string,
        dto: AddPlaceWarningsDto,
    ): Promise<Place> {
        const place = await this.placeRepo.findOne({ where: { id: placeId } });
        if (!place) {
            throw new NotFoundException('Mekan bulunamadı.');
        }

        const updatedWarnings: Record<string, number> = {
            ...(place.community_warnings || {}),
        };

        for (const rawWarning of dto.warnings) {
            const warning = rawWarning.trim();
            if (!warning) continue;
            updatedWarnings[warning] = (updatedWarnings[warning] ?? 0) + 1;
        }

        place.community_warnings = updatedWarnings;
        return this.placeRepo.save(place);
    }

    /**
     * Manifesto 5.1.6: Kullanıcının Kayıtlı Mekan Listeleri (Google Maps Flag / Saved Places)
     * - Free Üye Kotası: En fazla 3 liste, liste başına en fazla 10 mekan (.env üzerinden okunur).
     * - Premium Üye: Sınırsız liste ve liste başına sınırsız mekan.
     * - İsim önerisi: "Favori Liste 1", "Favori Liste 2", "Favori Liste 3"...
     */
    async getMyPlaceLists(user: User) {
        if (!this.placeListRepo || !this.placeListItemRepo) {
            throw new NotFoundException('Liste servisi yapılandırılmamış.');
        }

        const isPremium = this.usersService?.isPremiumActive(user) ?? false;
        const maxLists = isPremium
            ? null
            : this.configService.get<number>('quotas.freeMaxPlaceLists', 3);
        const maxPlacesPerList = isPremium
            ? null
            : this.configService.get<number>('quotas.freeMaxPlacesPerList', 10);

        const lists = await this.placeListRepo.find({
            where: { user_id: user.id },
            order: { created_at: 'ASC' },
        });

        const enrichedLists = await Promise.all(
            lists.map(async (list) => {
                let placeIds: string[] = [];
                let itemCount = 0;

                if (typeof this.placeListItemRepo!.find === 'function') {
                    const items = await this.placeListItemRepo!.find({
                        where: { list_id: list.id },
                        order: { created_at: 'ASC' },
                    });
                    const safeItems = (
                        Array.isArray(items) ? items : []
                    ).filter(
                        (item) => !item.list_id || item.list_id === list.id,
                    );
                    placeIds = Array.from(
                        new Set(
                            safeItems
                                .map((item) => item.place_id)
                                .filter((pid): pid is string => Boolean(pid)),
                        ),
                    );
                    itemCount = placeIds.length;
                } else if (
                    typeof this.placeListItemRepo!.count === 'function'
                ) {
                    itemCount = await this.placeListItemRepo!.count({
                        where: { list_id: list.id },
                    });
                }

                return {
                    ...list,
                    item_count: itemCount,
                    place_ids: placeIds,
                    max_places_per_list: maxPlacesPerList,
                };
            }),
        );

        return {
            items: enrichedLists,
            count: enrichedLists.length,
            suggested_next_title: `Favori Liste ${enrichedLists.length + 1}`,
            quota: {
                is_premium: isPremium,
                max_lists: maxLists,
                max_places_per_list: maxPlacesPerList,
            },
        };
    }

    async createPlaceList(
        user: User,
        dto: CreatePlaceListDto,
    ): Promise<PlaceList> {
        if (!this.placeListRepo) {
            throw new NotFoundException('Liste servisi yapılandırılmamış.');
        }

        const isPremium = this.usersService?.isPremiumActive(user) ?? false;
        const existingCount = await this.placeListRepo.count({
            where: { user_id: user.id },
        });

        if (!isPremium) {
            const maxLists = this.configService.get<number>(
                'quotas.freeMaxPlaceLists',
                3,
            );
            if (existingCount >= maxLists) {
                throw new ForbiddenException(
                    `Ücretsiz üyelikle en fazla ${maxLists} adet mekan listesi oluşturabilirsiniz. Sınırsız liste için Premium'a geçin.`,
                );
            }
        }

        const resolvedTitle =
            dto.title && dto.title.trim().length > 0
                ? dto.title.trim()
                : `Favori Liste ${existingCount + 1}`;

        const created = this.placeListRepo.create({
            user_id: user.id,
            title: resolvedTitle,
            icon: dto.icon?.trim() || null,
        });

        return this.placeListRepo.save(created);
    }

    async getPlaceListDetails(user: User, listId: string) {
        if (!this.placeListRepo || !this.placeListItemRepo) {
            throw new NotFoundException('Liste servisi yapılandırılmamış.');
        }

        const list = await this.placeListRepo.findOne({
            where: { id: listId, user_id: user.id },
        });
        if (!list) {
            throw new NotFoundException('Mekan listesi bulunamadı.');
        }

        const listItems = await this.placeListItemRepo.find({
            where: { list_id: list.id },
            order: { created_at: 'DESC' },
        });

        const placeIds = listItems.map((i) => i.place_id);
        const places =
            placeIds.length > 0
                ? await this.placeRepo.find({ where: { id: In(placeIds) } })
                : [];
        const placeMap = new Map(places.map((p) => [p.id, p]));
        const relatedRouteIdsMap =
            await this.getRelatedPublishedRouteIdsMap(placeIds);

        const enrichedItems = listItems.map((item) => {
            const place = placeMap.get(item.place_id);
            return {
                id: item.id,
                list_id: item.list_id,
                place_id: item.place_id,
                note: item.note,
                created_at: item.created_at,
                place: place
                    ? {
                          ...place,
                          ...this.enrichPlaceDiscoveryFields(place, {
                              relatedRouteIds:
                                  relatedRouteIdsMap.get(place.id) ?? [],
                          }),
                          ...this.buildPlaceWarnings(place),
                      }
                    : null,
            };
        });

        return {
            ...list,
            items: enrichedItems,
            item_count: enrichedItems.length,
        };
    }

    async addPlaceToList(
        user: User,
        listId: string,
        dto: AddPlaceToListDto,
    ): Promise<PlaceListItem> {
        if (!this.placeListRepo || !this.placeListItemRepo) {
            throw new NotFoundException('Liste servisi yapılandırılmamış.');
        }

        const list = await this.placeListRepo.findOne({
            where: { id: listId, user_id: user.id },
        });
        if (!list) {
            throw new NotFoundException('Mekan listesi bulunamadı.');
        }

        const place = await this.placeRepo.findOne({
            where: { id: dto.place_id },
        });
        if (!place) {
            throw new NotFoundException('Listeye eklenecek mekan bulunamadı.');
        }

        const alreadyExists = await this.placeListItemRepo.findOne({
            where: { list_id: list.id, place_id: place.id },
        });
        if (alreadyExists) {
            throw new ConflictException(
                'Bu mekan zaten ilgili listenizde kayıtlı.',
            );
        }

        const isPremium = this.usersService?.isPremiumActive(user) ?? false;
        if (!isPremium) {
            const maxPlacesPerList = this.configService.get<number>(
                'quotas.freeMaxPlacesPerList',
                10,
            );
            const currentItemCount = await this.placeListItemRepo.count({
                where: { list_id: list.id },
            });
            if (currentItemCount >= maxPlacesPerList) {
                throw new ForbiddenException(
                    `Ücretsiz üyelikle bir listeye en fazla ${maxPlacesPerList} adet mekan ekleyebilirsiniz. Sınırsız mekan eklemek için Premium'a geçin.`,
                );
            }
        }

        const item = this.placeListItemRepo.create({
            list_id: list.id,
            user_id: user.id,
            place_id: place.id,
            note: dto.note?.trim() || null,
        });

        return this.placeListItemRepo.save(item);
    }

    async removePlaceFromList(
        user: User,
        listId: string,
        placeId: string,
    ): Promise<{ removed: boolean }> {
        if (!this.placeListRepo || !this.placeListItemRepo) {
            throw new NotFoundException('Liste servisi yapılandırılmamış.');
        }

        const list = await this.placeListRepo.findOne({
            where: { id: listId, user_id: user.id },
        });
        if (!list) {
            throw new NotFoundException('Mekan listesi bulunamadı.');
        }

        await this.placeListItemRepo.delete({
            list_id: list.id,
            place_id: placeId,
        });

        return { removed: true };
    }

    async deletePlaceList(
        user: User,
        listId: string,
    ): Promise<{ deleted: boolean }> {
        if (!this.placeListRepo || !this.placeListItemRepo) {
            throw new NotFoundException('Liste servisi yapılandırılmamış.');
        }

        const list = await this.placeListRepo.findOne({
            where: { id: listId, user_id: user.id },
        });
        if (!list) {
            throw new NotFoundException('Mekan listesi bulunamadı.');
        }

        await this.placeListItemRepo.delete({ list_id: list.id });
        await this.placeListRepo.delete({ id: list.id });

        return { deleted: true };
    }

    private async cleanUnreferencedMockPlacesOnce(
        apiKey?: string,
    ): Promise<void> {
        if (
            this.hasCleanedMockPlaces ||
            !apiKey ||
            typeof this.placeRepo?.query !== 'function'
        ) {
            return;
        }
        this.hasCleanedMockPlaces = true;
        try {
            await this.placeRepo.query(
                `DELETE FROM places WHERE (google_place_id LIKE 'ChIJ_mock_%' OR (jsonb_array_length(COALESCE(photo_urls, '[]'::jsonb)) = 0 AND jsonb_array_length(COALESCE(media_gallery, '[]'::jsonb)) = 0) OR (jsonb_typeof(google_types) = 'array' AND jsonb_array_length(google_types) > 0 AND google_types <@ '["locality","sublocality","sublocality_level_1","sublocality_level_2","neighborhood","political","administrative_area_level_1","administrative_area_level_2","administrative_area_level_3","country","continent","postal_code","route","geocode","colloquial_area"]'::jsonb) OR (EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(google_types) = 'array' THEN google_types ELSE '[]'::jsonb END) AS elem WHERE elem IN ('clothing_store','wholesaler','shoe_store','jewelry_store','electronics_store','furniture_store','hardware_store','home_goods_store','convenience_store','supermarket','grocery_store','auto_parts_store','cell_phone_store','liquor_store','real_estate_agency','insurance_agency','accounting','lawyer','bank','atm','car_dealer','car_rental','car_repair','car_wash','gas_station','plumber','electrician','locksmith','moving_company','storage','laundry','dry_cleaning','tailor','funeral_home','hospital','doctor','dentist','pharmacy','drugstore','veterinary_care','hair_care','hair_salon','barber_shop','beauty_salon','nail_salon','school','primary_school','secondary_school','local_government_office','post_office','police','parking')) AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(google_types) = 'array' THEN google_types ELSE '[]'::jsonb END) AS lm WHERE lm IN ('tourist_attraction','historical_landmark','historical_place','cultural_landmark','monument','museum','national_park')))) AND id NOT IN (SELECT place_id FROM route_stops WHERE place_id IS NOT NULL) AND id NOT IN (SELECT place_id FROM place_list_items WHERE place_id IS NOT NULL)`,
            );
        } catch (error) {
            this.logger.warn(
                `Failed to clean unreferenced mock places: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
        }
    }

    private isConceptPatternType(type: string): boolean {
        return (
            type.endsWith('_restaurant') ||
            type.endsWith('_cafe') ||
            type.endsWith('_bar') ||
            type.endsWith('_hotel') ||
            type.endsWith('_museum') ||
            type.endsWith('_park') ||
            type.endsWith('_beach') ||
            type.endsWith('_garden') ||
            type.endsWith('_temple') ||
            type.endsWith('_shrine')
        );
    }

    private isUnconditionalConceptType(type: string): boolean {
        return (
            PlacesService.DESTINATION_GOOGLE_TYPES.has(type) ||
            PlacesService.FOOD_GOOGLE_TYPES.has(type) ||
            PlacesService.ACCOMMODATION_GOOGLE_TYPES.has(type) ||
            PlacesService.ACTIVITY_GOOGLE_TYPES.has(type) ||
            this.isConceptPatternType(type)
        );
    }

    /**
     * Google Places sonucunun Been Here 4 ana konseptine (DESTINATION, FOOD, ACCOMMODATION, ACTIVITY)
     * uygun, ziyaret edilebilir bir mekan (POI / Venue) olup olmadığını doğrular.
     * - "Trevi" (neighborhood/political) veya "Göreme" (locality/political) gibi salt coğrafi bölgeleri eler.
     * - "White House Moda" (clothing_store/wholesaler) gibi ticari mağaza, ofis, tamirhane ve günlük hizmet işletmelerini eler.
     * - Gri alan kurallarını uygular:
     *   1) AVM / Kitabevi / Mağaza (shopping_mall, book_store, gift_shop, store) yalnızca tarihi/turistik simge ise kabul edilir; market / farmers_market / flea_market doğrudan kabul edilir.
     *   2) İbadethaneler (mosque, church, cathedral vb.) yalnızca tarihi/turistik etiketi varsa veya 50+ yoruma sahipse kabul edilir.
     *   3) Stadyum, Arena ve Üniversiteler (stadium, arena, university) kabul edilir.
     */
    isVenuePlaceCandidate(place: {
        types?: string[] | null;
        primaryType?: string | null;
        userRatingCount?: number | null;
    }): boolean {
        const primary = place.primaryType?.trim().toLowerCase() || '';
        const rawTypes = Array.isArray(place.types)
            ? place.types
                  .map((t) =>
                      typeof t === 'string' ? t.trim().toLowerCase() : '',
                  )
                  .filter(Boolean)
            : [];

        if (!primary && rawTypes.length === 0) {
            return true;
        }

        const allTypes = new Set<string>(rawTypes);
        if (primary) {
            allTypes.add(primary);
        }

        // 1. Primary type idari/coğrafi bölge ise kesin reddet
        if (primary && PlacesService.NON_VENUE_GOOGLE_TYPES.has(primary)) {
            return false;
        }

        const hasHighValueLandmark = Array.from(allTypes).some((t) =>
            PlacesService.HIGH_VALUE_LANDMARK_TYPES.has(t),
        );

        // 2. Types (veya primaryType) içinde ticari/hizmet/kamu türü varsa ve yüksek değerli tarihi/turistik simge değilse reddet
        // (Örn. "White House Moda" clothing_store elenirken, Beyaz Saray [primaryType: government_office, types: historical_landmark, tourist_attraction] kabul edilir)
        const hasCommercialExcluded = Array.from(allTypes).some((t) =>
            PlacesService.COMMERCIAL_EXCLUDED_GOOGLE_TYPES.has(t),
        );
        if (hasCommercialExcluded && !hasHighValueLandmark) {
            return false;
        }

        // 3. Gri Alan #1: AVM, Kitabevi, Hediyelik ve Mağaza (shopping_mall, department_store, book_store, gift_shop, store)
        // Yalnızca tarihi/turistik simge etiketi (tourist_attraction, historical_landmark vb.) taşıyorsa kabul edilir
        if (
            primary &&
            PlacesService.CONDITIONAL_LANDMARK_STORE_TYPES.has(primary) &&
            !hasHighValueLandmark
        ) {
            return false;
        }

        // 4. Gri Alan #2: İbadethaneler (mosque, church, cathedral, synagogue, temple, shrine, place_of_worship)
        // Sıradan mahalle mescitlerini elemek için; tarihi/turistik etiket VEYA en az 50 yorum şartı aranır
        const hasWorshipType = Array.from(allTypes).some((t) =>
            PlacesService.WORSHIP_PLACE_TYPES.has(t),
        );
        if (hasWorshipType) {
            const hasEnoughReviews =
                typeof place.userRatingCount === 'number' &&
                place.userRatingCount >= 50;
            return hasHighValueLandmark || hasEnoughReviews;
        }

        // 5. En az bir pozitif konsept türü (DESTINATION, FOOD, ACCOMMODATION, ACTIVITY) bulunmalıdır
        return Array.from(allTypes).some((t) =>
            this.isUnconditionalConceptType(t),
        );
    }

    private normalizePlaceText(value?: string | null): string {
        if (!value) return '';
        return value
            .replace(/İ/g, 'i')
            .replace(/I/g, 'i')
            .replace(/ı/g, 'i')
            .replace(/Ş/g, 's')
            .replace(/ş/g, 's')
            .replace(/Ğ/g, 'g')
            .replace(/ğ/g, 'g')
            .replace(/Ü/g, 'u')
            .replace(/ü/g, 'u')
            .replace(/Ö/g, 'o')
            .replace(/ö/g, 'o')
            .replace(/Ç/g, 'c')
            .replace(/ç/g, 'c')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
    }

    extractCanonicalPlaceTokens(
        name: string,
        city?: string | null,
        district?: string | null,
    ): string[] {
        const rawTokens = this.normalizePlaceText(name)
            .split(/\s+/)
            .filter((t) => t.length >= 2 || /^\d+$/.test(t));
        if (rawTokens.length === 0) {
            return [];
        }

        const geoTokens = new Set<string>(
            [
                ...this.normalizePlaceText(city).split(/\s+/),
                ...this.normalizePlaceText(district).split(/\s+/),
            ].filter((t) => t.length >= 2),
        );

        const withoutGeo = rawTokens.filter((t) => !geoTokens.has(t));
        const baseTokens = withoutGeo.length > 0 ? withoutGeo : rawTokens;

        const filtered = baseTokens.filter(
            (t) => !PlacesService.PLACE_NAME_STOPWORDS.has(t),
        );

        return filtered.length > 0 ? filtered : baseTokens;
    }

    arePlacesNearDuplicates(
        a: {
            name: string;
            lat: number;
            lng: number;
            city?: string | null;
            district?: string | null;
        },
        b: {
            name: string;
            lat: number;
            lng: number;
            city?: string | null;
            district?: string | null;
        },
        maxDistanceKm = 1.5,
    ): boolean {
        if (
            !Number.isFinite(a.lat) ||
            !Number.isFinite(a.lng) ||
            !Number.isFinite(b.lat) ||
            !Number.isFinite(b.lng)
        ) {
            return false;
        }

        const toRad = (deg: number) => (deg * Math.PI) / 180;
        const dLat = toRad(b.lat - a.lat);
        const dLng = toRad(b.lng - a.lng);
        const sinLat = Math.sin(dLat / 2);
        const sinLng = Math.sin(dLng / 2);
        const h =
            sinLat * sinLat +
            Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
        const distanceKm =
            6371 * (2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)));
        if (distanceKm > maxDistanceKm) {
            return false;
        }

        const tokensA = this.extractCanonicalPlaceTokens(
            a.name,
            a.city,
            a.district,
        );
        const tokensB = this.extractCanonicalPlaceTokens(
            b.name,
            b.city,
            b.district,
        );
        if (tokensA.length === 0 || tokensB.length === 0) {
            return false;
        }

        if (tokensA.join(' ') === tokensB.join(' ')) {
            return true;
        }

        const [shorter, longer] =
            tokensA.length <= tokensB.length
                ? [tokensA, tokensB]
                : [tokensB, tokensA];
        const longerSet = new Set(longer);
        const hasSignificantToken = shorter.some((t) => t.length >= 4);

        return hasSignificantToken && shorter.every((t) => longerSet.has(t));
    }

    private extractAddressMetadata(
        addressComponents?: GoogleAddressComponent[],
    ): {
        country_code: string;
        country_name: string | null;
        city: string | null;
        district: string | null;
    } {
        const components = Array.isArray(addressComponents)
            ? addressComponents
            : [];

        const findByTypes = (
            typeCandidates: string[],
        ): GoogleAddressComponent | undefined => {
            for (const targetType of typeCandidates) {
                const match = components.find(
                    (comp) =>
                        Array.isArray(comp?.types) &&
                        comp.types.includes(targetType),
                );
                if (match) {
                    return match;
                }
            }
            return undefined;
        };

        const pickText = (comp?: GoogleAddressComponent): string | null => {
            if (!comp) return null;
            const text = comp.longText?.trim() || comp.shortText?.trim() || '';
            return text.length > 0 ? text : null;
        };

        const countryComp = findByTypes(['country']);
        const countryCode =
            countryComp?.shortText?.trim().toUpperCase() || 'TR';
        const countryName = countryComp?.longText?.trim() || null;

        const locality = pickText(findByTypes(['locality', 'postal_town']));
        const admin1 = pickText(findByTypes(['administrative_area_level_1']));
        const admin2 = pickText(findByTypes(['administrative_area_level_2']));
        const sublocality = pickText(
            findByTypes([
                'sublocality_level_1',
                'sublocality',
                'administrative_area_level_3',
                'administrative_area_level_4',
                'neighborhood',
            ]),
        );

        let city: string | null;
        let district: string | null;

        if (countryCode === 'TR' && admin1) {
            city = admin1;
            district =
                [admin2, locality, sublocality].find((val) =>
                    Boolean(val && val !== city),
                ) ?? null;
        } else {
            city = locality || admin1 || admin2 || null;
            district =
                [admin2, sublocality, admin1].find((val) =>
                    Boolean(val && val !== city),
                ) ?? null;
        }

        return {
            country_code: countryCode,
            country_name: countryName,
            city,
            district,
        };
    }

    private async resolveGooglePlacePhotos(
        photos: GooglePlacePhoto[] | undefined,
        apiKey: string,
        maxPhotos = 3,
    ): Promise<{
        photoUrls: string[];
        mediaGallery: PlaceMediaGalleryItem[];
    }> {
        const photoUrls: string[] = [];
        const mediaGallery: PlaceMediaGalleryItem[] = [];

        if (!Array.isArray(photos) || photos.length === 0 || !apiKey) {
            return { photoUrls, mediaGallery };
        }

        for (const photo of photos.slice(0, maxPhotos)) {
            const photoName = photo?.name?.trim().replace(/^\/+/, '');
            if (!photoName) {
                continue;
            }

            try {
                const mediaUrl = `https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=900&skipHttpRedirect=true`;
                const response = await fetch(mediaUrl, {
                    headers: {
                        'X-Goog-Api-Key': apiKey,
                        'X-Goog-Maps-Solution-ID':
                            PlacesService.GOOGLE_MAPS_SOLUTION_ID,
                    },
                });

                if (!response.ok) {
                    this.logger.warn(
                        `Failed to resolve Google Place photo ${photoName}: HTTP ${response.status}`,
                    );
                    continue;
                }

                const data = (await response.json()) as { photoUri?: unknown };
                const photoUri =
                    typeof data?.photoUri === 'string'
                        ? data.photoUri.trim()
                        : '';

                if (
                    !photoUri ||
                    photoUri.includes(apiKey) ||
                    photoUri.startsWith('places/')
                ) {
                    continue;
                }

                photoUrls.push(photoUri);
                mediaGallery.push({
                    url: photoUri,
                    author_display_name:
                        photo.authorAttributions?.[0]?.displayName?.trim() ||
                        'Google Maps',
                    author_username: null,
                });
            } catch (error) {
                this.logger.warn(
                    `Error resolving Google Place photo ${photoName}: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
            }
        }

        return { photoUrls, mediaGallery };
    }

    private async callGooglePlacesApi(
        dto: FetchGooglePlacesDto,
        lang: string,
    ): Promise<GooglePlaceCandidate[]> {
        const apiKey = this.configService
            .get<string>('googlePlaces.apiKey')
            ?.trim();

        if (apiKey) {
            const endpoint = dto.query
                ? 'https://places.googleapis.com/v1/places:searchText'
                : 'https://places.googleapis.com/v1/places:searchNearby';

            const body: Record<string, unknown> = {
                languageCode: lang,
            };

            if (dto.query) {
                body.textQuery = dto.query;
                if (dto.lat !== undefined && dto.lng !== undefined) {
                    body.locationBias = {
                        circle: {
                            center: { latitude: dto.lat, longitude: dto.lng },
                            radius: dto.radius ?? 5000,
                        },
                    };
                }
                if (dto.google_type) {
                    body.includedType = dto.google_type;
                }
            } else {
                if (dto.lat !== undefined && dto.lng !== undefined) {
                    body.locationRestriction = {
                        circle: {
                            center: { latitude: dto.lat, longitude: dto.lng },
                            radius: dto.radius ?? 5000,
                        },
                    };
                }
                body.excludedTypes = [
                    'locality',
                    'sublocality',
                    'neighborhood',
                    'administrative_area_level_1',
                    'administrative_area_level_2',
                    'postal_code',
                    'route',
                ];
                if (dto.google_type) {
                    body.includedTypes = [dto.google_type];
                }
            }

            const executePlacesFetch = async (
                requestBody: Record<string, unknown>,
            ): Promise<GooglePlaceApiPayload[]> => {
                let response: Response;
                try {
                    response = await fetch(endpoint, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'X-Goog-Api-Key': apiKey,
                            'X-Goog-Maps-Solution-ID':
                                PlacesService.GOOGLE_MAPS_SOLUTION_ID,
                            'X-Goog-FieldMask':
                                'places.id,places.displayName,places.location,places.types,places.primaryType,places.primaryTypeDisplayName,places.businessStatus,places.regularOpeningHours,places.addressComponents,places.formattedAddress,places.shortFormattedAddress,places.rating,places.userRatingCount,places.editorialSummary,places.photos',
                        },
                        body: JSON.stringify(requestBody),
                    });
                } catch (error) {
                    this.logger.error(
                        `Google Places API request failed: ${
                            error instanceof Error
                                ? error.message
                                : String(error)
                        }`,
                    );
                    throw new BadRequestException(
                        'Google Haritalar servisinden veri alınamadı. Lütfen daha sonra tekrar deneyin.',
                    );
                }

                if (!response.ok) {
                    let errorBody = '';
                    try {
                        if (typeof response.text === 'function') {
                            errorBody = await response.text();
                        } else if (typeof response.json === 'function') {
                            errorBody = JSON.stringify(await response.json());
                        }
                    } catch {
                        errorBody = '';
                    }
                    this.logger.error(
                        `Google Places API returned HTTP ${response.status}: ${errorBody}`,
                    );
                    throw new BadRequestException(
                        'Google Haritalar servisinden veri alınamadı. Lütfen daha sonra tekrar deneyin.',
                    );
                }

                let payload: { places?: GooglePlaceApiPayload[] };
                try {
                    payload = (await response.json()) as {
                        places?: GooglePlaceApiPayload[];
                    };
                } catch (error) {
                    this.logger.error(
                        `Google Places API response parse failed: ${
                            error instanceof Error
                                ? error.message
                                : String(error)
                        }`,
                    );
                    throw new BadRequestException(
                        'Google Haritalar servisinden veri alınamadı. Lütfen daha sonra tekrar deneyin.',
                    );
                }

                return Array.isArray(payload.places) ? payload.places : [];
            };

            const rawPlaces = await executePlacesFetch(body);
            let venuePlaces = rawPlaces.filter((p) =>
                this.isVenuePlaceCandidate(p),
            );

            // Layer 2: İlk sorgudan dönen sonuçların tamamı elendiyse:
            // A) Eğer dönen sonuçlar ticari mağaza / konsept-dışı işletmelerse (örn. "White House" aramasında IP bias nedeniyle
            //    İzmir'deki "White House Moda" gelinlikçisi döndüyse), yerel konum önyargısını kaldırıp doğrudan
            //    includedType: 'tourist_attraction' ile küresel turistik/tarihi simge araması yapılır (Washington D.C. The White House).
            // B) Eğer dönen sonuçlar salt coğrafi bölgeyse (örn. "Göreme" veya "Trevi") veya A adımı boş döndüyse,
            //    "${query} gezilecek yerler" ile bölgedeki gezilecek mekanlar getirilir.
            if (rawPlaces.length > 0 && venuePlaces.length === 0 && dto.query) {
                const allRejectedWereRegions = rawPlaces.every((p) => {
                    const pTypes = [
                        ...(Array.isArray(p.types) ? p.types : []),
                        ...(p.primaryType ? [p.primaryType] : []),
                    ]
                        .map((t) => t.trim().toLowerCase())
                        .filter(Boolean);
                    return (
                        pTypes.length > 0 &&
                        pTypes.every((t) =>
                            PlacesService.NON_VENUE_GOOGLE_TYPES.has(t),
                        )
                    );
                });

                if (!allRejectedWereRegions) {
                    const landmarkRetryPlaces = await executePlacesFetch({
                        languageCode: lang,
                        textQuery: dto.query.trim(),
                        includedType: dto.google_type || 'tourist_attraction',
                    });
                    venuePlaces = landmarkRetryPlaces.filter((p) =>
                        this.isVenuePlaceCandidate(p),
                    );
                }

                if (
                    venuePlaces.length === 0 &&
                    !dto.query.toLowerCase().includes('gezilecek yerler')
                ) {
                    const expandedPlaces = await executePlacesFetch({
                        ...body,
                        textQuery: `${dto.query.trim()} gezilecek yerler`,
                    });
                    venuePlaces = expandedPlaces.filter((p) =>
                        this.isVenuePlaceCandidate(p),
                    );
                }
            }

            if (
                venuePlaces.some(
                    (p) =>
                        typeof p.userRatingCount === 'number' &&
                        p.userRatingCount > 0,
                )
            ) {
                venuePlaces = [...venuePlaces].sort(
                    (a, b) =>
                        (b.userRatingCount ?? 0) - (a.userRatingCount ?? 0) ||
                        (b.rating ?? 0) - (a.rating ?? 0),
                );
            }

            const dedupedVenues: Array<{
                raw: GooglePlaceApiPayload;
                addressMeta: {
                    country_code: string;
                    country_name: string | null;
                    city: string | null;
                    district: string | null;
                };
                name: string;
                lat: number;
                lng: number;
            }> = [];

            for (const p of venuePlaces) {
                if (!Array.isArray(p.photos) || p.photos.length === 0) {
                    continue;
                }
                const addressMeta = this.extractAddressMetadata(
                    p.addressComponents,
                );
                const name = p.displayName?.text?.trim() || 'Unknown Place';
                const lat = p.location?.latitude ?? dto.lat ?? 38.4189;
                const lng = p.location?.longitude ?? dto.lng ?? 27.1287;

                const isNearDuplicate = dedupedVenues.some((kept) =>
                    this.arePlacesNearDuplicates(
                        {
                            name,
                            lat,
                            lng,
                            city: addressMeta.city,
                            district: addressMeta.district,
                        },
                        {
                            name: kept.name,
                            lat: kept.lat,
                            lng: kept.lng,
                            city: kept.addressMeta.city,
                            district: kept.addressMeta.district,
                        },
                    ),
                );

                if (!isNearDuplicate) {
                    dedupedVenues.push({
                        raw: p,
                        addressMeta,
                        name,
                        lat,
                        lng,
                    });
                }
            }

            const candidates: GooglePlaceCandidate[] = [];

            for (const {
                raw: p,
                addressMeta,
                name,
                lat,
                lng,
            } of dedupedVenues) {
                if (candidates.length >= 5) {
                    break;
                }
                const resolvedPhotos = await this.resolveGooglePlacePhotos(
                    p.photos,
                    apiKey,
                    3,
                );
                if (resolvedPhotos.photoUrls.length === 0) {
                    continue;
                }

                candidates.push({
                    google_place_id: p.id,
                    name,
                    lat,
                    lng,
                    country_code: addressMeta.country_code,
                    country_name: addressMeta.country_name,
                    city: addressMeta.city,
                    district: addressMeta.district,
                    types:
                        Array.isArray(p.types) && p.types.length > 0
                            ? p.types
                            : p.primaryType
                              ? [p.primaryType]
                              : ['point_of_interest'],
                    business_status: p.businessStatus,
                    weekday_descriptions:
                        p.regularOpeningHours?.weekdayDescriptions,
                    short_summary:
                        p.editorialSummary?.text?.trim() ||
                        p.shortFormattedAddress?.trim() ||
                        p.formattedAddress?.trim() ||
                        null,
                    category_label:
                        p.primaryTypeDisplayName?.text?.trim() || undefined,
                    average_rating: p.rating,
                    photo_urls: resolvedPhotos.photoUrls,
                    media_gallery: resolvedPhotos.mediaGallery,
                    raw_payload: p,
                });
            }

            return candidates;
        }

        // DEV_MOCK_EXTERNAL_SERVICES fallback: Gerçekçi çoklu dil ve çalışma saatleri destekli mock Google Places verisi
        const baseLat = dto.lat ?? 38.4189;
        const baseLng = dto.lng ?? 27.1287;
        const queryLabel = dto.query?.trim() || 'Tarihi Nokta';
        const slug = queryLabel
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '_')
            .slice(0, 24);

        return [
            {
                google_place_id: `ChIJ_mock_${slug}_1`,
                name:
                    lang === 'en'
                        ? `${queryLabel} (Archaeology Museum)`
                        : `${queryLabel} (Arkeoloji Müzesi)`,
                lat: baseLat + 0.002,
                lng: baseLng + 0.002,
                country_code: 'TR',
                city: 'İzmir',
                district: 'Konak',
                types: dto.google_type
                    ? [dto.google_type, 'point_of_interest']
                    : [
                          'museum',
                          'tourist_attraction',
                          'historical_landmark',
                          'point_of_interest',
                      ],
                business_status: 'OPERATIONAL',
                short_summary:
                    'Google Haritalar (Places API) üzerinden anlık olarak çekilip Been Here veritabanına çoklu dil desteğiyle kaydedilen yeni keşif noktası.',
                category_label: 'Tarihi & Manzara',
                average_rating: 4.7,
                photo_urls: [
                    'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=900&q=80',
                    'https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1?auto=format&fit=crop&w=900&q=80',
                ],
                weekday_descriptions: [
                    'Pazartesi: Kapalı',
                    'Salı: 08:30–17:30',
                    'Çarşamba: 08:30–17:30',
                    'Perşembe: 08:30–17:30',
                    'Cuma: 08:30–17:30',
                    'Cumartesi: 08:30–17:30',
                    'Pazar: 08:30–17:30',
                ],
                raw_payload: {
                    source: 'mock_google_places_v1',
                    language: lang,
                    query: dto.query ?? null,
                },
            },
            {
                google_place_id: `ChIJ_mock_${slug}_2`,
                name:
                    lang === 'en'
                        ? `${queryLabel} Artisan Bakery & Cafe`
                        : `${queryLabel} Tarihi Fırın & Kahvaltı`,
                lat: baseLat - 0.003,
                lng: baseLng + 0.004,
                country_code: 'TR',
                city: 'İzmir',
                district: 'Alsancak',
                types: ['bakery', 'cafe', 'restaurant', 'point_of_interest'],
                business_status: 'OPERATIONAL',
                short_summary:
                    'Google Haritalar (Places API) üzerinden anlık olarak çekilip çoklu dil desteğiyle kaydedilen yerel fırın ve kafe durağı.',
                category_label: 'Kafe & Fırın',
                average_rating: 4.8,
                photo_urls: [
                    'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=900&q=80',
                ],
                weekday_descriptions: [
                    'Pazartesi: 07:00–22:00',
                    'Salı: 07:00–22:00',
                    'Çarşamba: 07:00–22:00',
                    'Perşembe: 07:00–22:00',
                    'Cuma: 07:00–22:00',
                    'Cumartesi: 07:00–23:00',
                    'Pazar: Kapalı',
                ],
                raw_payload: {
                    source: 'mock_google_places_v1',
                    language: lang,
                    query: dto.query ?? null,
                },
            },
        ];
    }
}
