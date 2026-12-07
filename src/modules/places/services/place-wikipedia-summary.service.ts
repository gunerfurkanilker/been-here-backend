import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Place } from '../entities/place.entity';

export const DEFAULT_WIKIPEDIA_USER_AGENT =
    'BeenHereBackend/1.0 (place overview; server-side summary fetcher)';

/** Mekanın koordinatına bu yarıçaptaki Wikipedia maddeleri aday kabul edilir (API üst sınırı 10 km). */
const WIKIPEDIA_GEOSEARCH_RADIUS_METERS = 10_000;
const WIKIPEDIA_GEOSEARCH_LIMIT = 50;
/** Metin aramasıyla bulunan maddenin koordinatı mekandan en fazla bu kadar uzak olabilir. */
const WIKIPEDIA_SEARCH_MAX_DISTANCE_METERS = 25_000;
const WIKIPEDIA_SEARCH_LIMIT = 5;
const WIKIPEDIA_REQUEST_TIMEOUT_MS = 8_000;
const WIKIPEDIA_SUMMARY_MAX_CHARS = 700;

export interface WikipediaPlaceSummary {
    lang: string;
    title: string;
    description: string | null;
    extract: string;
    url: string;
}

interface WikipediaRestSummary {
    type?: string;
    title?: string;
    description?: string;
    extract?: string;
    coordinates?: { lat?: number; lon?: number };
    content_urls?: { desktop?: { page?: string } };
}

/**
 * Wikipedia (MediaWiki Action API + REST summary) üzerinden mekan özeti bulur.
 * Ücretsizdir, API key veya kota gerektirmez. Eşleşme mantığı:
 *   1. İstenen dilin Wikipedia'sında mekanın koordinatı çevresindeki maddeler (geosearch) içinden adı eşleşen en yakın madde
 *   2. Yoksa isim + şehir ile metin araması; adı eşleşen ve koordinatı mekana yakın madde
 *   3. Yoksa İngilizce Wikipedia'da aynı arama, bulunursa istenen dildeki karşılığına (langlink) geçiş
 * Hiçbiri tutmazsa null döner (yanlış maddeyi göstermektense özet göstermemek tercih edilir).
 */
@Injectable()
export class PlaceWikipediaSummaryService {
    private readonly logger = new Logger(PlaceWikipediaSummaryService.name);

    constructor(private readonly configService?: ConfigService) {}

    public async findPlaceSummary(
        place: Place,
        rawLang: string,
    ): Promise<WikipediaPlaceSummary | null> {
        const lang = this.normalizeWikiLang(rawLang);
        const coords = this.extractCoordinates(place);
        const localName =
            place.name_translations?.[lang]?.trim() ||
            place.default_name?.trim() ||
            '';
        if (!localName) {
            return null;
        }

        const localTitle = await this.findMatchingTitle(
            lang,
            this.collectCandidateNames(place, lang),
            place.city,
            coords,
        );
        if (localTitle) {
            const summary = await this.fetchSummary(lang, localTitle);
            if (summary) return summary;
        }

        if (lang === 'en') {
            return null;
        }

        const englishTitle = await this.findMatchingTitle(
            'en',
            this.collectCandidateNames(place, 'en'),
            place.city,
            coords,
        );
        if (!englishTitle) {
            return null;
        }
        const translatedTitle = await this.fetchLangLinkTitle(
            englishTitle,
            lang,
        );
        if (!translatedTitle) {
            return null;
        }
        return this.fetchSummary(lang, translatedTitle);
    }

