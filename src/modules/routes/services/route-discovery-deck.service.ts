import {
    Injectable,
    Logger,
    NotFoundException,
    Optional,
    ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
    expandCityFilterVariants,
    getContinentCountryMatchers,
    parseMultiContinentFilter,
    parseMultiCountryFilter,
    resolveCountryMetadata,
    resolveRegionCountryMatchers,
} from '../../../common/constants/geography.constants';
import {
    DeckCategory,
    parseDeckCategories,
    resolveDeckCategoryMatchers,
    resolvePlaceDeckCategories,
} from '../../../common/constants/deck-categories.constants';
import {
    ACCOMMODATION_GOOGLE_TYPES_ARRAY,
    DISCOVERY_DECK_ALLOWED_GOOGLE_TYPES_ARRAY,
    EXCLUDED_NON_CURATED_GOOGLE_TYPES_ARRAY,
    HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES_ARRAY,
    HIGH_VALUE_LANDMARK_TYPES_ARRAY,
} from '../../../common/constants/place-types.constants';
import {
    GLOBAL_RANK_LABELS,
    GlobalRank,
    PlaceStatus,
    RouteStatus,
    UiCategory,
    normalizeUiCategory,
} from '../../../common/enums';
import { GamificationService } from '../../gamification/gamification.service';
import { PlaceListItem } from '../../places/entities/place-list-item.entity';
import { PlaceList } from '../../places/entities/place-list.entity';
import { Place } from '../../places/entities/place.entity';
import { PlaceAutoSeedService } from '../../places/services/place-auto-seed.service';
import { PlaceGoogleSyncService } from '../../places/services/place-google-sync.service';
import { User } from '../../users/entities/user.entity';
import {
    DeckTravelersQueryDto,
    DiscoveryDeckFlaggedQueryDto,
    DiscoveryDeckGoogleSearchDto,
    DiscoveryDeckQueryDto,
    SwipeRouteDto,
} from '../dto/routes.dto';
import { RouteRequirements } from '../entities/route-requirements.entity';
import { RouteStats } from '../entities/route-stats.entity';
import { RouteStop } from '../entities/route-stop.entity';
import { Route } from '../entities/route.entity';
import { RoutePlanningMapper } from '../mappers/route-planning.mapper';
import { DeckTravelerSummary } from '../types/routes.types';
import { RouteEnrichmentService } from './route-enrichment.service';

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ParsedDiscoveryDeckFilters {
    limit: number;
    shadowbanThreshold: number;
    evaluatedPlaceIds: Set<string>;
    originalCaseRequestedCities: string[];
    requestedCities: string[];
    selectedContinents: string[];
    continentCountryCodes: string[];
    continentCountryNamesLower: string[];
    hasRegionsInput: boolean;
    regionFilter: ReturnType<typeof resolveRegionCountryMatchers>;
    multiCountryFilter: ReturnType<typeof parseMultiCountryFilter>;
    normalizedUiCategory: ReturnType<typeof normalizeUiCategory>;
    deckCategories: DeckCategory[];
    keyword: string;
    qPattern: string;
    qCountryCodes: string[];
}

@Injectable()
export class RouteDiscoveryDeckService {
    private readonly logger = new Logger(RouteDiscoveryDeckService.name);

    constructor(
        @InjectRepository(Route)
        private readonly routeRepo: Repository<Route>,
        @InjectRepository(RouteStop)
        private readonly stopRepo: Repository<RouteStop>,
        @InjectRepository(Place)
        private readonly placeRepo: Repository<Place>,
        private readonly configService: ConfigService,
        private readonly gamificationService: GamificationService,
        private readonly planningMapper: RoutePlanningMapper,
        private readonly enrichmentService: RouteEnrichmentService,
        @Optional()
        @InjectRepository(User)
        private readonly userRepo?: Repository<User>,
        @Optional()
        private readonly placeAutoSeedService?: PlaceAutoSeedService,
        @Optional()
        @InjectRepository(RouteStats)
        private readonly routeStatsRepo?: Repository<RouteStats>,
        @Optional()
        private readonly placeGoogleSyncService?: PlaceGoogleSyncService,
        @Optional()
        @InjectRepository(PlaceListItem)
        private readonly placeListItemRepo?: Repository<PlaceListItem>,
        @Optional()
        @InjectRepository(PlaceList)
        private readonly placeListRepo?: Repository<PlaceList>,
    ) {}

