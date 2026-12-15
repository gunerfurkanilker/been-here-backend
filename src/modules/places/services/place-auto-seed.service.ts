import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    COUNTRIES_CATALOG,
    expandCityFilterVariants,
    parseMultiCountryFilter,
    resolveCountryMetadata,
} from '../../../common/constants/geography.constants';
import {
    AUTO_SEED_ATTEMPT_COOLDOWN_MS,
    AUTO_SEED_CURATED_CATEGORIES,
    AUTO_SEED_FATAL_HTTP_STATUSES,
    AUTO_SEED_MAX_TARGETS,
    AUTO_SEED_PHOTO_BATCH_SIZE,
    AUTO_SEED_RATE_LIMIT_COOLDOWN_MS,
    GOOGLE_MAPS_SOLUTION_ID,
    GOOGLE_PLACES_SEARCH_FIELD_MASK,
    GOOGLE_PLACES_SEARCH_TEXT_URL,
} from '../constants/places.constants';
import { Place } from '../entities/place.entity';
import { PlaceEnrichmentMapper } from '../mappers/place-enrichment.mapper';
import { PlaceCandidatePolicy } from '../policies/place-candidate.policy';
import {
    AutoSeedLocationTarget,
    CollectedAutoSeedCandidate,
    GooglePlaceApiPayload,
    GooglePlaceCandidate,
    SeedTopRatedPlacesOptions,
    SeedTopRatedPlacesResult,
} from '../types/places.types';
import { PlaceGoogleSyncService } from './place-google-sync.service';

@Injectable()
export class PlaceAutoSeedService {
    private readonly logger = new Logger(PlaceAutoSeedService.name);
    private readonly inFlightAutoSeedLocks = new Map<
        string,
        Promise<SeedTopRatedPlacesResult>
    >();
    private readonly recentAutoSeedAttempts = new Map<string, number>();

    constructor(
        private readonly configService: ConfigService,
        private readonly enrichmentMapper: PlaceEnrichmentMapper,
        private readonly candidatePolicy: PlaceCandidatePolicy,
        private readonly googleSyncService: PlaceGoogleSyncService,
    ) {}

