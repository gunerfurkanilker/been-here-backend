import { Injectable } from '@nestjs/common';
import {
    ACCOMMODATION_GOOGLE_TYPES,
    ACTIVITY_GOOGLE_TYPES,
    DESTINATION_GOOGLE_TYPES,
    EXCLUDED_NON_CURATED_GOOGLE_TYPES,
    FOOD_GOOGLE_TYPES,
    HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES,
    HIGH_VALUE_LANDMARK_TYPES,
    isApprovedConceptPatternType,
    WORSHIP_PLACE_TYPES,
} from '../../../common/constants/place-types.constants';
import { UiCategory } from '../../../common/enums';
import {
    COMMERCIAL_EXCLUDED_GOOGLE_TYPES,
    CONDITIONAL_LANDMARK_STORE_TYPES,
    NON_VENUE_GOOGLE_TYPES,
    PLACE_NAME_STOPWORDS,
} from '../constants/places.constants';
import { PlaceEnrichmentMapper } from '../mappers/place-enrichment.mapper';

@Injectable()
export class PlaceCandidatePolicy {
    constructor(private readonly enrichmentMapper: PlaceEnrichmentMapper) {}

    private isConceptPatternType(type: string): boolean {
        return isApprovedConceptPatternType(type);
    }

    private isUnconditionalConceptType(type: string): boolean {
        return (
            DESTINATION_GOOGLE_TYPES.has(type) ||
            FOOD_GOOGLE_TYPES.has(type) ||
            ACCOMMODATION_GOOGLE_TYPES.has(type) ||
            ACTIVITY_GOOGLE_TYPES.has(type) ||
            this.isConceptPatternType(type)
        );
    }

    /**
     * Google Places sonucunun Been Here 4 ana konseptine (DESTINATION, FOOD, ACCOMMODATION, ACTIVITY)
     * uygun, kürasyon onaylı ziyaret edilebilir bir mekan (POI / Venue) olup olmadığını doğrular.
     * - "Trevi" (neighborhood/political) veya "Göreme" (locality/political) gibi salt coğrafi bölgeleri eler.
     * - `HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES` içindeki ana türleri (picnic_ground, dog_park, bowling_alley, movie_theater, fast_food_restaurant, tour_agency vb.) ikincil `tourist_attraction` etiketi taşısa bile kesin reddeder.
     * - `EXCLUDED_NON_CURATED_GOOGLE_TYPES` içindeki sıradan ana türleri (park, library, university, city_hall, market, farmers_market, spa, night_club vb.) yüksek değerli tarihi/turistik simge etiketi taşımıyorsa reddeder.
     * - "White House Moda" (clothing_store/wholesaler) gibi ticari mağaza, ofis, tamirhane ve günlük hizmet işletmelerini eler.
     * - Gri alan kurallarını uygular:
     *   1) AVM / Kitabevi / Mağaza (shopping_mall, book_store, gift_shop, store) yalnızca tarihi/turistik simge ise kabul edilir; çarşılar (bazaar, flea_market) doğrudan kabul edilir.
     *   2) İbadethaneler (mosque, church, cathedral vb.) yalnızca tarihi/turistik etiketi varsa veya 50+ yoruma sahipse kabul edilir.
     *   3) Stadyum ve Arenalar (stadium, arena) kabul edilir.
     */
    public isVenuePlaceCandidate(place: {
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
        if (primary && NON_VENUE_GOOGLE_TYPES.has(primary)) {
            return false;
        }

        // 2. Kesin dışlama: primaryType HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES içindeyse ikincil tourist_attraction gelse bile reddet
        if (primary && HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES.has(primary)) {
            return false;
        }

        const hasHighValueLandmark = Array.from(allTypes).some((t) =>
            HIGH_VALUE_LANDMARK_TYPES.has(t),
        );

        // 3. Kürasyon dışı primaryType (sıradan park, library, university, city_hall, market, farmers_market, spa, night_club vb.)
        // yüksek değerli tarihi/turistik simge etiketi taşımıyorsa reddet
        if (
            primary &&
            EXCLUDED_NON_CURATED_GOOGLE_TYPES.has(primary) &&
            !hasHighValueLandmark
        ) {
            return false;
        }

        // 4. Types (veya primaryType) içinde ticari/hizmet/kamu türü varsa ve yüksek değerli tarihi/turistik simge değilse reddet
        // (Örn. "White House Moda" clothing_store elenirken, Beyaz Saray [primaryType: government_office, types: historical_landmark, tourist_attraction] kabul edilir)
        const hasCommercialExcluded = Array.from(allTypes).some((t) =>
            COMMERCIAL_EXCLUDED_GOOGLE_TYPES.has(t),
        );
        if (hasCommercialExcluded && !hasHighValueLandmark) {
            return false;
        }

        // 5. Gri Alan #1: AVM, Kitabevi, Hediyelik ve Mağaza (shopping_mall, department_store, book_store, gift_shop, store)
        // Yalnızca tarihi/turistik simge etiketi (tourist_attraction, historical_landmark vb.) taşıyorsa kabul edilir
        if (
            primary &&
            CONDITIONAL_LANDMARK_STORE_TYPES.has(primary) &&
            !hasHighValueLandmark
        ) {
            return false;
        }

        // 6. Gri Alan #2: İbadethaneler (mosque, church, cathedral, synagogue, temple, shrine, place_of_worship)
        // Sıradan mahalle mescitlerini elemek için; tarihi/turistik etiket VEYA en az 50 yorum şartı aranır
        const hasWorshipType = Array.from(allTypes).some((t) =>
            WORSHIP_PLACE_TYPES.has(t),
        );
        if (hasWorshipType) {
            const hasEnoughReviews =
                typeof place.userRatingCount === 'number' &&
                place.userRatingCount >= 50;
            return hasHighValueLandmark || hasEnoughReviews;
        }

        // 7. En az bir kürasyon onaylı pozitif konsept türü (DESTINATION, FOOD, ACCOMMODATION, ACTIVITY) bulunmalıdır
        return Array.from(allTypes).some((t) =>
            this.isUnconditionalConceptType(t),
        );
    }

    public normalizePlaceText(value?: string | null): string {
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

    public extractCanonicalPlaceTokens(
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

        const filtered = baseTokens.filter((t) => !PLACE_NAME_STOPWORDS.has(t));

        return filtered.length > 0 ? filtered : baseTokens;
    }

    public arePlacesNearDuplicates(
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

    public isAccommodationGooglePlace(place: {
        types?: string[] | null;
        primaryType?: string | null;
    }): boolean {
        const normalizedTypes = [
            ...(place.primaryType ? [place.primaryType] : []),
            ...(Array.isArray(place.types) ? place.types : []),
        ]
            .filter((t): t is string => typeof t === 'string')
            .map((t) => t.trim().toLowerCase())
            .filter(Boolean);

        if (normalizedTypes.length === 0) {
            return false;
        }

        if (
            normalizedTypes.some(
                (t) =>
                    ACCOMMODATION_GOOGLE_TYPES.has(t) ||
                    (isApprovedConceptPatternType(t) && t.endsWith('_hotel')),
            )
        ) {
            return true;
        }

        return (
            this.enrichmentMapper.mapGoogleTypesToUiCategory(
                normalizedTypes,
            ) === UiCategory.ACCOMMODATION
        );
    }
}