    /**
     * Ağ çağrısı; unit testlerde spy/mock edilebilmesi için protected tutulur.
     * Hata ya da 2xx dışı yanıtta null döner.
     */
    protected async fetchJson(url: string): Promise<unknown> {
        try {
            const response = await fetch(url, {
                headers: {
                    'User-Agent':
                        this.configService
                            ?.get<string>('placeOverview.wikipediaUserAgent')
                            ?.trim() || DEFAULT_WIKIPEDIA_USER_AGENT,
                    Accept: 'application/json',
                },
                signal: AbortSignal.timeout(WIKIPEDIA_REQUEST_TIMEOUT_MS),
            });
            if (!response.ok) {
                if (response.status !== 404) {
                    this.logger.warn(
                        `Wikipedia request failed with HTTP ${response.status}: ${url}`,
                    );
                }
                return null;
            }
            return (await response.json()) as unknown;
        } catch (error) {
            this.logger.warn(
                `Wikipedia request error for ${url}: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
            return null;
        }
    }

    private normalizeWikiLang(rawLang: string): string {
        const base = (rawLang || 'tr').trim().toLowerCase().split(/[-_]/)[0];
        return /^[a-z]{2,3}$/.test(base) ? base : 'tr';
    }

    private collectCandidateNames(place: Place, lang: string): string[] {
        const names = [
            place.name_translations?.[lang],
            place.default_name,
            ...(lang === 'en' ? [] : [place.name_translations?.en]),
        ]
            .filter((n): n is string => typeof n === 'string')
            .map((n) => n.trim())
            .filter((n) => n.length > 0);
        return Array.from(new Set(names));
    }

    private extractCoordinates(
        place: Place,
    ): { lat: number; lon: number } | null {
        const coordinates = (
            place.location as { coordinates?: unknown } | null | undefined
        )?.coordinates;
        if (!Array.isArray(coordinates) || coordinates.length < 2) {
            return null;
        }
        const lon = Number(coordinates[0]);
        const lat = Number(coordinates[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
            return null;
        }
        if (lat === 0 && lon === 0) {
            return null;
        }
        return { lat, lon };
    }

    private apiUrl(lang: string, params: Record<string, string>): string {
        const query = new URLSearchParams({
            format: 'json',
            formatversion: '2',
            ...params,
        });
        return `https://${lang}.wikipedia.org/w/api.php?${query.toString()}`;
    }

    private async findMatchingTitle(
        lang: string,
        names: string[],
        city: string | null,
        coords: { lat: number; lon: number } | null,
    ): Promise<string | null> {
        if (names.length === 0) return null;

        if (coords) {
            const geoData = (await this.fetchJson(
                this.apiUrl(lang, {
                    action: 'query',
                    list: 'geosearch',
                    gscoord: `${coords.lat}|${coords.lon}`,
                    gsradius: String(WIKIPEDIA_GEOSEARCH_RADIUS_METERS),
                    gslimit: String(WIKIPEDIA_GEOSEARCH_LIMIT),
                }),
            )) as {
                query?: { geosearch?: { title?: string; dist?: number }[] };
            } | null;
            const nearby = (geoData?.query?.geosearch ?? [])
                .filter(
                    (r): r is { title: string; dist?: number } =>
                        typeof r?.title === 'string',
                )
                .sort((a, b) => (a.dist ?? 0) - (b.dist ?? 0));
            const nearbyMatch = nearby.find((r) =>
                names.some((n) => this.namesMatch(n, r.title)),
            );
            if (nearbyMatch) {
                return nearbyMatch.title;
            }
        }

        const searchTerm = [names[0], city?.trim()].filter(Boolean).join(' ');
        const searchData = (await this.fetchJson(
            this.apiUrl(lang, {
                action: 'query',
                list: 'search',
                srsearch: searchTerm,
                srlimit: String(WIKIPEDIA_SEARCH_LIMIT),
            }),
        )) as { query?: { search?: { title?: string }[] } } | null;
        const searchTitles = (searchData?.query?.search ?? [])
            .map((r) => r?.title)
            .filter((t): t is string => typeof t === 'string')
            .filter((t) => names.some((n) => this.namesMatch(n, t)));

        for (const title of searchTitles) {
            const summary = await this.fetchRestSummary(lang, title);
            if (!summary || summary.type === 'disambiguation') continue;
            const lat = summary.coordinates?.lat;
            const lon = summary.coordinates?.lon;
            if (coords && typeof lat === 'number' && typeof lon === 'number') {
                if (
                    this.distanceMeters(coords, { lat, lon }) <=
                    WIKIPEDIA_SEARCH_MAX_DISTANCE_METERS
                ) {
                    return title;
                }
                continue;
            }
            // Koordinatsız maddede yalnızca birebir isim eşleşmesi kabul edilir.
            if (
                names.some(
                    (n) =>
                        this.normalizeName(n) ===
                        this.normalizeName(this.stripQualifier(title)),
                )
            ) {
                return title;
            }
        }
        return null;
    }

    private async fetchLangLinkTitle(
        englishTitle: string,
        targetLang: string,
    ): Promise<string | null> {
        const data = (await this.fetchJson(
            this.apiUrl('en', {
                action: 'query',
                prop: 'langlinks',
                titles: englishTitle,
                lllang: targetLang,
                redirects: '1',
            }),
        )) as {
            query?: { pages?: { langlinks?: { title?: string }[] }[] };
        } | null;
        const title = data?.query?.pages?.[0]?.langlinks?.[0]?.title;
        return typeof title === 'string' && title.trim() ? title : null;
    }

    private async fetchRestSummary(
        lang: string,
        title: string,
    ): Promise<WikipediaRestSummary | null> {
        const encoded = encodeURIComponent(title.replace(/ /g, '_'));
        const data = await this.fetchJson(
            `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encoded}`,
        );
        return data && typeof data === 'object' ? data : null;
    }

    private async fetchSummary(
        lang: string,
        title: string,
    ): Promise<WikipediaPlaceSummary | null> {
        const summary = await this.fetchRestSummary(lang, title);
        if (!summary || summary.type === 'disambiguation') {
            return null;
        }
        const extract = this.truncateExtract(summary.extract ?? '');
        if (!extract) {
            return null;
        }
        const resolvedTitle = summary.title?.trim() || title;
        return {
            lang,
            title: resolvedTitle,
            description: summary.description?.trim() || null,
            extract,
            url:
                summary.content_urls?.desktop?.page ||
                `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(
                    resolvedTitle.replace(/ /g, '_'),
                )}`,
        };
    }

    private truncateExtract(raw: string): string {
        const text = raw.replace(/\s+/g, ' ').trim();
        if (text.length <= WIKIPEDIA_SUMMARY_MAX_CHARS) {
            return text;
        }
        const slice = text.slice(0, WIKIPEDIA_SUMMARY_MAX_CHARS);
        const lastSentenceEnd = Math.max(
            slice.lastIndexOf('. '),
            slice.lastIndexOf('! '),
            slice.lastIndexOf('? '),
        );
        if (lastSentenceEnd > WIKIPEDIA_SUMMARY_MAX_CHARS / 3) {
            return slice.slice(0, lastSentenceEnd + 1);
        }
        return `${slice.slice(0, slice.lastIndexOf(' ')).trim()}…`;
    }

    /** "Saat Kulesi (İzmir)" -> "Saat Kulesi" */
    public stripQualifier(title: string): string {
        return title.replace(/\s*\([^)]*\)\s*$/, '').trim();
    }

    public normalizeName(value: string): string {
        return value
            .replace(/ı/g, 'i')
            .replace(/İ/g, 'I')
            .normalize('NFD')
            .replace(/[̀-ͯ]/g, '')
            .toLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .trim();
    }

    /**
     * Mekan adı ile madde başlığı aynı yeri mi anlatıyor?
     * Birebir eşitlik, anlamlı içerme ("Saat Kulesi" ⊂ "İzmir Saat Kulesi") ya da
     * kelimelerin büyük çoğunluğunun örtüşmesi aranır.
     */
    public namesMatch(placeName: string, wikiTitle: string): boolean {
        const a = this.normalizeName(placeName);
        const b = this.normalizeName(this.stripQualifier(wikiTitle));
        if (!a || !b) return false;
        if (a === b) return true;

        const shorter = a.length <= b.length ? a : b;
        const longer = a.length <= b.length ? b : a;
        if (shorter.length >= 5 && ` ${longer} `.includes(` ${shorter} `)) {
            return true;
        }

        const tokensA = new Set(a.split(' ').filter((t) => t.length >= 3));
        const tokensB = new Set(b.split(' ').filter((t) => t.length >= 3));
        if (tokensA.size === 0 || tokensB.size === 0) return false;
        let common = 0;
        for (const token of tokensA) {
            if (tokensB.has(token)) common += 1;
        }
        const ratio = common / Math.max(tokensA.size, tokensB.size);
        return common >= 2 && ratio >= 0.6;
    }

    private distanceMeters(
        a: { lat: number; lon: number },
        b: { lat: number; lon: number },
    ): number {
        const toRad = (deg: number) => (deg * Math.PI) / 180;
        const earthRadius = 6_371_000;
        const dLat = toRad(b.lat - a.lat);
        const dLon = toRad(b.lon - a.lon);
        const h =
            Math.sin(dLat / 2) ** 2 +
            Math.cos(toRad(a.lat)) *
                Math.cos(toRad(b.lat)) *
                Math.sin(dLon / 2) ** 2;
        return 2 * earthRadius * Math.asin(Math.sqrt(h));
    }
}
