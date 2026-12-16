import {
    Injectable,
    Logger,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, SelectQueryBuilder } from 'typeorm';
import {
    expandCityFilterVariants,
    getContinentCountryMatchers,
    parseMultiContinentFilter,
    parseMultiCountryFilter,
    resolveRegionCountryMatchers,
} from '../../common/constants/geography.constants';
import {
    APPROVED_CURATED_GOOGLE_TYPES_ARRAY,
    EXCLUDED_NON_CURATED_GOOGLE_TYPES_ARRAY,
    HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES_ARRAY,
    HIGH_VALUE_LANDMARK_TYPES_ARRAY,
} from '../../common/constants/place-types.constants';
import { normalizeUiCategory, PlaceStatus } from '../../common/enums';
import { User } from '../users/entities/user.entity';
import {
    AddPlaceVibesDto,
    AddPlaceWarningsDto,
    NearbyPlacesQueryDto,
    PlacesFeedQueryDto,
    SearchPlacesQueryDto,
} from './dto/places.dto';
import { Place } from './entities/place.entity';
import { PlaceEnrichmentMapper } from './mappers/place-enrichment.mapper';
import { PlaceCandidatePolicy } from './policies/place-candidate.policy';
import { PlaceGoogleSyncService } from './services/place-google-sync.service';
import { PlaceListsService } from './services/place-lists.service';
import { PlaceRelationsService } from './services/place-relations.service';
import {
    PlaceDiscoveryEnrichedFields,
    PlaceWarningsInfo,
} from './types/places.types';

@Injectable()
export class PlacesService {
    private readonly logger = new Logger(PlacesService.name);
    private hasCleanedMockPlaces = false;

    constructor(
        @InjectRepository(Place)
        private readonly placeRepo: Repository<Place>,
        private readonly configService: ConfigService,
        private readonly enrichmentMapper: PlaceEnrichmentMapper,
        private readonly candidatePolicy: PlaceCandidatePolicy,
        @Optional()
        private readonly placeRelationsService?: PlaceRelationsService,
        @Optional()
        private readonly placeListsService?: PlaceListsService,
        @Optional()
        private readonly placeGoogleSyncService?: PlaceGoogleSyncService,
    ) {}