    /**
     * Rota Oluşturma (Swipe Deck) ekranında seçilen ülke/şehirde yeterli mekan (< 5) bulunmadığında
     * otomatik tetiklenen Google Places API (New) v1 en yüksek puanlı mekan doldurucusu (auto-seeder).
     * - API key yoksa sahte veri üretmeden NO_API_KEY döner.
     * - Yalnızca resmi Table A kürasyon kategorileriyle (strictTypeFiltering + minRating >= 4.0) sorgu atar.
     * - HTTP 429/403/400 durumunda otomatik retry yapmadan durur, 10 dk cooldown koyar ve hata fırlatmaz.
     * - Eşzamanlı aynı hedef isteklerini inFlightAutoSeedLocks ile tekilleştirir; 15 dk cooldown uygular.
     * - En çok oy alan (userRatingCount) ve kürasyondan geçen ilk targetCount (50) mekan için
     *   mekan başı 1 fotoğraf çözümleyip kanonik şehir/ülke eşlemesiyle veritabanına kaydeder.
     */
    public async seedTopRatedPlacesForLocations(
        options: SeedTopRatedPlacesOptions,
    ): Promise<SeedTopRatedPlacesResult> {
        if (this.configService?.get<boolean>('googlePlaces.enabled') !== true) {
            return {
                seededCount: 0,
                savedPlaces: [],
                skippedReason: 'GOOGLE_PLACES_DISABLED',
            };
        }
        const apiKey = this.configService
            ?.get<string>('googlePlaces.apiKey')
            ?.trim();
        if (!apiKey) {
            return {
                seededCount: 0,
                savedPlaces: [],
                skippedReason: 'NO_API_KEY',
            };
        }

        const lang = options.lang?.trim().toLowerCase() || 'tr';
        const targetCount = Math.min(
            100,
            Math.max(1, Math.floor(options.targetCount ?? 50)),
        );
        const rawMinRating =
            typeof options.minRating === 'number' &&
            Number.isFinite(options.minRating)
                ? options.minRating
                : 4.0;
        const minRating = Math.min(5.0, Math.max(0.5, rawMinRating));
        // Google Places API (New) minRating parametresi 0.5 adımlı değerler kabul eder
        const apiMinRating = Math.min(
            5.0,
            Math.max(0.5, Math.floor(minRating * 2) / 2),
        );
        const maxPhotosPerPlace = Math.min(
            3,
            Math.max(1, Math.floor(options.maxPhotosPerPlace ?? 1)),
        );

        const targets = this.buildAutoSeedTargets(
            options.cities,
            options.countryCodes,
            lang,
        );
        if (targets.length === 0) {
            return {
                seededCount: 0,
                savedPlaces: [],
                skippedReason: 'NO_TARGETS',
            };
        }

        const lockKey = targets
            .map((t) => t.key)
            .sort()
            .join('|');
        const existingInFlight = this.inFlightAutoSeedLocks.get(lockKey);
        if (existingInFlight) {
            return existingInFlight;
        }

        const now = Date.now();
        for (const [key, expiresAt] of this.recentAutoSeedAttempts.entries()) {
            if (expiresAt <= now) {
                this.recentAutoSeedAttempts.delete(key);
            }
        }

        const eligibleTargets = targets.filter(
            (target) =>
                (this.recentAutoSeedAttempts.get(target.key) ?? 0) <= now,
        );
        if (eligibleTargets.length === 0) {
            return {
                seededCount: 0,
                savedPlaces: [],
                skippedReason: 'COOLDOWN',
            };
        }

        const taskPromise = this.executeAutoSeedForTargets({
            apiKey,
            targets: eligibleTargets,
            lang,
            targetCount,
            minRating,
            apiMinRating,
            maxPhotosPerPlace,
        }).finally(() => {
            this.inFlightAutoSeedLocks.delete(lockKey);
        });

        this.inFlightAutoSeedLocks.set(lockKey, taskPromise);
        return taskPromise;
    }

    private resolveCountryForAutoSeedCity(
        city: string,
        preferredCountryCodes: string[],
    ): {
        countryCode: string | null;
        countryNameTr: string | null;
        countryNameEn: string | null;
    } {
        const cityNorm = this.candidatePolicy.normalizePlaceText(city);
        const cityVariants = new Set(
            expandCityFilterVariants(city).map((v) =>
                this.candidatePolicy.normalizePlaceText(v),
            ),
        );
        if (cityNorm) {
            cityVariants.add(cityNorm);
        }

        const matchesCountryCity = (
            country: (typeof COUNTRIES_CATALOG)[number],
        ): boolean => {
            for (const c of country.cities ?? []) {
                const names = [
                    c.name,
                    ...Object.values(c.name_translations ?? {}),
                ];
                if (
                    names.some((n) =>
                        cityVariants.has(
                            this.candidatePolicy.normalizePlaceText(n),
                        ),
                    )
                ) {
                    return true;
                }
                for (const d of c.districts ?? []) {
                    const dNames = [
                        d.name,
                        ...Object.values(d.name_translations ?? {}),
                    ];
                    if (
                        dNames.some((n) =>
                            cityVariants.has(
                                this.candidatePolicy.normalizePlaceText(n),
                            ),
                        )
                    ) {
                        return true;
                    }
                }
            }
            return false;
        };

        if (preferredCountryCodes.length > 0) {
            const preferredSet = new Set(preferredCountryCodes);
            const preferredMatch = COUNTRIES_CATALOG.find(
                (country) =>
                    preferredSet.has(country.code.toUpperCase()) &&
                    matchesCountryCity(country),
            );
            if (preferredMatch) {
                return {
                    countryCode: preferredMatch.code.toUpperCase(),
                    countryNameTr: preferredMatch.name_tr,
                    countryNameEn: preferredMatch.name_en,
                };
            }
            if (preferredCountryCodes.length === 1) {
                const code = preferredCountryCodes[0];
                const meta = resolveCountryMetadata(code);
                return {
                    countryCode: code,
                    countryNameTr: meta?.name_tr ?? null,
                    countryNameEn: meta?.name_en ?? null,
                };
            }
        }

        const catalogMatch = COUNTRIES_CATALOG.find((country) =>
            matchesCountryCity(country),
        );
        if (catalogMatch) {
            return {
                countryCode: catalogMatch.code.toUpperCase(),
                countryNameTr: catalogMatch.name_tr,
                countryNameEn: catalogMatch.name_en,
            };
        }

        return {
            countryCode: null,
            countryNameTr: null,
            countryNameEn: null,
        };
    }

