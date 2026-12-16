import { Injectable } from '@nestjs/common';
import {
    resolveCountryMetadata,
    SelectableContinentCode,
} from '../../../common/constants/geography.constants';
import {
    normalizeUiCategory,
    PlaceStatus,
    UiCategory,
} from '../../../common/enums';
import { Place, PlaceMediaGalleryItem } from '../entities/place.entity';
import {
    PlaceDiscoveryEnrichedFields,
    PlaceWarningsInfo,
} from '../types/places.types';

@Injectable()
export class PlaceEnrichmentMapper {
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
        place: Pick<Place, 'category_label' | 'ui_category'>,
    ): string {
        const explicitLabel = place.category_label?.trim();
        if (explicitLabel) {
            return explicitLabel;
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
     * Mekan kategorisine (ui_category) göre tahmini ortalama ziyaret süresini (dakika) belirler.
     * - Geçerli bir açık süre (estimated_duration_minutes) verildiyse doğrudan onu (10–1440 dk aralığında) döndürür.
     * - FOOD -> 60 dk, ACCOMMODATION -> 60 dk, ACTIVITY -> 120 dk, DESTINATION -> 90 dk.
     */
    public resolveEstimatedDurationMinutes(place: {
        estimated_duration_minutes?: number | null;
        ui_category?: string | null;
    }): number {
        const explicit = Number(place.estimated_duration_minutes);
        if (Number.isFinite(explicit) && explicit > 0) {
            return Math.min(1440, Math.max(10, Math.round(explicit)));
        }

        switch (normalizeUiCategory(place.ui_category)) {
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
}
