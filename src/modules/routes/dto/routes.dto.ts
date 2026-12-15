import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsBoolean,
    IsDateString,
    IsEnum,
    IsIn,
    IsInt,
    IsNumber,
    IsObject,
    IsOptional,
    IsString,
    IsUUID,
    Matches,
    Max,
    MaxLength,
    Min,
    MinLength,
    ValidateIf,
    ValidateNested,
} from 'class-validator';
import {
    DeduplicateArray,
    TrimToNull,
    UppercaseCode,
} from '../../../common/decorators';
import {
    RouteAccommodationType,
    RouteDateMode,
    RoutePlanningMode,
    RouteStatus,
    RouteTransportType,
    StayType,
    VerificationType,
} from '../../../common/enums';

export class CreateRouteStopInputDto {
    @IsUUID()
    place_id!: string;

    @IsOptional()
    @IsInt()
    @Min(0)
    order_index?: number;

    @ValidateIf((_, value) => value !== null)
    @IsOptional()
    @IsInt()
    @Min(1)
    day_number?: number | null;

    @IsOptional()
    @IsEnum(VerificationType)
    verification_type?: VerificationType;

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(5)
    rating?: number;

    @IsOptional()
    @IsString()
    comment?: string;

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    selected_vibes?: string[];

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    selected_warnings?: string[];

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    media_urls?: string[];
}

export class CreateRouteStayInputDto {
    @IsEnum(StayType)
    stay_type!: StayType;

    @IsOptional()
    @IsUUID()
    place_id?: string;

    @IsOptional()
    @IsString()
    region_name?: string;

    @IsOptional()
    @IsString()
    @MaxLength(150)
    hotel_name?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    custom_stay_label?: string;

    @IsOptional()
    @IsInt()
    @Min(1)
    nights_count?: number = 1;
}

export class CreateRouteDto {
    @IsString()
    @MaxLength(150)
    title!: string;

    @IsOptional()
    @IsString()
    description?: string;

    @IsOptional()
    @IsString()
    @MaxLength(30)
    continent?: string;

    @IsOptional()
    @IsEnum(RouteDateMode)
    date_mode?: RouteDateMode;

    @IsOptional()
    @IsEnum(RoutePlanningMode)
    planning_mode?: RoutePlanningMode;

    @IsOptional()
    @IsString()
    start_date?: string;

    @IsOptional()
    @IsString()
    end_date?: string;

    @IsOptional()
    @IsString()
    @MaxLength(120)
    flexible_period?: string;

    @IsOptional()
    @IsString()
    @MaxLength(140)
    date_range_label?: string;

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    countries?: string[];

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    cities?: string[];

    @UppercaseCode()
    @ValidateIf((_, value) => value !== null)
    @IsOptional()
    @IsString()
    @MaxLength(10)
    departure_country_code?: string | null;

    @TrimToNull()
    @ValidateIf((_, value) => value !== null)
    @IsOptional()
    @IsString()
    @MaxLength(120)
    departure_city?: string | null;

    @DeduplicateArray()
    @IsOptional()
    @IsArray()
    @IsEnum(RouteAccommodationType, { each: true })
    accommodation_types?: RouteAccommodationType[];

    @DeduplicateArray()
    @IsOptional()
    @IsArray()
    @IsEnum(RouteTransportType, { each: true })
    transport_types?: RouteTransportType[];

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(100)
    adults_count?: number = 1;

    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(100)
    children_count?: number = 0;

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(100)
    travelers_count?: number = 1;

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(365)
    duration_days?: number = 1;

    @IsOptional()
    @IsArray()
    @ArrayMaxSize(5)
    @IsString({ each: true })
    featured_media_urls?: string[];

    @IsOptional()
    @IsBoolean()
    is_budget_enabled?: boolean;

    @IsOptional()
    @IsString()
    @MaxLength(3)
    currency?: string = 'TRY';

    @IsOptional()
    @IsNumber()
    @Min(0)
    estimated_min_budget?: number;

    @IsOptional()
    @IsNumber()
    @Min(0)
    estimated_min_budget_usd?: number;