    private buildAutoSeedTargets(
        cities: string[] | undefined,
        countryCodes: string[] | undefined,
        lang: string,
    ): AutoSeedLocationTarget[] {
        const isEnglish = lang.startsWith('en');

        const normalizedCountryCodes = Array.from(
            new Set(
                (Array.isArray(countryCodes) ? countryCodes : [])
                    .flatMap((raw) => {
                        const trimmed =
                            typeof raw === 'string' ? raw.trim() : '';
                        if (!trimmed) return [];
                        return parseMultiCountryFilter(trimmed).codes;
                    })
                    .map((code) => code.trim().toUpperCase())
                    .filter((code) => /^[A-Z]{2}$/.test(code)),
            ),
        );

        const uniqueCities: string[] = [];
        const seenCityNorms = new Set<string>();
        for (const rawCity of Array.isArray(cities) ? cities : []) {
            const trimmed = typeof rawCity === 'string' ? rawCity.trim() : '';
            if (!trimmed) continue;
            const lowerNoDot = trimmed.toLowerCase().replace(/\u0307/g, '');
            if (
                lowerNoDot === 'all' ||
                lowerNoDot === 'tümü' ||
                lowerNoDot === 'global'
            ) {
                continue;
            }
            const norm = this.candidatePolicy.normalizePlaceText(trimmed);
            if (!norm) {
                continue;
            }
            const cityVariantNorms = new Set<string>([
                norm,
                ...expandCityFilterVariants(trimmed)
                    .map((v) => this.candidatePolicy.normalizePlaceText(v))
                    .filter(Boolean),
            ]);
            const alreadySeen = Array.from(cityVariantNorms).some((v) =>
                seenCityNorms.has(v),
            );
            if (alreadySeen) {
                continue;
            }
            for (const v of cityVariantNorms) {
                seenCityNorms.add(v);
            }
            uniqueCities.push(trimmed);
        }

        const targets: AutoSeedLocationTarget[] = [];

        if (uniqueCities.length > 0) {
            for (const city of uniqueCities.slice(0, AUTO_SEED_MAX_TARGETS)) {
                const resolvedCountry = this.resolveCountryForAutoSeedCity(
                    city,
                    normalizedCountryCodes,
                );
                const countryName = isEnglish
                    ? resolvedCountry.countryNameEn ||
                      resolvedCountry.countryNameTr
                    : resolvedCountry.countryNameTr ||
                      resolvedCountry.countryNameEn;
                const countryCode = resolvedCountry.countryCode;
                const queryPrefix = countryName
                    ? `${city}, ${countryName}`
                    : city;
                const regionCode =
                    countryCode && /^[A-Z]{2}$/.test(countryCode)
                        ? countryCode.toLowerCase()
                        : undefined;
                const key = `city:${(countryCode ?? 'any').toLowerCase()}:${this.candidatePolicy.normalizePlaceText(city)}`;

                targets.push({
                    key,
                    city,
                    countryCode,
                    countryName,
                    queryPrefix,
                    regionCode,
                });
            }
            return targets;
        }

        for (const code of normalizedCountryCodes.slice(
            0,
            AUTO_SEED_MAX_TARGETS,
        )) {
            const meta = resolveCountryMetadata(code);
            const countryName = meta
                ? isEnglish
                    ? meta.name_en
                    : meta.name_tr
                : code;
            targets.push({
                key: `country:${code.toLowerCase()}`,
                city: null,
                countryCode: code,
                countryName,
                queryPrefix: countryName,
                regionCode: code.toLowerCase(),
            });
        }

        return targets;
    }

