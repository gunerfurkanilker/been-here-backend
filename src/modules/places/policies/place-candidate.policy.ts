import { Injectable } from '@nestjs/common';
import { PLACE_NAME_STOPWORDS } from '../constants/places.constants';

/**
 * Mekan adı normalizasyonu ve yakın-kopya tespiti (aynı yerin farklı
 * kayıtlarını "Yakındaki Benzer Noktalar" listesinden elemek için).
 */
@Injectable()
export class PlaceCandidatePolicy {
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
}