    @IsOptional()
    @IsNumber()
    @Min(0)
    estimated_total_budget?: number;

    @IsOptional()
    @IsNumber()
    @Min(0)
    estimated_total_budget_usd?: number;

    @IsOptional()
    @IsObject()
    budget_breakdown?: Record<string, number>;

    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => CreateRouteStopInputDto)
    stops?: CreateRouteStopInputDto[];

    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => CreateRouteStayInputDto)
    stays?: CreateRouteStayInputDto[];
}

export class UpdateRouteStopDto {
    @IsOptional()
    @IsInt()
    @Min(0)
    order_index?: number;

    @ValidateIf((_, value) => value !== null)
    @IsOptional()
    @IsInt()
    @Min(1)
    day_number?: number | null;

    @IsOptional()
    @IsEnum(VerificationType)
    verification_type?: VerificationType;

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(5)
    rating?: number;

    @IsOptional()
    @IsString()
    comment?: string;

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    selected_vibes?: string[];

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    selected_warnings?: string[];

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    media_urls?: string[];
}

export class UpdateRouteDto {
    @IsOptional()
    @IsString()
    @MaxLength(150)
    title?: string;

    @IsOptional()
    @IsString()
    description?: string;

    @IsOptional()
    @IsString()
    @MaxLength(30)
    continent?: string;

    @IsOptional()
    @IsEnum(RouteDateMode)
    date_mode?: RouteDateMode;

    @IsOptional()
    @IsEnum(RoutePlanningMode)
    planning_mode?: RoutePlanningMode;

    @IsOptional()
    @IsString()
    start_date?: string;

    @IsOptional()
    @IsString()
    end_date?: string;

    @IsOptional()
    @IsString()
    @MaxLength(120)
    flexible_period?: string;

    @IsOptional()
    @IsString()
    @MaxLength(140)
    date_range_label?: string;

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    countries?: string[];

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    cities?: string[];

    @UppercaseCode()
    @ValidateIf((_, value) => value !== null)
    @IsOptional()
    @IsString()
    @MaxLength(10)
    departure_country_code?: string | null;

    @TrimToNull()
    @ValidateIf((_, value) => value !== null)
    @IsOptional()
    @IsString()
    @MaxLength(120)
    departure_city?: string | null;

    @DeduplicateArray()
    @IsOptional()
    @IsArray()
    @IsEnum(RouteAccommodationType, { each: true })
    accommodation_types?: RouteAccommodationType[];

    @DeduplicateArray()
    @IsOptional()
    @IsArray()
    @IsEnum(RouteTransportType, { each: true })
    transport_types?: RouteTransportType[];

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(100)
    adults_count?: number;

    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(100)
    children_count?: number;

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(100)
    travelers_count?: number;

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(365)
    duration_days?: number;

    @IsOptional()
    @IsArray()
    @ArrayMaxSize(5)
    @IsString({ each: true })
    featured_media_urls?: string[];

    @IsOptional()
    @IsBoolean()
    is_budget_enabled?: boolean;

    @IsOptional()
    @IsString()
    @MaxLength(3)
    currency?: string;

    @IsOptional()
    @IsNumber()
    @Min(0)
    estimated_min_budget?: number;

    @IsOptional()
    @IsNumber()
    @Min(0)
    estimated_min_budget_usd?: number;

    @IsOptional()
    @IsNumber()
    @Min(0)
    estimated_total_budget?: number;

    @IsOptional()
    @IsNumber()
    @Min(0)
    estimated_total_budget_usd?: number;

    @IsOptional()
    @IsObject()
    budget_breakdown?: Record<string, number>;
}

export class PublishRouteStopFeedbackDto {
    @IsUUID()
    stop_id!: string;

    @IsInt()
    @Min(1)
    @Max(5)
    rating!: number;

    @IsOptional()
    @IsString()
    comment?: string;

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    selected_vibes?: string[];

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    selected_warnings?: string[];
}

export class PublishRouteDto {
    @IsOptional()
    @IsString()
    @MaxLength(30)
    continent?: string;

