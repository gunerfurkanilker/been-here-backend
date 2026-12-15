import { InjectQueue } from '@nestjs/bullmq';
import {
    BadRequestException,
    Injectable,
    Logger,
    NotFoundException,
    Optional,
    ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { Repository } from 'typeorm';
import { PlaceStatus } from '../../../common/enums';
import { GeographyService } from '../../geography/geography.service';
import {
    GOOGLE_MAPS_SOLUTION_ID,
    NON_VENUE_GOOGLE_TYPES,
    PLACE_REFRESH_QUEUE,
} from '../constants/places.constants';
import { FetchGooglePlacesDto } from '../dto/places.dto';
import { Place, PlaceMediaGalleryItem } from '../entities/place.entity';
import { PlaceEnrichmentMapper } from '../mappers/place-enrichment.mapper';
import { PlaceCandidatePolicy } from '../policies/place-candidate.policy';
import {
    GooglePlaceApiPayload,
    GooglePlaceCandidate,
    GoogleTextSearchOptions,
    GooglePlacePhoto,
    PlaceDiscoveryEnrichedFields,
    PlaceWarningsInfo,
} from '../types/places.types';
import { PlaceRelationsService } from './place-relations.service';

@Injectable()
export class PlaceGoogleSyncService {
    private readonly logger = new Logger(PlaceGoogleSyncService.name);

    constructor(
        @InjectRepository(Place)
        private readonly placeRepo: Repository<Place>,
        private readonly configService: ConfigService,
        private readonly enrichmentMapper: PlaceEnrichmentMapper,
        private readonly candidatePolicy: PlaceCandidatePolicy,
        @Optional()
        private readonly placeRelationsService?: PlaceRelationsService,
        @Optional()
        @InjectQueue(PLACE_REFRESH_QUEUE)
        private readonly placeRefreshQueue?: Queue,
        @Optional()
        private readonly geographyService?: GeographyService,
    ) {}

    /**
     * Google Places bağımlılığı askıdayken (GOOGLE_PLACES_ENABLED != true)
     * hiçbir Google çağrısı yapılmaz; mevcut DB verisi olduğu gibi kullanılır.
     */
    public isGooglePlacesEnabled(): boolean {
        return this.configService.get<boolean>('googlePlaces.enabled') === true;
    }

    public isPlaceStale(lastSyncedAt: Date): boolean {
        const refreshDays = this.configService.get<number>(
            'googlePlaces.lazyRefreshDays',
            30,
        );
        const thresholdMs = refreshDays * 24 * 60 * 60 * 1000;
        return Date.now() - new Date(lastSyncedAt).getTime() > thresholdMs;
    }

    public async enqueueLazyRefresh(
        placeId: string,
        googlePlaceId: string,
    ): Promise<void> {
        if (!this.isGooglePlacesEnabled()) {
            return;
        }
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

    /**
     * TRD 4.2: Kullanıcı tetiklemeli Google Places API çağrısı ve JSONB Upsert
     * Tek harfli ("A" vb.) aramaların Google Places API'den binlerce alakasız mekan döndürmesini
     * önlemek için en az 3 karakterli arama metni zorunludur.
     */
    public async fetchAndUpsertFromGoogle(
        dto: FetchGooglePlacesDto,
        options: GoogleTextSearchOptions = {},
    ): Promise<
        Array<Place & PlaceWarningsInfo & PlaceDiscoveryEnrichedFields>
    > {
        if (!this.isGooglePlacesEnabled()) {
            throw new ServiceUnavailableException(
                'Google Haritalar araması şu anda devre dışı.',
            );
        }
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
            options,
        );
        const results: Place[] = [];

        for (const candidate of candidates) {
            if (
                !this.enrichmentMapper.hasPlacePhoto({
                    photo_urls: candidate.photo_urls,
                    media_gallery: candidate.media_gallery,
                })
            ) {
                continue;
            }
            const upserted = await this.upsertSingleGoogleCandidate(
                candidate,
                lang,
                options.aliasQuery?.trim() || trimmedQuery,
            );
            if (this.enrichmentMapper.hasPlacePhoto(upserted)) {
                results.push(upserted);
            }
        }

        const relatedRouteIdsMap =
            (await this.placeRelationsService?.getRelatedPublishedRouteIdsMap(
                results.map((p) => p.id),
            )) ?? new Map<string, string[]>();
        const hasCoordinates = dto.lat !== undefined && dto.lng !== undefined;

        return results.map((place) => ({
            ...place,
            ...this.enrichmentMapper.enrichPlaceDiscoveryFields(place, {
                distanceKm: hasCoordinates
                    ? this.enrichmentMapper.calculateDistanceKm(
                          dto.lat!,
                          dto.lng!,
                          place,
                      )
                    : null,
                relatedRouteIds: relatedRouteIdsMap.get(place.id) ?? [],
            }),
            ...this.enrichmentMapper.buildPlaceWarnings(place),
        }));
    }

    public async upsertSingleGoogleCandidate(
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
                            return this.candidatePolicy.arePlacesNearDuplicates(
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

        const newStatus = this.enrichmentMapper.mapBusinessStatusToPlaceStatus(
            candidate.business_status,
        );
        const uiCategory = this.enrichmentMapper.mapGoogleTypesToUiCategory(
            candidate.types,
        );
        const parsedOpeningHours = this.enrichmentMapper.parseOpeningHours(
            candidate.weekday_descriptions,
        );
        const resolvedSummary =
            candidate.short_summary?.trim() ||
            this.enrichmentMapper.extractEditorialSummary(
                candidate.raw_payload,
            ) ||
            null;
        const resolvedCategoryLabel =
            candidate.category_label?.trim() ||
            this.enrichmentMapper.resolveCategoryLabel({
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
        const resolvedEstimatedDuration =
            this.enrichmentMapper.resolveEstimatedDurationMinutes({
                estimated_duration_minutes:
                    candidate.estimated_duration_minutes,
                ui_category: uiCategory,
                google_types: candidate.types,
            });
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
            this.candidatePolicy.normalizePlaceText(cleanQueryAlias) !==
                this.candidatePolicy.normalizePlaceText(candidate.name);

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
            if (
                typeof candidate.estimated_duration_minutes === 'number' &&
                Number.isFinite(candidate.estimated_duration_minutes) &&
                candidate.estimated_duration_minutes > 0
            ) {
                existing.estimated_duration_minutes = resolvedEstimatedDuration;
            } else if (
                !existing.estimated_duration_minutes ||
                existing.estimated_duration_minutes <= 0
            ) {
                existing.estimated_duration_minutes = resolvedEstimatedDuration;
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
            estimated_duration_minutes: resolvedEstimatedDuration,
            photo_urls: resolvedPhotoUrls,
            media_gallery: resolvedMediaGallery,
            is_from_google_fallback: true,
            community_vibes: {},
            community_warnings: {},
            verified_hype_score: 0,
            status: newStatus,
            opening_hours: parsedOpeningHours,
            raw_google_payload: candidate.raw_payload,
            ai_overview_translations: {},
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
    public async refreshPlaceFromGoogle(
        placeId: string,
    ): Promise<Place | null> {
        const place = await this.placeRepo.findOne({ where: { id: placeId } });
        if (!place) {
            return null;
        }
        if (!this.isGooglePlacesEnabled()) {
            return place;
        }

        const apiKey = this.configService
            .get<string>('googlePlaces.apiKey')
            ?.trim();
        if (apiKey && place.google_place_id) {
            try {
                const fields =
                    'id,displayName,businessStatus,types,location,regularOpeningHours,utcOffsetMinutes,addressComponents,rating,userRatingCount,editorialSummary,formattedAddress,shortFormattedAddress,primaryTypeDisplayName,photos';
                const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(
                    place.google_place_id,
                )}?fields=${fields}`;
                const response = await fetch(url, {
                    headers: {
                        'X-Goog-Api-Key': apiKey,
                        'X-Goog-Maps-Solution-ID': GOOGLE_MAPS_SOLUTION_ID,
                    },
                });
                if (response.ok) {
                    const data =
                        (await response.json()) as GooglePlaceApiPayload;
                    place.status =
                        this.enrichmentMapper.mapBusinessStatusToPlaceStatus(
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
                        place.ui_category =
                            this.enrichmentMapper.mapGoogleTypesToUiCategory(
                                data.types,
                            );
                    }
                    if (data.regularOpeningHours?.weekdayDescriptions) {
                        place.opening_hours =
                            this.enrichmentMapper.parseOpeningHours(
                                data.regularOpeningHours.weekdayDescriptions,
                            );
                    }
                    if (
                        Array.isArray(data.addressComponents) &&
                        data.addressComponents.length > 0
                    ) {
                        const addressMeta =
                            this.enrichmentMapper.extractAddressMetadata(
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

        if (
            !place.estimated_duration_minutes ||
            place.estimated_duration_minutes <= 0
        ) {
            place.estimated_duration_minutes =
                this.enrichmentMapper.resolveEstimatedDurationMinutes({
                    ui_category: place.ui_category,
                    google_types: place.google_types,
                });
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
     * Kart arka yüzündeki kapak galerisi için mekanın en az `minPhotos`
     * fotoğrafı olmasını sağlar. Deste otomatik tohumlaması maliyet için
     * mekan başına 1 fotoğraf çözer; burada yalnızca kartı çevrilen mekan
     * için `raw_google_payload.photos` içindeki ek fotoğraflar çözülüp
     * kaydedilir. Ek fotoğraf yoksa Google'a hiç istek atılmaz.
     */
    public async ensurePlaceGallery(
        placeId: string,
        minPhotos = 3,
    ): Promise<{
        photo_urls: string[];
        media_gallery: PlaceMediaGalleryItem[];
    }> {
        const place = await this.placeRepo.findOne({ where: { id: placeId } });
        if (!place) {
            throw new NotFoundException('Mekan bulunamadı.');
        }
        const currentGallery = Array.isArray(place.media_gallery)
            ? place.media_gallery
            : [];
        const currentUrls = Array.isArray(place.photo_urls)
            ? place.photo_urls
            : [];
        const current = {
            photo_urls: currentUrls,
            media_gallery: currentGallery,
        };
        const currentCount = Math.max(
            currentGallery.length,
            currentUrls.length,
        );
        if (currentCount >= minPhotos || !this.isGooglePlacesEnabled()) {
            return current;
        }

        const rawPhotos = (
            place.raw_google_payload as { photos?: unknown } | null
        )?.photos;
        if (!Array.isArray(rawPhotos) || rawPhotos.length <= currentCount) {
            return current;
        }

        const apiKey = this.configService
            .get<string>('googlePlaces.apiKey')
            ?.trim();
        if (!apiKey) {
            return current;
        }

        const resolved = await this.resolveGooglePlacePhotos(
            rawPhotos as GooglePlacePhoto[],
            apiKey,
            minPhotos,
        );
        if (resolved.photoUrls.length <= currentCount) {
            return current;
        }

        await this.placeRepo.update(place.id, {
            photo_urls: resolved.photoUrls,
            media_gallery: resolved.mediaGallery,
        });
        return {
            photo_urls: resolved.photoUrls,
            media_gallery: resolved.mediaGallery,
        };
    }

    public async resolveGooglePlacePhotos(
        photos: GooglePlacePhoto[] | undefined,
        apiKey: string,
        maxPhotos = 5,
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
                        'X-Goog-Maps-Solution-ID': GOOGLE_MAPS_SOLUTION_ID,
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
        options: GoogleTextSearchOptions = {},
    ): Promise<GooglePlaceCandidate[]> {
        const regionCode = options.regionCode?.trim().toLowerCase() || null;
        const allowedCountryCodes = new Set(
            (options.allowedCountryCodes ?? [])
                .map((code) => code.trim().toUpperCase())
                .filter(Boolean),
        );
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
                if (regionCode) {
                    body.regionCode = regionCode;
                }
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
                            'X-Goog-Maps-Solution-ID': GOOGLE_MAPS_SOLUTION_ID,
                            'X-Goog-FieldMask':
                                'places.id,places.displayName,places.location,places.types,places.primaryType,places.primaryTypeDisplayName,places.businessStatus,places.regularOpeningHours,places.utcOffsetMinutes,places.addressComponents,places.formattedAddress,places.shortFormattedAddress,places.rating,places.userRatingCount,places.editorialSummary,places.photos',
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
                this.candidatePolicy.isVenuePlaceCandidate(p),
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
                        pTypes.every((t) => NON_VENUE_GOOGLE_TYPES.has(t))
                    );
                });

                if (!allRejectedWereRegions) {
                    const landmarkRetryPlaces = await executePlacesFetch({
                        languageCode: lang,
                        textQuery: dto.query.trim(),
                        includedType: dto.google_type || 'tourist_attraction',
                        ...(regionCode ? { regionCode } : {}),
                    });
                    venuePlaces = landmarkRetryPlaces.filter((p) =>
                        this.candidatePolicy.isVenuePlaceCandidate(p),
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
                        this.candidatePolicy.isVenuePlaceCandidate(p),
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
                const addressMeta =
                    this.enrichmentMapper.extractAddressMetadata(
                        p.addressComponents,
                    );
                // Konum kısıtlı aramalarda (ör. Keşif Destesi'nde seçili ülkeler) ülke dışı
                // sonuçlar foto çözümlemeye (ek maliyet) girmeden elenir.
                if (
                    allowedCountryCodes.size > 0 &&
                    !allowedCountryCodes.has(
                        (addressMeta.country_code ?? '').toUpperCase(),
                    )
                ) {
                    continue;
                }
                const name = p.displayName?.text?.trim() || 'Unknown Place';
                const lat = p.location?.latitude ?? dto.lat ?? 38.4189;
                const lng = p.location?.longitude ?? dto.lng ?? 27.1287;

                const isNearDuplicate = dedupedVenues.some((kept) =>
                    this.candidatePolicy.arePlacesNearDuplicates(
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
