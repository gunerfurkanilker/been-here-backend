import { Injectable } from '@nestjs/common';
import {
    resolveCountryMetadata,
    SelectableContinentCode,
} from '../../../common/constants/geography.constants';
import {
    ACCOMMODATION_GOOGLE_TYPES,
    ACTIVITY_GOOGLE_TYPES,
    FOOD_GOOGLE_TYPES,
    HIGH_VALUE_LANDMARK_TYPES,
    isApprovedConceptPatternType,
    WORSHIP_PLACE_TYPES,
} from '../../../common/constants/place-types.constants';
import {
    normalizeUiCategory,
    PlaceStatus,
    UiCategory,
} from '../../../common/enums';
import { EXTENDED_DURATION_GOOGLE_TYPES } from '../constants/places.constants';
import {
    Place,
    PlaceMediaGalleryItem,
    PlaceSource,
} from '../entities/place.entity';
import {
    GoogleAddressComponent,
    PlaceDiscoveryEnrichedFields,
    PlaceWarningsInfo,
} from '../types/places.types';

@Injectable()
export class PlaceEnrichmentMapper {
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
     * Google Place types dizisini 4 ana UI kategorisine (FOOD, ACCOMMODATION, ACTIVITY, DESTINATION) eşler.
     */
    public mapGoogleTypesToUiCategory(types: string[]): UiCategory {
        const normalized = (Array.isArray(types) ? types : [])
            .filter((t): t is string => typeof t === 'string')
            .map((t) => t.trim().toLowerCase())
            .filter(Boolean);

        for (const t of normalized) {
            if (
                FOOD_GOOGLE_TYPES.has(t) ||
                (isApprovedConceptPatternType(t) &&
                    (t.endsWith('_restaurant') ||
                        t.endsWith('_cafe') ||
                        t.endsWith('_bar')))
            ) {
                return UiCategory.FOOD;
            }
            if (
                ACCOMMODATION_GOOGLE_TYPES.has(t) ||
                (isApprovedConceptPatternType(t) && t.endsWith('_hotel'))
            ) {
                return UiCategory.ACCOMMODATION;
            }
        }

        const hasDestinationLandmark = normalized.some(
            (t) =>
                HIGH_VALUE_LANDMARK_TYPES.has(t) ||
                WORSHIP_PLACE_TYPES.has(t) ||
                t === 'natural_feature' ||
                t === 'park' ||
                t === 'beach' ||
                t === 'university' ||
                t === 'fountain' ||
                t === 'bridge',
        );

        if (
            !hasDestinationLandmark &&
            normalized.some((t) => ACTIVITY_GOOGLE_TYPES.has(t))
        ) {
            return UiCategory.ACTIVITY;
        }

        return UiCategory.DESTINATION;
    }

    public mapBusinessStatusToPlaceStatus(
        businessStatus?: string,
    ): PlaceStatus {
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
    public parseOpeningHours(weekdayDescriptions?: string[]): {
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
    public buildPlaceWarnings(place: Place): PlaceWarningsInfo {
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
     * Mekan için okunabilir Türkçe kategori etiketi üretir.
     */
    public resolveCategoryLabel(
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

        for (const [
            googleType,
            label,
        ] of PlaceEnrichmentMapper.GOOGLE_TYPE_LABELS_TR) {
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

    /**
     * Mekan kategorisi (ui_category) ve Google types dizisine göre tahmini ortalama ziyaret süresini (dakika) belirler.
     * - Geçerli bir açık süre (estimated_duration_minutes) verildiyse doğrudan onu (10–1440 dk aralığında) döndürür.
     * - FOOD -> 60 dk, ACCOMMODATION -> 60 dk, ACTIVITY -> 120 dk, DESTINATION -> 90 dk.
     * - `museum`, `theme_park`, `amusement_park`, `national_park`, `archaeological_site` vb. geniş keşif noktaları (FOOD/ACCOMMODATION değilse) -> 150 dk.
     */
    public resolveEstimatedDurationMinutes(place: {
        estimated_duration_minutes?: number | null;
        ui_category?: string | null;
        google_types?: string[] | null;
    }): number {
        const explicit = Number(place.estimated_duration_minutes);
        if (Number.isFinite(explicit) && explicit > 0) {
            return Math.min(1440, Math.max(10, Math.round(explicit)));
        }

        const normalizedCategory = normalizeUiCategory(place.ui_category);
        const lowerTypes = (
            Array.isArray(place.google_types) ? place.google_types : []
        )
            .filter((t): t is string => typeof t === 'string')
            .map((t) => t.trim().toLowerCase())
            .filter(Boolean);

        if (
            normalizedCategory !== UiCategory.FOOD &&
            normalizedCategory !== UiCategory.ACCOMMODATION &&
            lowerTypes.some((t) => EXTENDED_DURATION_GOOGLE_TYPES.has(t))
        ) {
            return 150;
        }

        switch (normalizedCategory) {
            case UiCategory.FOOD:
                return 60;
            case UiCategory.ACCOMMODATION:
                return 60;
            case UiCategory.ACTIVITY:
                return 120;
            case UiCategory.DESTINATION:
            default:
                return 90;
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
    public enrichPlaceDiscoveryFields(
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
        const parsedEstimatedDuration = Number(
            place.estimated_duration_minutes,
        );
        const estimatedDurationMinutes =
            Number.isFinite(parsedEstimatedDuration) &&
            parsedEstimatedDuration > 0
                ? Math.round(parsedEstimatedDuration)
                : 90;

        return {
            continent,
            country_name: countryName,
            category_label: this.resolveCategoryLabel(place),
            short_summary: place.short_summary ?? null,
            average_rating: Number.isFinite(parsedRating) ? parsedRating : 0,
            verified_visit_count: Number.isFinite(parsedVisitCount)
                ? parsedVisitCount
                : 0,
            estimated_duration_minutes: estimatedDurationMinutes,
            photo_urls: photoUrls,
            media_gallery: mediaGallery,
            photo_authors: photoAuthors,
            distance_km: opts?.distanceKm ?? null,
            related_route_ids: opts?.relatedRouteIds ?? [],
        };
    }

    public calculateDistanceKm(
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

    /**
     * Mekan listelerde gösterilebilir mi? Eski Google kayıtları fotoğrafsızsa
     * gizlenir; OSM mekanlarının çoğunun fotoğrafı yoktur, mobil "Fotoğraf yok"
     * yazar, bu yüzden OSM kaynaklı mekanlar her zaman listelenir.
     */
    public isListablePlace(place: {
        source?: string | null;
        photo_urls?: unknown;
        media_gallery?: unknown;
    }): boolean {
        return place.source === PlaceSource.OSM || this.hasPlacePhoto(place);
    }

    public hasPlacePhoto(place: {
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

    public extractEditorialSummary(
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

    public extractAddressMetadata(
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
}