    @IsOptional()
    @IsEnum(RouteDateMode)
    date_mode?: RouteDateMode;

    @IsOptional()
    @IsEnum(RoutePlanningMode)
    planning_mode?: RoutePlanningMode;

    @IsOptional()
    @IsString()
    @MaxLength(120)
    flexible_period?: string;

    @IsOptional()
    @IsString()
    @MaxLength(140)
    date_range_label?: string;

    @IsOptional()
    @IsBoolean()
    is_budget_enabled?: boolean;

    @IsOptional()
    @IsString()
    @MaxLength(3)
    currency?: string;

    @IsOptional()
    @IsNumber()
    @Min(0)
    estimated_min_budget?: number;

    @IsOptional()
    @IsNumber()
    @Min(0)
    estimated_min_budget_usd?: number;

    @IsOptional()
    @IsNumber()
    @Min(0)
    estimated_total_budget?: number;

    @IsOptional()
    @IsNumber()
    @Min(0)
    estimated_total_budget_usd?: number;

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(100)
    travelers_count?: number;

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(365)
    duration_days?: number;

    /**
     * Anasayfa kartındaki slider için öne çıkarılan maksimum 5 görsel.
     * Boş bırakılırsa duraklardaki ilk 5 fotoğraf otomatik olarak seçilir.
     */
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(5)
    @IsString({ each: true })
    featured_media_urls?: string[];

    @IsOptional()
    @IsObject()
    budget_breakdown?: Record<string, number>;

    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => PublishRouteStopFeedbackDto)
    stop_feedbacks?: PublishRouteStopFeedbackDto[];

    /**
     * Yayınlama (Publish) esnasında tek ekrandan konaklama bilgilerini (Bungalov, Otel vb.) kaydetmek için.
     */
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => CreateRouteStayInputDto)
    stays?: CreateRouteStayInputDto[];
}

export class ForkRouteDto {
    /**
     * Başka gezginin rotasından sağa kaydırılarak seçilen mekanların ekleneceği,
     * kullanıcının kendi mevcut taslak (DRAFT) rotasının ID'si.
     */
    @IsUUID()
    target_route_id!: string;

    /**
     * Swipe Right ile seçilen kaynak rota duraklarının (RouteStop) ID listesi.
     * Komple rota kopyalanmaz; yalnızca sağa kaydırılan duraklar kullanıcının kendi rotasına çekilir.
     */
    @IsArray()
    @ArrayMinSize(1)
    @IsUUID('4', { each: true })
    selected_stop_ids!: string[];

    @ValidateIf((_, value) => value !== null)
    @IsOptional()
    @IsInt()
    @Min(1)
    day_number?: number | null;
}

export class DiscoveryDeckQueryDto {
    @IsOptional()
    @IsIn(['ROUTES', 'PLACES'])
    mode?: 'ROUTES' | 'PLACES' = 'ROUTES';

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    lat?: number;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    lng?: number;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    radius?: number = 15000;

    @IsOptional()
    @IsIn([
        'GLOBAL',
        'EUROPE',
        'ASIA',
        'NORTH_AMERICA',
        'SOUTH_AMERICA',
        'AFRICA',
        'OCEANIA',
    ])
    continent?:
        | 'GLOBAL'
        | 'EUROPE'
        | 'ASIA'
        | 'NORTH_AMERICA'
        | 'SOUTH_AMERICA'
        | 'AFRICA'
        | 'OCEANIA' = 'GLOBAL';

    /**
     * Anahtar kelime araması (başlık, açıklama, şehir, ülke, durak mekan adı).
     */
    @IsOptional()
    @IsString()
    q?: string;

    /**
     * Virgülle ayrılmış çoklu kıta seçimi (Örn: "EUROPE,ASIA").
     */
    @IsOptional()
    @IsString()
    continents?: string;

    /**
     * Virgülle ayrılmış çoklu alt bölge seçimi (Örn: "western_europe,scandinavia").
     */
    @IsOptional()
    @IsString()
    regions?: string;