    /**
     * Manifesto 5.2.5: İnteraktif Keşif Destesi (Swipe & Pick / Discovery Deck)
     * Sadece kendi veritabanımızdan (PostGIS) beslenir (Maliyet: $0).
     */
    async getDiscoveryDeck(
        query: DiscoveryDeckQueryDto,
        currentUser?: User | null,
    ) {
        const mode = query.mode ?? 'ROUTES';
        const limit = query.limit ?? 20;
        const shadowbanThreshold = this.configService.get<number>(
            'quotas.trustScoreShadowbanThreshold',
            50,
        );

        // Eğer kullanıcı aktif bir taslak rota için mekan/gezgin rotası inceliyorsa,
        // o rotada daha önce sağa (stops) eklediği mekanları tespit et
        const evaluatedPlaceIds = new Set<string>();
        if (query.exclude_for_route_id) {
            const activeDraftRoute = await this.routeRepo.findOne({
                where: { id: query.exclude_for_route_id },
            });
            if (activeDraftRoute) {
                const activeDraftStops = await this.stopRepo.find({
                    where: { route_id: activeDraftRoute.id },
                });
                for (const st of activeDraftStops) {
                    evaluatedPlaceIds.add(st.place_id);
                }
            }
        }

        const cityFilterInput = [query.cities, query.city].filter(
            (value): value is string => Boolean(value?.trim()),
        );
        const originalCaseRequestedCities: string[] = [];
        const seenOriginalCityKeys = new Set<string>();
        for (const rawCityInput of cityFilterInput) {
            for (const token of rawCityInput.split(',')) {
                const trimmed = token.trim();
                if (!trimmed) continue;
                const lowerKey = trimmed.toLocaleLowerCase('tr-TR');
                if (lowerKey === 'all' || lowerKey === 'tümü') continue;
                if (!seenOriginalCityKeys.has(lowerKey)) {
                    seenOriginalCityKeys.add(lowerKey);
                    originalCaseRequestedCities.push(trimmed);
                }
            }
        }
        const requestedCities = Array.from(
            new Set(
                expandCityFilterVariants(cityFilterInput).flatMap((city) => [
                    city.toLowerCase(),
                    city.toLocaleLowerCase('tr-TR'),
                ]),
            ),
        );

        // Çoklu Kıta (`continents`), Tekil Kıta (`continent`), Alt Bölge (`regions`) ve Çoklu Ülke (`countries`) filtrelerini çöz
        const parsedContinents = parseMultiContinentFilter(query.continents);
        const selectedContinents =
            parsedContinents.length > 0
                ? parsedContinents
                : query.continent && query.continent !== 'GLOBAL'
                  ? parseMultiContinentFilter(query.continent)
                  : [];

        const continentCountryCodes = Array.from(
            new Set(
                selectedContinents.flatMap(
                    (c) => getContinentCountryMatchers(c).codes,
                ),
            ),
        );
        const continentCountryNamesLower = Array.from(
            new Set(
                selectedContinents.flatMap(
                    (c) => getContinentCountryMatchers(c).namesAndCodesLower,
                ),
            ),
        );

        const hasRegionsInput = Boolean(query.regions?.trim());
        const regionFilter = resolveRegionCountryMatchers(query.regions);
        const multiCountryFilter = parseMultiCountryFilter(query.countries);
        const normalizedUiCategory = normalizeUiCategory(query.ui_category);
        const deckCategories = parseDeckCategories(query.deck_categories);
        const keyword = query.q?.trim() ?? '';
        const qPattern = keyword ? `%${keyword}%` : '';
        const qCountryCodes = keyword
            ? this.planningMapper.findMatchingCountryCodesForKeyword(keyword)
            : [];

        const filters: ParsedDiscoveryDeckFilters = {
            limit,
            shadowbanThreshold,
            evaluatedPlaceIds,
            originalCaseRequestedCities,
            requestedCities,
            selectedContinents,
            continentCountryCodes,
            continentCountryNamesLower,
            hasRegionsInput,
            regionFilter,
            multiCountryFilter,
            normalizedUiCategory,
            deckCategories,
            keyword,
            qPattern,
            qCountryCodes,
        };

        if (mode === 'PLACES') {
            return this.buildPlacesDiscoveryDeck(query, filters);
        }

        return this.buildRoutesDiscoveryDeck(query, currentUser, filters);
    }