    private resolveCanonicalCityAndDistrict(
        addressMeta: { city: string | null; district: string | null },
        targetCity: string | null,
    ): { city: string | null; district: string | null } {
        if (!targetCity) {
            return {
                city: addressMeta.city,
                district: addressMeta.district,
            };
        }

        const targetCityNorms = new Set(
            expandCityFilterVariants(targetCity).map((v) =>
                this.candidatePolicy.normalizePlaceText(v),
            ),
        );
        const targetNorm = this.candidatePolicy.normalizePlaceText(targetCity);
        if (targetNorm) {
            targetCityNorms.add(targetNorm);
        }

        const rawDistrict = addressMeta.district?.trim() || null;
        const rawCity = addressMeta.city?.trim() || null;

        let resolvedDistrict: string | null = null;
        if (
            rawDistrict &&
            !targetCityNorms.has(
                this.candidatePolicy.normalizePlaceText(rawDistrict),
            )
        ) {
            resolvedDistrict = rawDistrict;
        } else if (
            rawDistrict &&
            rawCity &&
            !targetCityNorms.has(
                this.candidatePolicy.normalizePlaceText(rawCity),
            )
        ) {
            // Google locality'de ilçe/semt (örn. Belém), admin1'de hedef şehri döndürdüyse ilçe bilgisini koru
            resolvedDistrict = rawCity;
        }

        return {
            city: targetCity,
            district: resolvedDistrict,
        };
    }

    private evaluateAutoSeedCandidate(
        raw: GooglePlaceApiPayload,
        target: AutoSeedLocationTarget,
        minRating: number,
    ): CollectedAutoSeedCandidate | null {
        const placeId = raw?.id?.trim();
        const name = raw?.displayName?.text?.trim();
        if (!placeId || !name) {
            return null;
        }

        if (
            typeof raw.rating !== 'number' ||
            !Number.isFinite(raw.rating) ||
            raw.rating < minRating
        ) {
            return null;
        }

        if (raw.businessStatus === 'CLOSED_PERMANENTLY') {
            return null;
        }

        const hasValidPhoto =
            Array.isArray(raw.photos) &&
            raw.photos.some(
                (photo) =>
                    typeof photo?.name === 'string' &&
                    photo.name.trim().length > 0,
            );
        if (!hasValidPhoto) {
            return null;
        }

        const lat = raw.location?.latitude;
        const lng = raw.location?.longitude;
        if (
            typeof lat !== 'number' ||
            !Number.isFinite(lat) ||
            typeof lng !== 'number' ||
            !Number.isFinite(lng)
        ) {
            return null;
        }

        if (this.candidatePolicy.isAccommodationGooglePlace(raw)) {
            return null;
        }

        if (!this.candidatePolicy.isVenuePlaceCandidate(raw)) {
            return null;
        }

        const hasExplicitCountryComponent =
            Array.isArray(raw.addressComponents) &&
            raw.addressComponents.some(
                (comp) =>
                    Array.isArray(comp?.types) &&
                    comp.types.includes('country') &&
                    Boolean(comp.shortText?.trim()),
            );
        const addressMeta = this.enrichmentMapper.extractAddressMetadata(
            raw.addressComponents,
        );

        if (
            target.countryCode &&
            hasExplicitCountryComponent &&
            addressMeta.country_code !== target.countryCode
        ) {
            return null;
        }

        const resolvedCountryCode = target.countryCode
            ? target.countryCode
            : addressMeta.country_code;
        const resolvedCountryName = target.countryCode
            ? addressMeta.country_name || target.countryName
            : addressMeta.country_name;

        const { city, district } = this.resolveCanonicalCityAndDistrict(
            addressMeta,
            target.city,
        );

        return {
            raw,
            name,
            lat,
            lng,
            countryCode: resolvedCountryCode,
            countryName: resolvedCountryName,
            city,
            district,
        };
    }