    /**
     * Anasayfa akışı için Kıta > Ülke çoklu ülke seçimi (Örn: "Almanya,Fransa,Belçika" veya "DE,FR,BE" veya "ALL").
     */
    @IsOptional()
    @IsString()
    countries?: string;

    @IsOptional()
    @IsString()
    city?: string;

    /**
     * Çoklu şehir seçimiyle filtreleme için virgülle ayrılmış şehir listesi (Örn: "Roma,Floransa,Venedik").
     */
    @IsOptional()
    @IsString()
    cities?: string;

    @IsOptional()
    @IsIn(['FOOD', 'ACCOMMODATION', 'DESTINATION', 'ACTIVITY', 'STAY'])
    ui_category?: string;

    /**
     * Keşif destesi kategori çoklu seçimi (yalnızca `mode=PLACES`), virgülle ayrılmış:
     * MUSEUM_ART, CAFE_PASTRY, HISTORIC, SCENIC, PARK_NATURE, RESTAURANT, MARKET, NIGHTLIFE.
     * Mekanın Google türlerinden türetilir; seçilen kategorilerden herhangi birine uyan mekanlar döner.
     */
    @IsOptional()
    @IsString()
    deck_categories?: string;

    @IsOptional()
    @IsString()
    vibe?: string;

    @IsOptional()
    @IsString()
    elite_only?: string; // 'true' | 'false'

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    @Min(0)
    min_budget?: number;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    max_budget?: number;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    @Min(0)
    min_budget_usd?: number;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    @Min(0)
    max_budget_usd?: number;

    @IsOptional()
    @IsString()
    flexible_period?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(0)
    offset?: number = 0;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    @Min(1)
    @Max(50)
    limit?: number = 20;

    /**
     * Aktif taslak rotanın ID'si gönderilirse, o rotaya zaten eklenmiş veya
     * sola kaydırılmış (dismissed) mekanlar Keşif Destesi'nde tekrar gösterilmez.
     */
    @IsOptional()
    @IsUUID()
    exclude_for_route_id?: string;

    /**
     * Virgülle ayrılmış mekan ID'leri: sonuçlardan hariç tutulur (Elle Mekan
     * Arama "Daha fazla sonuç gör": destede zaten olan mekanlar tekrar gelmez).
     * Geçersiz ID'ler yok sayılır.
     */
    @IsOptional()
    @IsString()
    @MaxLength(15000)
    exclude_ids?: string;

    /**
     * Mekan adları için yerelleştirme dil kodu (Varsayılan: "tr").
     */
    @IsOptional()
    @IsString()
    lang?: string = 'tr';

    /**
     * Swipe & Pick Mekan Destesi kaynak modları (Virgülle ayrılmış: "ORIGINAL_ROUTE", "TRAVELER_ROUTES").
     */
    @IsOptional()
    @IsString()
    source_modes?: string;

    /**
     * Seçili gezginlerin yayınlanmış rotalarındaki mekanları filtrelemek için
     * virgülle ayrılmış kullanıcı UUID, username veya display_name listesi.
     */
    @IsOptional()
    @IsString()
    traveler_ids?: string;

    /**
     * Mekan destesi sıralama modu: "RANDOM" (doğal rastgele) veya "HYPE" (doğrulanmış popülerlik).
     */
    @IsOptional()
    @IsIn(['RANDOM', 'HYPE'])
    sort?: 'RANDOM' | 'HYPE';
}

/** Google aramasında kullanılacak, destede seçili bir şehir. */
export class DiscoveryDeckSearchCityDto {
    @Matches(/^[A-Za-z]{2}$/, {
        message: 'country_code 2 harfli ISO ülke kodu olmalıdır.',
    })
    country_code!: string;

    @IsString()
    @MinLength(1)
    @MaxLength(120)
    name!: string;
}

/**
 * `POST /routes/discovery-deck/google-search`
 * DB'de bulunamayan mekanı, kullanıcının onayıyla destede seçili ülkelerde Google Places'ta arar.
 */
export class DiscoveryDeckGoogleSearchDto {
    @IsString()
    @MinLength(3, {
        message:
            'Google Haritalar araması için lütfen en az 3 karakterli bir mekan adı girin.',
    })
    @MaxLength(120)
    q!: string;