    private async buildPlacesDiscoveryDeck(
        query: DiscoveryDeckQueryDto,
        filters: ParsedDiscoveryDeckFilters,
    ) {
        const {
            limit,
            shadowbanThreshold,
            evaluatedPlaceIds,
            originalCaseRequestedCities,
            requestedCities,
            selectedContinents,
            continentCountryCodes,
            hasRegionsInput,
            regionFilter,
            multiCountryFilter,
            normalizedUiCategory,
            deckCategories,
            keyword,
            qPattern,
            qCountryCodes,
        } = filters;

        const lang = (query.lang ?? 'tr').trim().toLowerCase() || 'tr';
        const parsedSourceModes = Array.from(
            new Set(
                (query.source_modes ?? '')
                    .split(',')
                    .map((token) => token.trim().toUpperCase())
                    .filter(
                        (token) =>
                            token === 'ORIGINAL_ROUTE' ||
                            token === 'TRAVELER_ROUTES',
                    ),
            ),
        );
        const travelerTokens = Array.from(
            new Set(
                (query.traveler_ids ?? '')
                    .split(',')
                    .map((token) => token.trim())
                    .filter(Boolean),
            ),
        );
        const travelerTokensLower = travelerTokens.map((token) =>
            token.toLowerCase(),
        );
        const isTravelerRoutesOnly =
            parsedSourceModes.length === 1 &&
            parsedSourceModes[0] === 'TRAVELER_ROUTES';

        const qb = this.placeRepo
            .createQueryBuilder('place')
            .where('place.status = :status', {
                status: PlaceStatus.ACTIVE,
            })
            // Discovery Deck'te konaklama bazlı mekanlar hiçbir koşulda gösterilmez; yalnızca kürasyon onaylı ziyaret yerleri döner.
            .andWhere(
                "UPPER(COALESCE(place.ui_category, '')) NOT IN (:...excludedCategories)",
                { excludedCategories: [UiCategory.ACCOMMODATION, 'STAY'] },
            )
            .andWhere(
                `NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(place.google_types, '[]'::jsonb)) AS gt WHERE LOWER(gt) IN (:...accommodationGoogleTypes))`,
                {
                    accommodationGoogleTypes: ACCOMMODATION_GOOGLE_TYPES_ARRAY,
                },
            )
            .andWhere(
                "LOWER(COALESCE(place.raw_google_payload->>'primaryType', '')) NOT IN (:...hardExcludedPrimaryTypes)",
                {
                    hardExcludedPrimaryTypes:
                        HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES_ARRAY,
                },
            )
            .andWhere(
                `(LOWER(COALESCE(place.raw_google_payload->>'primaryType', '')) NOT IN (:...excludedNonCuratedTypes) OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(place.google_types, '[]'::jsonb)) AS hl WHERE LOWER(hl) IN (:...highValueLandmarkTypes)))`,
                {
                    excludedNonCuratedTypes:
                        EXCLUDED_NON_CURATED_GOOGLE_TYPES_ARRAY,
                    highValueLandmarkTypes: HIGH_VALUE_LANDMARK_TYPES_ARRAY,
                },
            )
            .andWhere(
                `(jsonb_typeof(COALESCE(place.google_types, '[]'::jsonb)) <> 'array' OR jsonb_array_length(COALESCE(place.google_types, '[]'::jsonb)) = 0 OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(place.google_types, '[]'::jsonb)) AS at WHERE LOWER(at) IN (:...discoveryDeckAllowedTypes) OR ((LOWER(at) LIKE '%\\_restaurant' ESCAPE '\\' AND LOWER(at) <> 'fast_food_restaurant') OR LOWER(at) LIKE '%\\_cafe' ESCAPE '\\' OR LOWER(at) LIKE '%\\_bar' ESCAPE '\\' OR LOWER(at) LIKE '%\\_museum' ESCAPE '\\' OR LOWER(at) LIKE '%\\_beach' ESCAPE '\\' OR LOWER(at) LIKE '%\\_temple' ESCAPE '\\' OR LOWER(at) LIKE '%\\_shrine' ESCAPE '\\')))`,
                {
                    discoveryDeckAllowedTypes:
                        DISCOVERY_DECK_ALLOWED_GOOGLE_TYPES_ARRAY,
                },
            );

        if (evaluatedPlaceIds.size > 0) {
            qb.andWhere('place.id NOT IN (:...evaluatedPlaceIds)', {
                evaluatedPlaceIds: Array.from(evaluatedPlaceIds),
            });
        }

        const excludeIds = Array.from(
            new Set(
                (query.exclude_ids ?? '')
                    .split(',')
                    .map((id) => id.trim())
                    .filter((id) => UUID_PATTERN.test(id)),
            ),
        );
        if (excludeIds.length > 0) {
            qb.andWhere('place.id NOT IN (:...excludeIds)', { excludeIds });
        }

        if (selectedContinents.length > 0) {
            if (continentCountryCodes.length > 0) {
                qb.andWhere(
                    'UPPER(place.country_code) IN (:...continentCountryCodes)',
                    { continentCountryCodes },
                );
            } else {
                qb.andWhere('1 = 0');
            }
        }

        if (hasRegionsInput) {
            if (regionFilter.codes.length > 0) {
                qb.andWhere(
                    'UPPER(place.country_code) IN (:...regionCountryCodes)',
                    { regionCountryCodes: regionFilter.codes },
                );
            } else {
                qb.andWhere('1 = 0');
            }
        }

        if (multiCountryFilter.codes.length > 0) {
            qb.andWhere('UPPER(place.country_code) IN (:...countryCodes)', {
                countryCodes: multiCountryFilter.codes,
            });
        }

        if (query.lat !== undefined && query.lng !== undefined) {
            qb.andWhere(
                `ST_DWithin(place.location, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography, :radius)`,
                {
                    lng: query.lng,
                    lat: query.lat,
                    radius: query.radius ?? 15000,
                },
            );
        }

        if (requestedCities.length > 0) {
            qb.andWhere('LOWER(place.city) IN (:...requestedCities)', {
                requestedCities,
            });
        }

        if (normalizedUiCategory) {
            qb.andWhere('place.ui_category = :uiCategory', {
                uiCategory: normalizedUiCategory,
            });
        }

        if (deckCategories.length > 0) {
            const { types: deckCategoryTypes, suffixes } =
                resolveDeckCategoryMatchers(deckCategories);
            const suffixConditions = suffixes.map(
                (suffix) =>
                    `LOWER(dc) LIKE '%${suffix.replace(/_/g, '\\_')}' ESCAPE '\\'`,
            );
            // OSM mekanlarında kategori aktarımda `deck_categories` kolonuna yazılır;
            // eski Google kayıtları için `google_types` eşlemesi korunur.
            qb.andWhere(
                `(jsonb_exists_any(place.deck_categories, ARRAY[:...deckCategoryValues]::text[]) OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(place.google_types) = 'array' THEN place.google_types ELSE '[]'::jsonb END) AS dc WHERE ${['LOWER(dc) IN (:...deckCategoryTypes)', ...suffixConditions].join(' OR ')}))`,
                { deckCategoryTypes, deckCategoryValues: deckCategories },
            );
        }

        if (query.vibe) {
            qb.andWhere(`place.community_vibes ? :vibe`, {
                vibe: query.vibe,
            });
        }

        if (keyword) {
            const placeSearchParts = [
                'place.default_name ILIKE :qPattern',
                'place.city ILIKE :qPattern',
                "COALESCE(place.district, '') ILIKE :qPattern",
            ];
            const placeSearchParams: Record<string, unknown> = {
                qPattern,
            };
            if (qCountryCodes.length > 0) {
                placeSearchParts.push(
                    'UPPER(place.country_code) IN (:...qCountryCodes)',
                );
                placeSearchParams.qCountryCodes = qCountryCodes;
            }
            qb.andWhere(
                `(${placeSearchParts.join(' OR ')})`,
                placeSearchParams,
            );
        }

        if (travelerTokens.length > 0 || isTravelerRoutesOnly) {
            const travelerExistsParams: Record<string, unknown> = {
                publishedRouteStatus: RouteStatus.PUBLISHED,
                shadowbanThreshold,
            };
            let travelerOwnerCondition = '';
            if (travelerTokens.length > 0) {
                travelerOwnerCondition =
                    " AND (u.id::text IN (:...travelerTokens) OR LOWER(u.username) IN (:...travelerTokensLower) OR LOWER(COALESCE(u.display_name, '')) IN (:...travelerTokensLower))";
                travelerExistsParams.travelerTokens = travelerTokens;
                travelerExistsParams.travelerTokensLower = travelerTokensLower;
            }

            qb.andWhere(
                `EXISTS (SELECT 1 FROM route_stops rs INNER JOIN routes r ON r.id = rs.route_id INNER JOIN users u ON u.id = r.user_id WHERE rs.place_id = place.id AND r.status = :publishedRouteStatus AND u.trust_score >= :shadowbanThreshold${travelerOwnerCondition})`,
                travelerExistsParams,
            );
        }

        // Sıralı (HYPE) modda `offset` ile sayfalama yapılır (Elle Mekan Arama
        // "Daha fazla sonuç gör"); RANDOM her istekte farklı sıra verdiğinden
        // sayfalanamaz. Bir fazla satır çekilerek `has_more` hesaplanır.
        const isPaged = query.sort !== 'RANDOM';
        const offset = isPaged ? Math.max(0, query.offset ?? 0) : 0;
        if (query.sort === 'RANDOM') {
            qb.orderBy('RANDOM()');
        } else {
            qb.orderBy('place.verified_hype_score', 'DESC');
            // Gezgin doğrulaması yoksa Wikidata popülerliği (sitelinks) öne çıkarır.
            qb.addOrderBy('place.wikidata_sitelinks', 'DESC');
            qb.addOrderBy('place.id', 'ASC');
        }
        const fetchPage = async () => {
            const rows = await qb
                .offset(offset)
                .limit(limit + (isPaged ? 1 : 0))
                .getMany();
            return {
                rows: rows.slice(0, limit),
                more: isPaged && rows.length > limit,
            };
        };

        let page = await fetchPage();
        let places = page.rows;

        let seededFromGoogleCount = 0;
        const shouldAutoSeedFromGoogle =
            places.length < 5 &&
            offset === 0 &&
            !isTravelerRoutesOnly &&
            !keyword &&
            !query.vibe &&
            travelerTokens.length === 0 &&
            (originalCaseRequestedCities.length > 0 ||
                multiCountryFilter.codes.length > 0) &&
            typeof this.placeAutoSeedService?.seedTopRatedPlacesForLocations ===
                'function';

        if (shouldAutoSeedFromGoogle) {
            try {
                const seedResult =
                    await this.placeAutoSeedService?.seedTopRatedPlacesForLocations(
                        {
                            cities: originalCaseRequestedCities,
                            countryCodes: multiCountryFilter.codes,
                            lang,
                            targetCount: 50,
                            minRating: 4.0,
                            maxPhotosPerPlace: 1,
                        },
                    );
                seededFromGoogleCount = seedResult?.seededCount ?? 0;
                if (seededFromGoogleCount > 0) {
                    page = await fetchPage();
                    places = page.rows;
                }
            } catch (error) {
                const message =
                    error instanceof Error ? error.message : String(error);
                this.logger.warn(
                    `Google Places auto-seed failed for cities=[${originalCaseRequestedCities.join(',')}] countries=[${multiCountryFilter.codes.join(',')}]: ${message}`,
                );
            }
        }

        type PlaceRouteAuthorRow = {
            place_id: string;
            author_id: string;
            author_username: string;
            author_display_name: string | null;
        };

        const placeAuthorCandidatesMap = new Map<
            string,
            PlaceRouteAuthorRow[]
        >();

        if (
            places.length > 0 &&
            typeof this.stopRepo?.createQueryBuilder === 'function'
        ) {
            const placeIds = places.map((p) => p.id);
            const authorRows =
                (await this.stopRepo
                    .createQueryBuilder('stop')
                    .innerJoin(Route, 'route', 'route.id = stop.route_id')
                    .innerJoin(User, 'creator', 'creator.id = route.user_id')
                    .leftJoin(
                        RouteStats,
                        'route_stats',
                        'route_stats.route_id = route.id',
                    )
                    .select('stop.place_id', 'place_id')
                    .addSelect('creator.id', 'author_id')
                    .addSelect('creator.username', 'author_username')
                    .addSelect('creator.display_name', 'author_display_name')
                    .where('stop.place_id IN (:...placeIds)', { placeIds })
                    .andWhere('route.status = :publishedRouteStatus', {
                        publishedRouteStatus: RouteStatus.PUBLISHED,
                    })
                    .andWhere('creator.trust_score >= :shadowbanThreshold', {
                        shadowbanThreshold,
                    })
                    .orderBy('route.is_boosted', 'DESC')
                    .addOrderBy('route_stats.fork_count', 'DESC', 'NULLS LAST')
                    .addOrderBy('route.created_at', 'DESC')
                    .getRawMany<PlaceRouteAuthorRow>()) ?? [];

            for (const row of authorRows) {
                if (!row?.place_id) continue;
                const list = placeAuthorCandidatesMap.get(row.place_id) ?? [];
                list.push(row);
                placeAuthorCandidatesMap.set(row.place_id, list);
            }
        }

        const travelerTokenSet = new Set(travelerTokens);
        const travelerTokenLowerSet = new Set(travelerTokensLower);

        const enrichedPlaces = places.map((place) => {
            const candidates = placeAuthorCandidatesMap.get(place.id) ?? [];
            const hasPublishedRoute = candidates.length > 0;
            const selectedAuthor = hasPublishedRoute
                ? ((travelerTokens.length > 0
                      ? candidates.find((candidate) => {
                            const displayLower =
                                candidate.author_display_name
                                    ?.trim()
                                    .toLowerCase() ?? '';
                            return (
                                travelerTokenSet.has(candidate.author_id) ||
                                travelerTokenLowerSet.has(
                                    candidate.author_id.toLowerCase(),
                                ) ||
                                travelerTokenLowerSet.has(
                                    candidate.author_username.toLowerCase(),
                                ) ||
                                (Boolean(displayLower) &&
                                    travelerTokenLowerSet.has(displayLower))
                            );
                        })
                      : undefined) ?? candidates[0])
                : null;

            return this.toDeckPlaceItem(place, lang, selectedAuthor);
        });

        return {
            mode: 'PLACES',
            items: enrichedPlaces,
            count: enrichedPlaces.length,
            excluded_evaluated_places_count: evaluatedPlaceIds.size,
            can_fetch_from_google:
                this.configService?.get<boolean>('googlePlaces.enabled') ===
                    true && enrichedPlaces.length < 5,
            seeded_from_google_count: seededFromGoogleCount,
            offset,
            has_more: page.more,
            next_offset: page.more ? offset + places.length : null,
        };
    }