    private async executeAutoSeedForTargets(params: {
        apiKey: string;
        targets: AutoSeedLocationTarget[];
        lang: string;
        targetCount: number;
        minRating: number;
        apiMinRating: number;
        maxPhotosPerPlace: number;
    }): Promise<SeedTopRatedPlacesResult> {
        const {
            apiKey,
            targets,
            lang,
            targetCount,
            minRating,
            apiMinRating,
            maxPhotosPerPlace,
        } = params;

        const isEnglish = lang.startsWith('en');
        const collectedByPlaceId = new Map<
            string,
            CollectedAutoSeedCandidate
        >();
        let haltedByFatalHttpStatus = false;

        for (let targetIdx = 0; targetIdx < targets.length; targetIdx += 1) {
            const target = targets[targetIdx];
            let targetHitFatalStatus = false;

            for (const category of AUTO_SEED_CURATED_CATEGORIES) {
                const querySuffix = isEnglish
                    ? category.querySuffixEn
                    : category.querySuffixTr;
                const requestBody: Record<string, unknown> = {
                    textQuery: `${target.queryPrefix} ${querySuffix}`,
                    languageCode: lang,
                    includedType: category.includedType,
                    strictTypeFiltering: true,
                    minRating: apiMinRating,
                    pageSize: 20,
                };
                if (target.regionCode) {
                    requestBody.regionCode = target.regionCode;
                }

                let response: Response;
                try {
                    response = await fetch(GOOGLE_PLACES_SEARCH_TEXT_URL, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'X-Goog-Api-Key': apiKey,
                            'X-Goog-Maps-Solution-ID': GOOGLE_MAPS_SOLUTION_ID,
                            'X-Goog-FieldMask': GOOGLE_PLACES_SEARCH_FIELD_MASK,
                        },
                        body: JSON.stringify(requestBody),
                    });
                } catch (error) {
                    this.logger.warn(
                        `Auto-seed network error for "${target.queryPrefix}" (${category.includedType}): ${
                            error instanceof Error
                                ? error.message
                                : String(error)
                        }`,
                    );
                    continue;
                }

                if (AUTO_SEED_FATAL_HTTP_STATUSES.has(response.status)) {
                    this.logger.warn(
                        `Auto-seed halted due to HTTP ${response.status} for "${target.queryPrefix}" (${category.includedType}). Applying 10m cooldown without retry.`,
                    );
                    targetHitFatalStatus = true;
                    haltedByFatalHttpStatus = true;
                    const cooldownUntil =
                        Date.now() + AUTO_SEED_RATE_LIMIT_COOLDOWN_MS;
                    this.recentAutoSeedAttempts.set(target.key, cooldownUntil);
                    for (let j = targetIdx + 1; j < targets.length; j += 1) {
                        this.recentAutoSeedAttempts.set(
                            targets[j].key,
                            cooldownUntil,
                        );
                    }
                    break;
                }

                if (!response.ok) {
                    this.logger.warn(
                        `Auto-seed Google Places API returned HTTP ${response.status} for "${target.queryPrefix}" (${category.includedType}). Skipping category without retry.`,
                    );
                    continue;
                }

                let payload: { places?: GooglePlaceApiPayload[] };
                try {
                    payload = (await response.json()) as {
                        places?: GooglePlaceApiPayload[];
                    };
                } catch (error) {
                    this.logger.warn(
                        `Auto-seed response parse failed for "${target.queryPrefix}" (${category.includedType}): ${
                            error instanceof Error
                                ? error.message
                                : String(error)
                        }`,
                    );
                    continue;
                }

                const rawPlaces = Array.isArray(payload.places)
                    ? payload.places
                    : [];

                for (const raw of rawPlaces) {
                    const candidate = this.evaluateAutoSeedCandidate(
                        raw,
                        target,
                        minRating,
                    );
                    if (!candidate) {
                        continue;
                    }

                    const existing = collectedByPlaceId.get(raw.id);
                    if (!existing) {
                        collectedByPlaceId.set(raw.id, candidate);
                    } else {
                        const mergedTypes = Array.from(
                            new Set([
                                ...(Array.isArray(existing.raw.types)
                                    ? existing.raw.types
                                    : []),
                                ...(Array.isArray(raw.types) ? raw.types : []),
                            ]),
                        );
                        const existingVotes = existing.raw.userRatingCount ?? 0;
                        const nextVotes = raw.userRatingCount ?? 0;
                        const primaryCandidate =
                            nextVotes > existingVotes ? candidate : existing;
                        collectedByPlaceId.set(raw.id, {
                            ...primaryCandidate,
                            raw: {
                                ...primaryCandidate.raw,
                                types: mergedTypes,
                            },
                        });
                    }
                }
            }