    /** Destede seçili ülkelerin ISO kodları (ör. ["DE", "FR"]). */
    @IsArray()
    @ArrayMinSize(1, {
        message: 'Arama için en az bir ülke seçilmelidir.',
    })
    @ArrayMaxSize(250)
    @Matches(/^[A-Za-z]{2}$/, {
        each: true,
        message: 'country_codes 2 harfli ISO ülke kodları olmalıdır.',
    })
    country_codes!: string[];

    /**
     * Destede seçili şehirler. Verilirse arama yalnızca bu şehirlerde yapılır
     * (ülke başına değil şehir başına bir Google çağrısı) ve sonuçlar destedeki
     * şehir filtresiyle aynı kurala göre elenir.
     */
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(50)
    @ValidateNested({ each: true })
    @Type(() => DiscoveryDeckSearchCityDto)
    cities?: DiscoveryDeckSearchCityDto[];

    @IsOptional()
    @IsString()
    lang?: string = 'tr';
}

/**
 * Keşif Destesi "Flaglenen Mekanlar": kullanıcının flaglediği mekanlar, destede
 * seçili ülkelerle sınırlı olarak listelenir.
 */
export class DiscoveryDeckFlaggedQueryDto {
    /** Virgülle ayrılmış ISO ülke kodları (ör. "AT,HU"). Boşsa tüm ülkeler. */
    @IsOptional()
    @IsString()
    @MaxLength(1000)
    countries?: string;

    @IsOptional()
    @IsString()
    lang?: string = 'tr';
}

export class DeckTravelersQueryDto {
    /**
     * Virgülle ayrılmış ISO ülke kodları veya ülke adları (Örn: "GB,ES,TR").
     */
    @IsOptional()
    @IsString()
    countries?: string;

    /**
     * Gezgin listesi kapsamı: "LOCAL" (seçili ülkelerdeki yerel gezginler) veya "GLOBAL" (tüm güvenilir gezginler).
     */
    @IsOptional()
    @IsIn(['LOCAL', 'GLOBAL'])
    scope?: 'LOCAL' | 'GLOBAL' = 'LOCAL';

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    limit?: number = 50;
}

export class SwipeRouteDto {
    @IsIn(['RIGHT', 'LEFT'])
    direction!: 'RIGHT' | 'LEFT';
}

export class ExifPhotoMetadataItemDto {
    @IsString()
    photo_local_id!: string;

    @IsDateString()
    timestamp!: string;

    @IsOptional()
    @IsNumber()
    @Min(-90)
    @Max(90)
    lat?: number;

    @IsOptional()
    @IsNumber()
    @Min(-180)
    @Max(180)
    lng?: number;
}

export class MatchExifRequestDto {
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => ExifPhotoMetadataItemDto)
    photos!: ExifPhotoMetadataItemDto[];

    @IsOptional()
    @IsUUID()
    active_route_id?: string;

    @IsOptional()
    @IsNumber()
    @Min(20)
    @Max(2000)
    match_radius_meters?: number = 250;

    @IsOptional()
    @IsBoolean()
    auto_assign_pool_stops?: boolean = false;
}

export class DayPlanStopItemDto {
    @IsUUID()
    place_id!: string;

    @IsOptional()
    @IsInt()
    @Min(0)
    order_index?: number;
}

export class DayPlanDayBucketDto {
    @IsInt()
    @Min(1)
    @Max(365)
    day_number!: number;

    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => DayPlanStopItemDto)
    stops!: DayPlanStopItemDto[];
}

export class SyncRouteDayPlanDto {
    @IsEnum(RoutePlanningMode)
    planning_mode!: RoutePlanningMode;

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(365)
    duration_days?: number;

    @ValidateIf((_, value) => value !== null)
    @IsOptional()
    @IsString()
    start_date?: string | null;