    /**
     * TRD 4.1: DB-First PostGIS + Çoklu Dil JSONB + Trigram Fuzzy Arama Sorgusu
     * Kullanıcıya iki ayrı arama modu sunar:
     * 1 - NEARBY ("Yakınımdaki Konumları Göster")
     * 2 - GLOBAL ("Konum Bağımsız Genel Arama")
     * Not: Kapalı mekanlar da sonuçlarda gösterilir (gereksiz Google API çağrısını önlemek için),
     * ancak aktif mekanların altında sıralanır ve status_warning / opening_hours_warning ile döner.
     */
    public async searchPlaces(
        query: SearchPlacesQueryDto,
        currentUser?: User | null,
    ) {
        const apiKey = this.configService
            ?.get<string>('googlePlaces.apiKey')
            ?.trim();
        if (apiKey) {
            await this.cleanUnreferencedMockPlacesOnce(apiKey);
        }

        const userLanguage = query.lang || 'tr';
        const limit = query.limit ?? 20;
        const searchMode =
            query.search_mode ??
            (query.lat !== undefined && query.lng !== undefined
                ? 'NEARBY'
                : 'GLOBAL');

        const qb = this.placeRepo.createQueryBuilder('place');
        this.applyHasPhotoFilter(qb);

        if (query.q && query.q.trim().length > 0) {
            const searchQuery = query.q.trim();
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
            query.lat !== undefined &&
            query.lng !== undefined
        ) {
            const radiusInMeters = query.radius ?? 5000;
            qb.andWhere(
                `ST_DWithin(place.location, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography, :radius)`,
                { lng: query.lng, lat: query.lat, radius: radiusInMeters },
            );
        }

        this.applyGeographyFilters(qb, query);

        const normalizedCategory = normalizeUiCategory(query.ui_category);
        if (normalizedCategory) {
            qb.andWhere('place.ui_category = :uiCategory', {
                uiCategory: normalizedCategory,
            });
        }

        if (query.google_type) {
            qb.andWhere(`place.google_types @> :googleType::jsonb`, {
                googleType: JSON.stringify([query.google_type]),
            });
        }

        if (query.vibe) {
            qb.andWhere(`place.community_vibes ? :vibe`, {
                vibe: query.vibe,
            });
        }

        // Önce ACTIVE olanlar, sonra benzerlik skoru, mesafe (NEARBY) ve verified_hype_score
        qb.orderBy(
            `CASE WHEN place.status = 'ACTIVE' THEN 0 ELSE 1 END`,
            'ASC',
        );

        if (query.q && query.q.trim().length > 0) {
            qb.addOrderBy(
                `GREATEST(
                    word_similarity(normalize_search_text(:rawQ), normalize_search_text(place.default_name)),
                    word_similarity(normalize_search_text(:rawQ), normalize_search_text(COALESCE(place.name_translations ->> :lang, '')))
                )`,
                'DESC',
            )
                .addOrderBy('place.verified_hype_score', 'DESC')
                .addOrderBy('place.wikidata_sitelinks', 'DESC');
        } else if (
            searchMode === 'NEARBY' &&
            query.lat !== undefined &&
            query.lng !== undefined
        ) {
            qb.addOrderBy(
                'ST_Distance(place.location, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography)',
                'ASC',
            )
                .addOrderBy('place.verified_hype_score', 'DESC')
                .addOrderBy('place.wikidata_sitelinks', 'DESC');
        } else {
            // Önce gezgin doğrulamaları, sonra Wikidata popülerliği (sitelinks)
            qb.addOrderBy('place.verified_hype_score', 'DESC').addOrderBy(
                'place.wikidata_sitelinks',
                'DESC',
            );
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
        places = places.filter((p) => this.enrichmentMapper.isListablePlace(p));
        const filteredOutCount = rawFetchedCount - places.length;
        if (filteredOutCount > 0) {
            totalCount = Math.max(0, totalCount - filteredOutCount);
        }
        const placeIds = places.map((p) => p.id);
        const [flaggedMap, relatedRouteIdsMap] = await Promise.all([
            this.placeListsService
                ? this.placeListsService.getFlaggedListMapForUser(
                      currentUser?.id,
                      placeIds,
                  )
                : Promise.resolve(new Map<string, string[]>()),
            this.placeRelationsService
                ? this.placeRelationsService.getRelatedPublishedRouteIdsMap(
                      placeIds,
                  )
                : Promise.resolve(new Map<string, string[]>()),
        ]);

        const hasCoordinates =
            query.lat !== undefined && query.lng !== undefined;
        const enrichedItems = places.map((place) => {
            const flaggedInListIds = flaggedMap.get(place.id) ?? [];
            const distanceKm = hasCoordinates
                ? this.enrichmentMapper.calculateDistanceKm(
                      query.lat!,
                      query.lng!,
                      place,
                  )
                : null;
            return {
                ...place,
                ...this.enrichmentMapper.enrichPlaceDiscoveryFields(place, {
                    distanceKm,
                    relatedRouteIds: relatedRouteIdsMap.get(place.id) ?? [],
                }),
                is_flagged: flaggedInListIds.length > 0,
                flagged_in_list_ids: flaggedInListIds,
                ...this.enrichmentMapper.buildPlaceWarnings(place),
            };
        });

        const trimmedQueryLength = query.q?.trim().length ?? 0;

        return {
            search_mode: searchMode,
            items: enrichedItems,
            count: enrichedItems.length,
            total_count: Math.max(totalCount, enrichedItems.length),
            can_fetch_from_google:
                this.configService?.get<boolean>('googlePlaces.enabled') ===
                    true && trimmedQueryLength >= 3,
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
    public async getPersonalizedPlacesFeed(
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
            const [flaggedPlaceIds, routeStopPlaceIds] = await Promise.all([
                this.placeListsService
                    ? this.placeListsService.getUserFlaggedPlaceIds(
                          currentUser.id,
                      )
                    : Promise.resolve([]),
                this.placeRelationsService
                    ? this.placeRelationsService.getUserRouteStopPlaceIds(
                          currentUser.id,
                      )
                    : Promise.resolve([]),
            ]);

            for (const pid of flaggedPlaceIds) {
                interactedPlaceIds.add(pid);
            }
            for (const pid of routeStopPlaceIds) {
                interactedPlaceIds.add(pid);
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
        places = places.filter((p) => this.enrichmentMapper.isListablePlace(p));
        const filteredOutCount = rawFetchedCount - places.length;
        if (filteredOutCount > 0) {
            totalCount = Math.max(0, totalCount - filteredOutCount);
            hasMore = offset + places.length < totalCount;
        }
        const placeIds = places.map((p) => p.id);
        const [flaggedMap, relatedRouteIdsMap] = await Promise.all([
            this.placeListsService
                ? this.placeListsService.getFlaggedListMapForUser(
                      currentUser?.id,
                      placeIds,
                  )
                : Promise.resolve(new Map<string, string[]>()),
            this.placeRelationsService
                ? this.placeRelationsService.getRelatedPublishedRouteIdsMap(
                      placeIds,
                  )
                : Promise.resolve(new Map<string, string[]>()),
        ]);

        const enrichedItems = places.map((place) => {
            const flaggedInListIds = flaggedMap.get(place.id) ?? [];
            return {
                ...place,
                ...this.enrichmentMapper.enrichPlaceDiscoveryFields(place, {
                    relatedRouteIds: relatedRouteIdsMap.get(place.id) ?? [],
                }),
                is_flagged: flaggedInListIds.length > 0,
                flagged_in_list_ids: flaggedInListIds,
                is_preferred_category: preferredCategories.has(
                    place.ui_category,
                ),
                ...this.enrichmentMapper.buildPlaceWarnings(place),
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
     * Manifesto 5.1.2: Yakındaki Benzer Noktalar ve Konum Bazlı Keşif (Contextual Nearby Discovery)
     * Keşif önerilerinde sadece ACTIVE mekanlar önerilir ve çalışma günü uyarıları eklenir.
     */
    public async findNearbyContextual(
        placeId: string,
        query: NearbyPlacesQueryDto,
    ) {
        const basePlace = await this.findById(placeId, false);
        const radius = query.radius ?? 3000;
        const baseCoords = basePlace.location?.coordinates;
        if (!Array.isArray(baseCoords) || baseCoords.length < 2) {
            // Konumu olmayan mekan (Google verisi silindi): yakın mekan aranamaz.
            return {
                base_place_id: basePlace.id,
                ui_category: basePlace.ui_category,
                radius_meters: radius,
                items: [],
                count: 0,
                can_fetch_from_google: false,
            };
        }
        const [lng, lat] = baseCoords;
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
        qb.orderBy('place.verified_hype_score', 'DESC')
            .addOrderBy('place.wikidata_sitelinks', 'DESC')
            .limit(limit);

        const nearbyRaw = await qb.getMany();
        const nearby = nearbyRaw.filter((p) => {
            if (!this.enrichmentMapper.isListablePlace(p)) {
                return false;
            }
            const coords = p.location?.coordinates;
            if (!Array.isArray(coords) || coords.length < 2) {
                return true;
            }
            return !this.candidatePolicy.arePlacesNearDuplicates(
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
        const relatedRouteIdsMap =
            (await this.placeRelationsService?.getRelatedPublishedRouteIdsMap(
                nearby.map((p) => p.id),
            )) ?? new Map<string, string[]>();
        const enrichedNearby = nearby.map((p) => ({
            ...p,
            ...this.enrichmentMapper.enrichPlaceDiscoveryFields(p, {
                distanceKm: this.enrichmentMapper.calculateDistanceKm(
                    lat,
                    lng,
                    p,
                ),
                relatedRouteIds: relatedRouteIdsMap.get(p.id) ?? [],
            }),
            ...this.enrichmentMapper.buildPlaceWarnings(p),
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
    public async findById(
        id: string,
        triggerLazyRefresh = true,
    ): Promise<Place & PlaceWarningsInfo & PlaceDiscoveryEnrichedFields> {
        const place = await this.placeRepo.findOne({ where: { id } });
        if (!place) {
            throw new NotFoundException('Mekan bulunamadı.');
        }

        if (
            triggerLazyRefresh &&
            place.google_place_id &&
            this.placeGoogleSyncService?.isPlaceStale(place.last_synced_at)
        ) {
            void this.placeGoogleSyncService.enqueueLazyRefresh(
                place.id,
                place.google_place_id,
            );
        }

        const relatedRouteIdsMap =
            (await this.placeRelationsService?.getRelatedPublishedRouteIdsMap([
                place.id,
            ])) ?? new Map<string, string[]>();

        return {
            ...place,
            ...this.enrichmentMapper.enrichPlaceDiscoveryFields(place, {
                relatedRouteIds: relatedRouteIdsMap.get(place.id) ?? [],
            }),
            ...this.enrichmentMapper.buildPlaceWarnings(place),
        };
    }

    /**
     * Manifesto 5.1.4: Topluluk Kaynaklı Vibe Etiketleri Oylaması
     */
    public async addCommunityVibes(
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
    public async addCommunityWarnings(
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
                const asciiNorm =
                    this.candidatePolicy.normalizePlaceText(token);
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

    private applyHasPhotoFilter(qb: SelectQueryBuilder<Place>): void {
        // OSM mekanları fotoğrafsız da listelenir (bkz. isListablePlace).
        qb.andWhere(
            `(place.source = 'osm' OR jsonb_array_length(COALESCE(place.photo_urls, '[]'::jsonb)) > 0 OR jsonb_array_length(COALESCE(place.media_gallery, '[]'::jsonb)) > 0)`,
        );
    }

    private async cleanUnreferencedMockPlacesOnce(
        apiKey?: string,
    ): Promise<void> {
        // Bu temizlik fotoğrafsız mekanları da siler; Google askıdayken (ve veri
        // silindikten sonra) tüm mekanları silmemesi için yalnızca Google açıkken çalışır.
        if (
            this.hasCleanedMockPlaces ||
            !apiKey ||
            this.configService?.get<boolean>('googlePlaces.enabled') !== true ||
            typeof this.placeRepo?.query !== 'function'
        ) {
            return;
        }
        this.hasCleanedMockPlaces = true;
        try {
            await this.placeRepo.query(
                `DELETE FROM places
                WHERE (
                    google_place_id LIKE 'ChIJ_mock_%'
                    OR (
                        jsonb_array_length(COALESCE(photo_urls, '[]'::jsonb)) = 0
                        AND jsonb_array_length(COALESCE(media_gallery, '[]'::jsonb)) = 0
                    )
                    OR (
                        jsonb_typeof(google_types) = 'array'
                        AND jsonb_array_length(google_types) > 0
                        AND google_types <@ '["locality","sublocality","sublocality_level_1","sublocality_level_2","neighborhood","political","administrative_area_level_1","administrative_area_level_2","administrative_area_level_3","country","continent","postal_code","route","geocode","colloquial_area"]'::jsonb
                    )
                    OR (
                        EXISTS (
                            SELECT 1
                            FROM jsonb_array_elements_text(
                                CASE WHEN jsonb_typeof(google_types) = 'array' THEN google_types ELSE '[]'::jsonb END
                            ) AS elem
                            WHERE elem IN ('clothing_store','wholesaler','shoe_store','jewelry_store','electronics_store','furniture_store','hardware_store','home_goods_store','convenience_store','supermarket','grocery_store','auto_parts_store','cell_phone_store','liquor_store','real_estate_agency','insurance_agency','accounting','lawyer','bank','atm','car_dealer','car_rental','car_repair','car_wash','gas_station','plumber','electrician','locksmith','moving_company','storage','laundry','dry_cleaning','tailor','funeral_home','hospital','doctor','dentist','pharmacy','drugstore','veterinary_care','hair_care','hair_salon','barber_shop','beauty_salon','nail_salon','school','primary_school','secondary_school','local_government_office','post_office','police','parking')
                        )
                        AND NOT EXISTS (
                            SELECT 1
                            FROM jsonb_array_elements_text(
                                CASE WHEN jsonb_typeof(google_types) = 'array' THEN google_types ELSE '[]'::jsonb END
                            ) AS lm
                            WHERE LOWER(lm) = ANY($3::text[])
                        )
                    )
                    OR LOWER(COALESCE(raw_google_payload->>'primaryType', '')) = ANY($1::text[])
                    OR (
                        LOWER(COALESCE(raw_google_payload->>'primaryType', '')) = ANY($2::text[])
                        AND NOT EXISTS (
                            SELECT 1
                            FROM jsonb_array_elements_text(
                                CASE WHEN jsonb_typeof(google_types) = 'array' THEN google_types ELSE '[]'::jsonb END
                            ) AS lm
                            WHERE LOWER(lm) = ANY($3::text[])
                        )
                    )
                    OR (
                        jsonb_typeof(google_types) = 'array'
                        AND jsonb_array_length(google_types) > 0
                        AND NOT EXISTS (
                            SELECT 1
                            FROM jsonb_array_elements_text(google_types) AS elem
                            WHERE LOWER(elem) = ANY($4::text[])
                               OR (
                                   NOT (LOWER(elem) = ANY($2::text[]))
                                   AND LOWER(elem) ~ '_(restaurant|cafe|bar|hotel|museum|beach|temple|shrine)$'
                               )
                        )
                    )
                )
                AND id NOT IN (SELECT place_id FROM route_stops WHERE place_id IS NOT NULL)
                AND id NOT IN (SELECT place_id FROM place_list_items WHERE place_id IS NOT NULL)`,
                [
                    [...HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES_ARRAY],
                    [...EXCLUDED_NON_CURATED_GOOGLE_TYPES_ARRAY],
                    [...HIGH_VALUE_LANDMARK_TYPES_ARRAY],
                    [...APPROVED_CURATED_GOOGLE_TYPES_ARRAY],
                ],
            );
        } catch (error) {
            this.logger.warn(
                `Failed to clean unreferenced mock places: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
        }
    }
}