    /**
     * Mekanı Keşif Destesi kart formatına (`SwipeDeckPlaceItem`) dönüştürür.
     */
    private toDeckPlaceItem(
        place: Place,
        lang: string,
        author: {
            author_id: string;
            author_username: string;
            author_display_name: string | null;
        } | null,
    ) {
        const localizedName =
            place.name_translations?.[lang]?.trim() || place.default_name;
        const countryName =
            resolveCountryMetadata(place.country_code)?.name_tr ??
            place.country_code ??
            '';

        return {
            ...place,
            name: localizedName,
            country_name: countryName,
            estimated_duration_minutes: place.estimated_duration_minutes ?? 90,
            deck_categories:
                Array.isArray(place.deck_categories) &&
                place.deck_categories.length > 0
                    ? place.deck_categories
                    : resolvePlaceDeckCategories(place.google_types),
            supported_modes: [
                'ORIGINAL_ROUTE',
                ...(author ? ['TRAVELER_ROUTES'] : []),
            ],
            traveler_author: author
                ? author.author_display_name?.trim() || author.author_username
                : null,
            traveler_author_id: author?.author_id ?? null,
            traveler_author_username: author?.author_username ?? null,
        };
    }

    /**
     * Keşif Destesi "Elle Mekan Arama": DB'de bulunamayan mekanı, kullanıcı "Ara" butonuna
     * bastığında destede seçili konumlarda Google Places Text Search ile arar.
     * Şehir seçiliyse her şehir için, değilse her ülke için ayrı bir Google çağrısı
     * yapılır; o ülke (ve şehir) dışındaki sonuçlar elenir, bulunan mekanlar DB'ye
     * upsert edilip deste kart formatında döner.
     */
    async searchGooglePlacesForDeck(dto: DiscoveryDeckGoogleSearchDto) {
        if (!this.placeGoogleSyncService) {
            throw new ServiceUnavailableException(
                'Google Haritalar araması şu anda kullanılamıyor.',
            );
        }

        const keyword = dto.q.trim();
        const lang = (dto.lang ?? 'tr').trim().toLowerCase() || 'tr';
        const isEnglish = lang.startsWith('en');

        const countryCodes = Array.from(
            new Set(dto.country_codes.map((c) => c.trim().toUpperCase())),
        );
        const resolveCountryLabel = (countryCode: string) => {
            const meta = resolveCountryMetadata(countryCode);
            return (
                (isEnglish ? meta?.name_en : meta?.name_tr) ??
                meta?.name_tr ??
                countryCode
            );
        };

        // Şehir seçiliyse deste gibi yalnızca o şehirlerde aranır: şehir başına
        // bir Google çağrısı, sonuçlar destedeki `LOWER(place.city) IN (...)`
        // kuralıyla elenir. Şehir yoksa ülke başına bir çağrı yapılır.
        const seenCityKeys = new Set<string>();
        const selectedCities = (dto.cities ?? [])
            .map((city) => ({
                countryCode: city.country_code.trim().toUpperCase(),
                name: city.name.trim(),
            }))
            .filter((city) => {
                if (!city.name) return false;
                const key = `${city.countryCode}:${city.name.toLocaleLowerCase('tr-TR')}`;
                if (seenCityKeys.has(key)) return false;
                seenCityKeys.add(key);
                return true;
            });

        const searchedTargets: Array<{
            countryCode: string;
            label: string;
            textQuery: string;
            cityMatchers: Set<string> | null;
        }> =
            selectedCities.length > 0
                ? selectedCities.map((city) => ({
                      countryCode: city.countryCode,
                      label: city.name,
                      textQuery: `${keyword} ${city.name} ${resolveCountryLabel(city.countryCode)}`,
                      cityMatchers: new Set(
                          expandCityFilterVariants(city.name).flatMap(
                              (variant) => [
                                  variant.toLowerCase(),
                                  variant.toLocaleLowerCase('tr-TR'),
                              ],
                          ),
                      ),
                  }))
                : countryCodes.map((countryCode) => {
                      const countryName = resolveCountryLabel(countryCode);
                      return {
                          countryCode,
                          label: countryName,
                          textQuery: `${keyword} ${countryName}`,
                          cityMatchers: null,
                      };
                  });

        const placesById = new Map<string, Place>();
        let lastError: unknown = null;
        let succeededTargetCount = 0;

        for (const target of searchedTargets) {
            try {
                const found =
                    await this.placeGoogleSyncService.fetchAndUpsertFromGoogle(
                        {
                            query: target.textQuery,
                            lang,
                            search_mode: 'GLOBAL',
                        },
                        {
                            regionCode: target.countryCode,
                            allowedCountryCodes: [target.countryCode],
                            aliasQuery: keyword,
                        },
                    );
                succeededTargetCount += 1;
                for (const place of found) {
                    if (target.cityMatchers) {
                        const city = (place.city ?? '').trim();
                        if (
                            !target.cityMatchers.has(city.toLowerCase()) &&
                            !target.cityMatchers.has(
                                city.toLocaleLowerCase('tr-TR'),
                            )
                        ) {
                            continue;
                        }
                    }
                    if (!placesById.has(place.id)) {
                        placesById.set(place.id, place);
                    }
                }
            } catch (error) {
                lastError = error;
                this.logger.warn(
                    `Discovery deck Google search failed for "${target.textQuery}": ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
            }
        }

        if (succeededTargetCount === 0 && lastError) {
            throw lastError instanceof Error
                ? lastError
                : new ServiceUnavailableException(
                      'Google Haritalar servisinden veri alınamadı. Lütfen daha sonra tekrar deneyin.',
                  );
        }

        // Deste kuralı: konaklama mekanları hiçbir koşulda desteye girmez.
        const items = Array.from(placesById.values())
            .filter((place) => {
                const category = (place.ui_category ?? '').toUpperCase();
                return (
                    category !== String(UiCategory.ACCOMMODATION) &&
                    category !== 'STAY' &&
                    place.status === PlaceStatus.ACTIVE
                );
            })
            .map((place) => this.toDeckPlaceItem(place, lang, null));

        return {
            mode: 'PLACES',
            items,
            count: items.length,
            searched_countries: searchedTargets.map((t) => ({
                country_code: t.countryCode,
                label: t.label,
            })),
        };
    }

    /**
     * Keşif Destesi "Keşif Listelerin" (bayrak butonu): kullanıcının kişisel
     * listelerine (Flag / Kaydedilenler) eklediği mekanlar, destede seçili
     * ülkelerle sınırlı olarak deste kart formatında döner. En son kaydedilen
     * önce gelir; her öğe bulunduğu listeleri (`flagged_in_lists`) taşır.
     * `lists`: kullanıcının tüm listeleri (oluşturulma sırasıyla) ve her
     * listedeki kapsam içi mekan sayısı (liste hapları için).
     */
    async getFlaggedPlacesForDeck(
        user: User,
        query: DiscoveryDeckFlaggedQueryDto,
    ) {
        const lang = (query.lang ?? 'tr').trim().toLowerCase() || 'tr';
        const countryCodes = new Set(
            (query.countries ?? '')
                .split(',')
                .map((c) => c.trim().toUpperCase())
                .filter((c) => /^[A-Z]{2}$/.test(c)),
        );

        if (!this.placeListItemRepo || !user?.id) {
            return { mode: 'PLACES', items: [], count: 0, lists: [] };
        }

        const [listItems, userLists] = await Promise.all([
            this.placeListItemRepo.find({
                where: { user_id: user.id },
                order: { created_at: 'DESC' },
            }),
            this.placeListRepo
                ? this.placeListRepo.find({
                      where: { user_id: user.id },
                      order: { created_at: 'ASC' },
                  })
                : Promise.resolve([] as PlaceList[]),
        ]);
        const listTitleById = new Map(
            userLists.map((list) => [list.id, list.title]),
        );

        const listIdsByPlaceId = new Map<string, string[]>();
        for (const item of listItems) {
            if (!item.place_id) continue;
            const ids = listIdsByPlaceId.get(item.place_id) ?? [];
            if (!ids.includes(item.list_id)) ids.push(item.list_id);
            listIdsByPlaceId.set(item.place_id, ids);
        }

        const placeIds = Array.from(listIdsByPlaceId.keys());
        const places =
            placeIds.length > 0
                ? await this.placeRepo.find({ where: { id: In(placeIds) } })
                : [];
        const placesById = new Map(places.map((p) => [p.id, p]));

        // Deste kuralı: konaklama mekanları desteye (ve rotaya ekleme akışına) girmez.
        const items = placeIds
            .map((id) => placesById.get(id))
            .filter((place): place is Place => {
                if (!place || place.status !== PlaceStatus.ACTIVE) return false;
                const category = (place.ui_category ?? '').toUpperCase();
                if (
                    category === String(UiCategory.ACCOMMODATION) ||
                    category === 'STAY'
                ) {
                    return false;
                }
                return (
                    countryCodes.size === 0 ||
                    countryCodes.has((place.country_code ?? '').toUpperCase())
                );
            })
            .map((place) => {
                const listIds = listIdsByPlaceId.get(place.id) ?? [];
                return {
                    ...this.toDeckPlaceItem(place, lang, null),
                    is_flagged: true,
                    flagged_in_list_ids: listIds,
                    flagged_in_lists: listIds.map((id) => ({
                        id,
                        title: listTitleById.get(id) ?? '',
                    })),
                };
            });

        const countByListId = new Map<string, number>();
        for (const item of items) {
            for (const id of item.flagged_in_list_ids) {
                countByListId.set(id, (countByListId.get(id) ?? 0) + 1);
            }
        }
        const lists = userLists.map((list) => ({
            id: list.id,
            title: list.title,
            item_count: countByListId.get(list.id) ?? 0,
        }));

        return { mode: 'PLACES', items, count: items.length, lists };
    }

    private async buildRoutesDiscoveryDeck(
        query: DiscoveryDeckQueryDto,
        currentUser: User | null | undefined,
        filters: ParsedDiscoveryDeckFilters,
    ) {
        const {
            limit,
            shadowbanThreshold,
            evaluatedPlaceIds,
            requestedCities,
            selectedContinents,
            continentCountryCodes,
            continentCountryNamesLower,
            hasRegionsInput,
            regionFilter,
            multiCountryFilter,
            normalizedUiCategory,
            keyword,
            qPattern,
            qCountryCodes,
        } = filters;

        // ROUTES mode: Trust score >= 50 olan, Elite/Boosted öncelikli yayınlanmış rotalar
        const qb = this.routeRepo
            .createQueryBuilder('route')
            .innerJoin(User, 'creator', 'creator.id = route.user_id')
            .leftJoin(
                RouteStats,
                'route_stats',
                'route_stats.route_id = route.id',
            )
            .addSelect([
                'route_stats.fork_count',
                'route_stats.swipe_right_count',
            ])
            .where('route.status = :status', { status: RouteStatus.PUBLISHED })
            .andWhere('creator.trust_score >= :shadowbanThreshold', {
                shadowbanThreshold,
            });

        if (query.elite_only === 'true') {
            qb.andWhere('creator.global_rank IN (:...eliteRanks)', {
                eliteRanks: [
                    GlobalRank.ELITE_TRAVELER,
                    GlobalRank.MASTER_OF_ROUTES,
                ],
            });
        }

        const minBudgetUsd = query.min_budget_usd ?? query.min_budget;
        const maxBudgetUsd = query.max_budget_usd ?? query.max_budget;

        if (minBudgetUsd !== undefined || maxBudgetUsd !== undefined) {
            qb.innerJoin(
                RouteRequirements,
                'route_req',
                'route_req.route_id = route.id',
            );
        }

        if (minBudgetUsd !== undefined) {
            qb.andWhere(
                'route_req.estimated_total_budget_usd >= :minBudgetUsd',
                {
                    minBudgetUsd,
                },
            );
        }

        if (maxBudgetUsd !== undefined) {
            qb.andWhere(
                'route_req.estimated_total_budget_usd <= :maxBudgetUsd',
                {
                    maxBudgetUsd,
                },
            );
        }

        if (query.flexible_period) {
            qb.andWhere('route.flexible_period = :flexiblePeriod', {
                flexiblePeriod: query.flexible_period,
            });
        }

        const needsPlaceJoin =
            selectedContinents.length > 0 ||
            hasRegionsInput ||
            multiCountryFilter.codes.length > 0 ||
            requestedCities.length > 0 ||
            Boolean(normalizedUiCategory) ||
            Boolean(query.vibe) ||
            Boolean(keyword) ||
            (query.lat !== undefined && query.lng !== undefined);

        if (needsPlaceJoin) {
            qb.leftJoin(RouteStop, 'stop', 'stop.route_id = route.id').leftJoin(
                Place,
                'place',
                'place.id = stop.place_id',
            );

            if (selectedContinents.length > 0) {
                if (continentCountryCodes.length > 0) {
                    qb.andWhere(
                        `(UPPER(COALESCE(route.continent, '')) IN (:...selectedContinents) OR (route.continent IS NULL AND (UPPER(place.country_code) IN (:...continentCountryCodes) OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(route.countries) AS rc_cont WHERE LOWER(rc_cont) IN (:...continentCountryNamesLower)))))`,
                        {
                            selectedContinents,
                            continentCountryCodes,
                            continentCountryNamesLower,
                        },
                    );
                } else {
                    qb.andWhere(
                        `UPPER(COALESCE(route.continent, '')) IN (:...selectedContinents)`,
                        { selectedContinents },
                    );
                }
            }

            if (hasRegionsInput) {
                if (regionFilter.codes.length === 0) {
                    qb.andWhere('1 = 0');
                } else {
                    qb.andWhere(
                        `(UPPER(place.country_code) IN (:...regionCountryCodes) OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(route.countries) AS rc_reg WHERE LOWER(rc_reg) IN (:...regionCountryNamesLower)))`,
                        {
                            regionCountryCodes: regionFilter.codes,
                            regionCountryNamesLower:
                                regionFilter.namesAndCodesLower,
                        },
                    );
                }
            }

            if (multiCountryFilter.codes.length > 0) {
                qb.andWhere(
                    `(UPPER(place.country_code) IN (:...countryCodes) OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(route.countries) AS rc_country WHERE LOWER(rc_country) IN (:...countryNamesLower)))`,
                    {
                        countryCodes: multiCountryFilter.codes,
                        countryNamesLower:
                            multiCountryFilter.namesAndCodesLower,
                    },
                );
            }

            if (requestedCities.length > 0) {
                qb.andWhere(
                    '(LOWER(place.city) IN (:...requestedCities) OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(route.cities) AS rc_city WHERE LOWER(rc_city) IN (:...requestedCities)))',
                    {
                        requestedCities,
                    },
                );
            }

            if (normalizedUiCategory) {
                qb.andWhere('place.ui_category = :uiCategory', {
                    uiCategory: normalizedUiCategory,
                });
            }

            if (query.vibe) {
                qb.andWhere(`place.community_vibes ? :vibe`, {
                    vibe: query.vibe,
                });
            }

            if (keyword) {
                const qParts = [
                    'route.title ILIKE :qPattern',
                    "COALESCE(route.description, '') ILIKE :qPattern",
                    'EXISTS (SELECT 1 FROM jsonb_array_elements_text(route.cities) AS rc_q WHERE rc_q ILIKE :qPattern)',
                    'EXISTS (SELECT 1 FROM jsonb_array_elements_text(route.countries) AS rco_q WHERE rco_q ILIKE :qPattern)',
                    'place.default_name ILIKE :qPattern',
                    'place.city ILIKE :qPattern',
                ];
                const qParams: Record<string, unknown> = { qPattern };
                if (qCountryCodes.length > 0) {
                    qParts.push(
                        'UPPER(place.country_code) IN (:...qCountryCodes)',
                    );
                    qParts.push(
                        'EXISTS (SELECT 1 FROM jsonb_array_elements_text(route.countries) AS rco_qc WHERE UPPER(rco_qc) IN (:...qCountryCodes))',
                    );
                    qParams.qCountryCodes = qCountryCodes;
                }
                qb.andWhere(`(${qParts.join(' OR ')})`, qParams);
            }

            if (query.lat !== undefined && query.lng !== undefined) {
                qb.andWhere(
                    `ST_DWithin(place.location, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography, :radius)`,
                    {
                        lng: query.lng,
                        lat: query.lat,
                        radius: query.radius ?? 15000,
                    },
                );
            }
        }

        const offset = Math.max(0, query.offset ?? 0);

        qb.orderBy('route.is_boosted', 'DESC')
            .addOrderBy('route_stats.fork_count', 'DESC', 'NULLS LAST')
            .addOrderBy('route_stats.swipe_right_count', 'DESC', 'NULLS LAST')
            .addOrderBy('route.created_at', 'DESC');

        if (typeof qb.skip === 'function') {
            qb.skip(offset);
        }
        qb.take(limit);

        let routes: Route[];
        let totalCount: number;
        if (typeof qb.getManyAndCount === 'function') {
            [routes, totalCount] = await qb.getManyAndCount();
        } else {
            routes = await qb.getMany();
            totalCount = offset + routes.length;
        }
        const hasMore = offset + routes.length < totalCount;

        const routeIds = routes.map((r) => r.id);
        const [authorMap, requirementsMap, statsMap] = await Promise.all([
            this.enrichmentService.resolveAuthorMap(
                routes.map((r) => r.user_id),
            ),
            this.enrichmentService.loadRequirementsMap(routeIds),
            this.enrichmentService.loadStatsMap(routeIds),
        ]);

        // Anasayfa kartları için her rotanın altında maksimum 7 mekan ismini (tag) hazırla
        // Ayrıca Gezgin Rotaları (exclude_for_route_id) modunda daha önce A gezgininde sağa/sola kaydırılmış
        // ortak mekanları (X, Z) B gezgininin kartında tekrar göstermemek için `unseen_stops` listesini hazırla
        const enrichedFeedRoutes = await Promise.all(
            routes.map(async (r) => {
                const routeStops =
                    (await this.stopRepo.find({
                        where: { route_id: r.id },
                        order: { order_index: 'ASC' },
                    })) ?? [];
                const topPlaceIds = routeStops
                    .slice(0, 7)
                    .map((s) => s.place_id);
                const places =
                    topPlaceIds.length > 0
                        ? ((await this.placeRepo.find({
                              where: { id: In(topPlaceIds) },
                          })) ?? [])
                        : [];
                const placeNameMap = new Map(
                    places.map((p) => [p.id, p.default_name]),
                );
                const previewPlaceNames = topPlaceIds
                    .map((pid) => placeNameMap.get(pid))
                    .filter((name): name is string => Boolean(name));

                const unseenStops =
                    evaluatedPlaceIds.size > 0
                        ? routeStops.filter(
                              (s) => !evaluatedPlaceIds.has(s.place_id),
                          )
                        : routeStops;

                const mergedRoute =
                    this.enrichmentService.mergeRouteWithRelations(
                        r,
                        requirementsMap.get(r.id) ?? null,
                        statsMap.get(r.id) ?? null,
                    );

                return {
                    ...mergedRoute,
                    author: authorMap.get(r.user_id) ?? null,
                    continent: this.planningMapper.resolveRouteContinent(
                        r.countries,
                        r.continent,
                    ),
                    country_names: this.planningMapper.resolveRouteCountryNames(
                        r.countries,
                    ),
                    date_range_text: this.planningMapper.formatDateRangeText(r),
                    local_currency_symbol:
                        this.planningMapper.resolveCurrencySymbol(
                            mergedRoute.currency,
                        ),
                    preview_place_names: previewPlaceNames,
                    total_stops_count: routeStops.length,
                    unseen_stops_count: unseenStops.length,
                    unseen_stop_ids: unseenStops.map((s) => s.id),
                };
            }),
        );

        return {
            mode: 'ROUTES',
            personalized_for_preferences:
                currentUser?.onboarding_preferences ?? [],
            items: enrichedFeedRoutes,
            count: enrichedFeedRoutes.length,
            total_count: totalCount,
            offset,
            limit,
            has_more: hasMore,
            next_offset: hasMore ? offset + enrichedFeedRoutes.length : null,
        };
    }

    /**
     * Swipe & Pick Mekan Destesi için güvenilir (Trust Score >= 50) yerel veya global gezginleri
     * yayınlanmış rota sayıları ve ülke meta verileriyle birlikte listeler.
     */
    async getDeckTravelers(query: DeckTravelersQueryDto): Promise<{
        scope: 'LOCAL' | 'GLOBAL';
        items: DeckTravelerSummary[];
        count: number;
    }> {
        const scope: 'LOCAL' | 'GLOBAL' = query.scope ?? 'LOCAL';
        const limit = query.limit ?? 50;
        const shadowbanThreshold = this.configService.get<number>(
            'quotas.trustScoreShadowbanThreshold',
            50,
        );
        const countryFilter = parseMultiCountryFilter(query.countries);
        const userRepo =
            this.userRepo ?? this.routeRepo.manager?.getRepository(User);

        if (!userRepo || typeof userRepo.createQueryBuilder !== 'function') {
            return {
                scope,
                items: [],
                count: 0,
            };
        }

        const qb = userRepo
            .createQueryBuilder('user')
            .leftJoin(
                Route,
                'route',
                'route.user_id = user.id AND route.status = :publishedStatus',
                { publishedStatus: RouteStatus.PUBLISHED },
            )
            .select('user.id', 'id')
            .addSelect('user.username', 'username')
            .addSelect('user.display_name', 'display_name')
            .addSelect('user.avatar_url', 'avatar_url')
            .addSelect('user.home_country_code', 'home_country_code')
            .addSelect('user.home_city', 'home_city')
            .addSelect('user.global_rank', 'global_rank')
            .addSelect('user.global_points', 'global_points')
            .addSelect('user.trust_score', 'trust_score')
            .addSelect('COUNT(route.id)', 'routes_count')
            .where('user.trust_score >= :shadowbanThreshold', {
                shadowbanThreshold,
            });

        if (scope === 'LOCAL' && countryFilter.codes.length > 0) {
            qb.andWhere(
                "UPPER(COALESCE(user.home_country_code, '')) IN (:...countryCodes)",
                {
                    countryCodes: countryFilter.codes,
                },
            );
        }

        qb.groupBy('user.id');

        if (scope === 'GLOBAL') {
            qb.addSelect(
                `CASE WHEN user.global_rank IN ('${GlobalRank.ELITE_TRAVELER}', '${GlobalRank.MASTER_OF_ROUTES}') OR COUNT(route.id) >= 5 THEN 1 ELSE 0 END`,
                'is_global_explorer_sort',
            )
                .orderBy('is_global_explorer_sort', 'DESC')
                .addOrderBy('COUNT(route.id)', 'DESC')
                .addOrderBy('user.global_points', 'DESC');
        } else {
            qb.orderBy('COUNT(route.id)', 'DESC').addOrderBy(
                'user.global_points',
                'DESC',
            );
        }

        const rawRows =
            (await qb.limit(limit).getRawMany<{
                id: string;
                username: string;
                display_name: string | null;
                avatar_url: string | null;
                home_country_code: string | null;
                home_city: string | null;
                global_rank: GlobalRank;
                global_points: number | string | null;
                trust_score?: number | string | null;
                routes_count: number | string | null;
            }>()) ?? [];

        const allowedCountryCodeSet = new Set(countryFilter.codes);

        const mappedWithSortMeta = rawRows
            .filter((row) => {
                if (
                    row.trust_score !== undefined &&
                    row.trust_score !== null &&
                    Number(row.trust_score) < shadowbanThreshold
                ) {
                    return false;
                }
                if (scope === 'LOCAL' && allowedCountryCodeSet.size > 0) {
                    const rowCode = (row.home_country_code ?? '')
                        .trim()
                        .toUpperCase();
                    if (!allowedCountryCodeSet.has(rowCode)) {
                        return false;
                    }
                }
                return true;
            })
            .map((row) => {
                const upperCountryCode = (row.home_country_code ?? '')
                    .trim()
                    .toUpperCase();
                const countryMeta = upperCountryCode
                    ? resolveCountryMetadata(upperCountryCode)
                    : null;
                const routesCount = Number(row.routes_count ?? 0);
                const globalPoints = Number(row.global_points ?? 0);
                const globalRank = row.global_rank ?? GlobalRank.WANDERER;
                const isGlobalExplorer =
                    globalRank === GlobalRank.ELITE_TRAVELER ||
                    globalRank === GlobalRank.MASTER_OF_ROUTES ||
                    routesCount >= 5;

                const item: DeckTravelerSummary = {
                    id: row.id,
                    username: row.username,
                    display_name: row.display_name?.trim() || row.username,
                    avatar_url: row.avatar_url ?? '',
                    home_country_code: upperCountryCode,
                    home_country_name: countryMeta?.name_tr ?? upperCountryCode,
                    home_city: row.home_city ?? '',
                    flag_emoji: countryMeta?.flag_emoji ?? '',
                    global_rank: globalRank,
                    rank_label: GLOBAL_RANK_LABELS[globalRank] ?? globalRank,
                    routes_count: routesCount,
                    is_global_explorer: isGlobalExplorer,
                };

                return { item, globalPoints };
            });

        mappedWithSortMeta.sort((a, b) => {
            if (scope === 'GLOBAL') {
                const globalDiff =
                    Number(b.item.is_global_explorer) -
                    Number(a.item.is_global_explorer);
                if (globalDiff !== 0) return globalDiff;
            }
            const routeDiff = b.item.routes_count - a.item.routes_count;
            if (routeDiff !== 0) return routeDiff;
            return b.globalPoints - a.globalPoints;
        });

        const items = mappedWithSortMeta
            .slice(0, limit)
            .map((entry) => entry.item);

        return {
            scope,
            items,
            count: items.length,
        };
    }

    /**
     * Keşif Destesi sağa/sola kaydırma ve Trust Score güncellemesi
     */
    async recordSwipe(routeId: string, dto: SwipeRouteDto) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }

        if (this.routeStatsRepo) {
            const existingStats = await this.routeStatsRepo.findOne({
                where: { route_id: routeId },
            });
            if (!existingStats) {
                await this.routeStatsRepo.save(
                    this.routeStatsRepo.create({
                        route_id: routeId,
                        fork_count: 0,
                        swipe_right_count: dto.direction === 'RIGHT' ? 1 : 0,
                        swipe_left_count: dto.direction === 'LEFT' ? 1 : 0,
                    }),
                );
            } else {
                await this.routeStatsRepo.increment(
                    { route_id: routeId },
                    dto.direction === 'RIGHT'
                        ? 'swipe_right_count'
                        : 'swipe_left_count',
                    1,
                );
            }
        }

        const updatedTrustScore =
            await this.gamificationService.recalculateUserTrustScore(
                route.user_id,
            );

        return {
            route_id: route.id,
            direction: dto.direction,
            creator_trust_score: updatedTrustScore,
        };
    }
}