    @ValidateIf((_, value) => value !== null)
    @IsOptional()
    @IsString()
    end_date?: string | null;

    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => DayPlanDayBucketDto)
    days?: DayPlanDayBucketDto[];

    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => DayPlanStopItemDto)
    unassigned_stops?: DayPlanStopItemDto[];

    @UppercaseCode()
    @ValidateIf((_, value) => value !== null)
    @IsOptional()
    @IsString()
    @MaxLength(10)
    departure_country_code?: string | null;

    @TrimToNull()
    @ValidateIf((_, value) => value !== null)
    @IsOptional()
    @IsString()
    @MaxLength(120)
    departure_city?: string | null;

    @DeduplicateArray()
    @IsOptional()
    @IsArray()
    @IsEnum(RouteAccommodationType, { each: true })
    accommodation_types?: RouteAccommodationType[];

    @DeduplicateArray()
    @IsOptional()
    @IsArray()
    @IsEnum(RouteTransportType, { each: true })
    transport_types?: RouteTransportType[];
}

export class GeofenceVisitItemDto {
    @IsUUID()
    place_id!: string;

    @IsDateString()
    visited_at!: string;

    @IsOptional()
    @IsString()
    comment?: string;

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    media_urls?: string[];

    @ValidateIf((_, value) => value !== null)
    @IsOptional()
    @IsInt()
    @Min(1)
    day_number?: number | null;
}

export class BatchGeofenceSyncDto {
    @IsArray()
    @ArrayMinSize(1)
    @ValidateNested({ each: true })
    @Type(() => GeofenceVisitItemDto)
    visits!: GeofenceVisitItemDto[];

    /**
     * Manifesto 5.2.4: Mevcut bir rotanın bugünkü gününe durak olarak ekleme.
     * Boş bırakılırsa otomatik olarak yeni bir PRIVATE_MEMORY (Kişisel Anı Rotası) oluşturur.
     */
    @IsOptional()
    @IsUUID()
    target_route_id?: string;

    @IsOptional()
    @IsString()
    @MaxLength(150)
    title?: string;
}

export class UserRoutesFilterQueryDto {
    @IsOptional()
    @IsEnum(RouteStatus)
    status?: RouteStatus;

    /**
     * Paylaşılan Rotalar (PUBLISHED) ve Kişisel Anılarım (PRIVATE_MEMORY) sekmelerinde ülke bazlı filtreleme.
     */
    @IsOptional()
    @IsString()
    country?: string;

    /**
     * Şehir bazlı filtreleme.
     */
    @IsOptional()
    @IsString()
    city?: string;

    /**
     * Tarih aralığı başlangıç filtresi (ISO Date).
     */
    @IsOptional()
    @IsDateString()
    start_date?: string;

    /**
     * Tarih aralığı bitiş filtresi (ISO Date).
     */
    @IsOptional()
    @IsDateString()
    end_date?: string;

    /**
     * Yıl bazlı hızlı tarih filtresi (Örn: 2025, 2026).
     */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1990)
    @Max(2100)
    year?: number;
}

export class CreateRouteQuestionDto {
    @IsString()
    @MinLength(3)
    @MaxLength(1000)
    question_text!: string;
}

export class AnswerRouteQuestionDto {
    @IsString()
    @MinLength(1)
    @MaxLength(2000)
    answer_text!: string;
}

export class UpdateRouteQaSettingsDto {
    @IsBoolean()
    is_qa_enabled!: boolean;
}

export class UserQuestionsQueryDto {
    @IsOptional()
    @IsIn(['ALL', 'UNANSWERED', 'ANSWERED'])
    status?: 'ALL' | 'UNANSWERED' | 'ANSWERED' = 'ALL';

    @IsOptional()
    @IsUUID()
    route_id?: string;
}

export class CreateRouteDocumentDto {
    @IsString()
    @MinLength(1)
    @MaxLength(150)
    title!: string;

    @IsString()
    @MinLength(1)
    @MaxLength(255)
    file_name!: string;

    @IsString()
    @IsIn(['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
    mime_type!: string;

    @IsString()
    @MinLength(1)
    @MaxLength(500)
    storage_key!: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(25 * 1024 * 1024)
    file_size_bytes?: number;
}