            if (targetHitFatalStatus) {
                break;
            }

            this.recentAutoSeedAttempts.set(
                target.key,
                Date.now() + AUTO_SEED_ATTEMPT_COOLDOWN_MS,
            );
        }

        const sortedCandidates = Array.from(collectedByPlaceId.values()).sort(
            (a, b) =>
                (b.raw.userRatingCount ?? 0) - (a.raw.userRatingCount ?? 0) ||
                (b.raw.rating ?? 0) - (a.raw.rating ?? 0),
        );

        const dedupedCandidates: CollectedAutoSeedCandidate[] = [];
        for (const candidate of sortedCandidates) {
            const isNearDuplicate = dedupedCandidates.some((kept) =>
                this.candidatePolicy.arePlacesNearDuplicates(
                    {
                        name: candidate.name,
                        lat: candidate.lat,
                        lng: candidate.lng,
                        city: candidate.city,
                        district: candidate.district,
                    },
                    {
                        name: kept.name,
                        lat: kept.lat,
                        lng: kept.lng,
                        city: kept.city,
                        district: kept.district,
                    },
                ),
            );
            if (!isNearDuplicate) {
                dedupedCandidates.push(candidate);
            }
        }

        const selectedCandidates = dedupedCandidates.slice(0, targetCount);

        const resolvedCandidates: GooglePlaceCandidate[] = [];
        for (
            let i = 0;
            i < selectedCandidates.length;
            i += AUTO_SEED_PHOTO_BATCH_SIZE
        ) {
            const batch = selectedCandidates.slice(
                i,
                i + AUTO_SEED_PHOTO_BATCH_SIZE,
            );
            const batchResults = await Promise.all(
                batch.map(async (item) => {
                    const resolvedPhotos =
                        await this.googleSyncService.resolveGooglePlacePhotos(
                            item.raw.photos,
                            apiKey,
                            maxPhotosPerPlace,
                        );
                    if (resolvedPhotos.photoUrls.length === 0) {
                        return null;
                    }

                    const p = item.raw;
                    const mergedTypes = Array.from(
                        new Set([
                            ...(p.primaryType ? [p.primaryType] : []),
                            ...(Array.isArray(p.types) ? p.types : []),
                        ]),
                    );

                    const candidate: GooglePlaceCandidate = {
                        google_place_id: p.id,
                        name: item.name,
                        lat: item.lat,
                        lng: item.lng,
                        country_code: item.countryCode,
                        country_name: item.countryName,
                        city: item.city,
                        district: item.district,
                        types:
                            mergedTypes.length > 0
                                ? mergedTypes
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
                    };
                    return candidate;
                }),
            );

            let batchResolvedCount = 0;
            for (const candidate of batchResults) {
                if (candidate) {
                    resolvedCandidates.push(candidate);
                    batchResolvedCount += 1;
                }
            }

            if (haltedByFatalHttpStatus && batchResolvedCount === 0) {
                break;
            }
        }

        const savedPlaces: Place[] = [];
        for (const candidate of resolvedCandidates) {
            try {
                const saved =
                    await this.googleSyncService.upsertSingleGoogleCandidate(
                        candidate,
                        lang,
                    );
                if (this.enrichmentMapper.hasPlacePhoto(saved)) {
                    savedPlaces.push(saved);
                }
            } catch (error) {
                this.logger.warn(
                    `Auto-seed failed to upsert place ${candidate.google_place_id}: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
            }
        }

        if (haltedByFatalHttpStatus && savedPlaces.length === 0) {
            return {
                seededCount: 0,
                savedPlaces: [],
                skippedReason: 'RATE_LIMITED',
            };
        }

        return {
            seededCount: savedPlaces.length,
            savedPlaces,
        };
    }
}
