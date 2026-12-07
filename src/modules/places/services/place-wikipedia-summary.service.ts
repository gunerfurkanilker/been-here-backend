import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Place } from '../entities/place.entity';

export const DEFAULT_WIKIPEDIA_USER_AGENT =
    'BeenHereBackend/1.0 (place overview; set WIKIPEDIA_USER_AGENT with contact info)';

/** Yedek dil: istek dilinin Wikipedia'sında bulunamazsa burada aranır. */
export const WIKIPEDIA_FALLBACK_LANG = 'en';

/** Mekanın koordinatına bu yarıçaptaki Wikipedia maddeleri aday kabul edilir (API üst sınırı 10 km). */
const WIKIPEDIA_GEOSEARCH_RADIUS_METERS = 10_000;
const WIKIPEDIA_GEOSEARCH_LIMIT = 50;
/** Metin aramasıyla bulunan maddenin koordinatı mekandan en fazla bu kadar uzak olabilir. */
const WIKIPEDIA_SEARCH_MAX_DISTANCE_METERS = 25_000;
const WIKIPEDIA_SEARCH_LIMIT = 5;
const WIKIPEDIA_REQUEST_TIMEOUT_MS = 8_000;
const WIKIPEDIA_SUMMARY_MAX_CHARS = 700;
/** Wikimedia önerisi: aynı anda en fazla 3 istek. Biz 2 ile sınırlıyoruz. */
const WIKIPEDIA_MAX_CONCURRENT_REQUESTS = 2;
/** 429/503 yanıtında Retry-After yoksa (veya daha kısaysa) beklenecek minimum süre. */
const WIKIPEDIA_MIN_COOLDOWN_MS = 30_000;
const WIKIPEDIA_MAX_COOLDOWN_MS = 15 * 60_000;

export interface WikipediaPlaceSummary {
    lang: string;
    title: string;
    extract: string;
    url: string;
}

/** Wikipedia 429/503 döndü ya da bekleme süresi (cooldown) içindeyiz. Sonuç "bulunamadı" sayılmamalı. */
export class WikipediaRateLimitedError extends Error {
    constructor(public readonly retryAt: number) {
        super(
            `Wikipedia rate limited; retry after ${new Date(retryAt).toISOString()}`,
        );
        this.name = 'WikipediaRateLimitedError';
    }
}

/** Ağ hatası / beklenmeyen HTTP durumu. Sonuç "bulunamadı" sayılmamalı. */
export class WikipediaRequestError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'WikipediaRequestError';
    }
}

interface WikiPage {
    title?: string;
    missing?: boolean;
    extract?: string;
    pageprops?: Record<string, unknown>;
    coordinates?: { lat?: number; lon?: number }[];
    langlinks?: { lang?: string; title?: string }[];
}

interface WikiQueryResponse {
    query?: {
        pages?: WikiPage[];
        geosearch?: { title?: string; dist?: number }[];
    };
}

/**
 * Wikipedia (MediaWiki Action API) üzerinden mekan özeti bulur. Ücretsizdir, API key veya kota gerektirmez.
 *
 * Akış (dil parametriktir, istekte gelen `lang` kullanılır):
 *   1. `{lang}.wikipedia.org`: koordinat çevresindeki (geosearch) maddelerden adı eşleşen en yakını,
 *      yoksa isim + şehir metin araması (madde koordinatı mekana yakın olmalı).
 *   2. Bulunamazsa `en.wikipedia.org`'da aynı arama (fallback). Maddenin `{lang}` karşılığı varsa o dildeki
 *      özet, yoksa İngilizce özet döner.
 *
 * Wikimedia kurallarına uyum: tanımlayıcı User-Agent, en fazla 2 eşzamanlı istek, 429/503'te Retry-After
 * kadar (en az 30 sn) tüm isteklerin durdurulması.
 */
@Injectable()
export class PlaceWikipediaSummaryService {
    private readonly logger = new Logger(PlaceWikipediaSummaryService.name);

    // Limiter durumu süreç genelinde (tüm servis örnekleri için) ortaktır.
    private static activeRequests = 0;
    private static readonly waitQueue: (() => void)[] = [];
    private static cooldownUntil = 0;
    private static userAgentWarningLogged = false;

    constructor(private readonly configService?: ConfigService) {}

    /** Testler için limiter durumunu sıfırlar. */
    public static resetRateLimiterForTests(): void {
        PlaceWikipediaSummaryService.activeRequests = 0;
        PlaceWikipediaSummaryService.waitQueue.length = 0;
        PlaceWikipediaSummaryService.cooldownUntil = 0;
    }

    /**
     * @throws WikipediaRateLimitedError | WikipediaRequestError: bu durumlarda sonuç "bulunamadı" olarak önbelleğe yazılmamalı.
     * @returns null yalnızca Wikipedia'ya sorulup gerçekten eşleşen madde bulunamadığında.
     */
    public async findPlaceSummary(
        place: Place,
        rawLang: string,
    ): Promise<WikipediaPlaceSummary | null> {
        const lang = this.normalizeWikiLang(rawLang);
        const coords = this.extractCoordinates(place);

        const localNames = this.collectCandidateNames(place, lang);
        if (localNames.length === 0) {
            return null;
        }

        const localPage = await this.findMatchingPage(
            lang,
            localNames,
            place.city,
            coords,
        );
        if (localPage) {
            return this.toSummary(lang, localPage);
        }

        if (lang === WIKIPEDIA_FALLBACK_LANG) {
            return null;
        }

        const fallbackPage = await this.findMatchingPage(
            WIKIPEDIA_FALLBACK_LANG,
            this.collectCandidateNames(place, WIKIPEDIA_FALLBACK_LANG),
            // Şehir adı istek dilinde kaydedildiği için (örn. "Viyana") yedek dildeki aramaya eklenmez.
            null,
            coords,
            lang,
        );
        if (!fallbackPage) {
            return null;
        }

        const translatedTitle = fallbackPage.langlinks?.find(
            (l) => l.lang === lang,
        )?.title;
        if (translatedTitle) {
            const translatedPage = await this.fetchPageDetails(
                lang,
                translatedTitle,
            );
            const translated = translatedPage
                ? this.toSummary(lang, translatedPage)
                : null;
            if (translated) return translated;
        }
        return this.toSummary(WIKIPEDIA_FALLBACK_LANG, fallbackPage);
    }

    /**
     * Ağ çağrısı; unit testlerde mock edilebilmesi için protected tutulur.
     * 404'te null döner; 429/503'te WikipediaRateLimitedError, diğer hatalarda WikipediaRequestError fırlatır.
     */
    protected async fetchJson(url: string): Promise<unknown> {
        await this.acquireSlot();
        try {
            this.assertNotCoolingDown();
            let response: Response;
            try {
                response = await fetch(url, {
                    headers: {
                        'User-Agent': this.resolveUserAgent(),
                        Accept: 'application/json',
                    },
                    signal: AbortSignal.timeout(WIKIPEDIA_REQUEST_TIMEOUT_MS),
                });
            } catch (error) {
                throw new WikipediaRequestError(
                    `Wikipedia request error: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
            }

            if (response.status === 429 || response.status === 503) {
                const retryAt = this.startCooldown(
                    response.headers.get('retry-after'),
                );
                this.logger.warn(
                    `Wikipedia returned HTTP ${response.status}; pausing Wikipedia requests until ${new Date(
                        retryAt,
                    ).toISOString()}. If this repeats, set WIKIPEDIA_USER_AGENT to "AppName/1.0 (contact email or URL)".`,
                );
                throw new WikipediaRateLimitedError(retryAt);
            }
            if (response.status === 404) {
                return null;
            }
            if (!response.ok) {
                throw new WikipediaRequestError(
                    `Wikipedia request failed with HTTP ${response.status}`,
                );
            }
            return (await response.json()) as unknown;
        } finally {
            this.releaseSlot();
        }
    }

    private resolveUserAgent(): string {
        const configured = this.configService
            ?.get<string>('placeOverview.wikipediaUserAgent')
            ?.trim();
        if (configured) {
            return configured;
        }
        if (!PlaceWikipediaSummaryService.userAgentWarningLogged) {
            PlaceWikipediaSummaryService.userAgentWarningLogged = true;
            this.logger.warn(
                'WIKIPEDIA_USER_AGENT is not set. Wikimedia throttles clients without contact info; set it to e.g. "BeenHere/1.0 (you@example.com)".',
            );
        }
        return DEFAULT_WIKIPEDIA_USER_AGENT;
    }

    private assertNotCoolingDown(): void {
        const until = PlaceWikipediaSummaryService.cooldownUntil;
        if (until > Date.now()) {
            throw new WikipediaRateLimitedError(until);
        }
    }

    private startCooldown(retryAfterHeader: string | null): number {
        let waitMs = WIKIPEDIA_MIN_COOLDOWN_MS;
        if (retryAfterHeader) {
            const seconds = Number(retryAfterHeader);
            if (Number.isFinite(seconds)) {
                waitMs = Math.max(waitMs, seconds * 1000);
            } else {
                const date = Date.parse(retryAfterHeader);
                if (Number.isFinite(date)) {
                    waitMs = Math.max(waitMs, date - Date.now());
                }
            }
        }
        waitMs = Math.min(waitMs, WIKIPEDIA_MAX_COOLDOWN_MS);
        PlaceWikipediaSummaryService.cooldownUntil = Math.max(
            PlaceWikipediaSummaryService.cooldownUntil,
            Date.now() + waitMs,
        );
        return PlaceWikipediaSummaryService.cooldownUntil;
    }

    private async acquireSlot(): Promise<void> {
        if (
            PlaceWikipediaSummaryService.activeRequests <
            WIKIPEDIA_MAX_CONCURRENT_REQUESTS
        ) {
            PlaceWikipediaSummaryService.activeRequests += 1;
            return;
        }
        await new Promise<void>((resolve) =>
            PlaceWikipediaSummaryService.waitQueue.push(resolve),
        );
    }

    private releaseSlot(): void {
        const next = PlaceWikipediaSummaryService.waitQueue.shift();
        if (next) {
            // Slot doğrudan sıradaki isteğe devredilir (activeRequests değişmez).
            next();
            return;
        }
        PlaceWikipediaSummaryService.activeRequests = Math.max(
            0,
            PlaceWikipediaSummaryService.activeRequests - 1,
        );
    }

    private normalizeWikiLang(rawLang: string): string {
        const base = (rawLang || 'tr').trim().toLowerCase().split(/[-_]/)[0];
        return /^[a-z]{2,3}$/.test(base) ? base : 'tr';
    }

    private collectCandidateNames(place: Place, lang: string): string[] {
        const names = [place.name_translations?.[lang], place.default_name]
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
            action: 'query',
            format: 'json',
            formatversion: '2',
            ...params,
        });
        return `https://${lang}.wikipedia.org/w/api.php?${query.toString()}`;
    }

    /** Tek istekte giriş paragrafı, anlam ayrımı bayrağı, koordinat ve (istenirse) dil karşılığı. */
    private detailParams(langlinkTarget?: string): Record<string, string> {
        return {
            prop: langlinkTarget
                ? 'extracts|pageprops|coordinates|langlinks'
                : 'extracts|pageprops|coordinates',
            exintro: '1',
            explaintext: '1',
            ppprop: 'disambiguation',
            redirects: '1',
            ...(langlinkTarget ? { lllang: langlinkTarget } : {}),
        };
    }

    private async fetchPageDetails(
        lang: string,
        title: string,
        langlinkTarget?: string,
    ): Promise<WikiPage | null> {
        const data = (await this.fetchJson(
            this.apiUrl(lang, {
                titles: title,
                ...this.detailParams(langlinkTarget),
            }),
        )) as WikiQueryResponse | null;
        const page = data?.query?.pages?.[0];
        if (!page || page.missing || this.isDisambiguation(page)) {
            return null;
        }
        return page;
    }

    private async findMatchingPage(
        lang: string,
        names: string[],
        city: string | null,
        coords: { lat: number; lon: number } | null,
        langlinkTarget?: string,
    ): Promise<WikiPage | null> {
        if (names.length === 0) return null;

        if (coords) {
            const geoData = (await this.fetchJson(
                this.apiUrl(lang, {
                    list: 'geosearch',
                    gscoord: `${coords.lat}|${coords.lon}`,
                    gsradius: String(WIKIPEDIA_GEOSEARCH_RADIUS_METERS),
                    gslimit: String(WIKIPEDIA_GEOSEARCH_LIMIT),
                }),
            )) as WikiQueryResponse | null;
            const nearbyMatch = (geoData?.query?.geosearch ?? [])
                .filter(
                    (r): r is { title: string; dist?: number } =>
                        typeof r?.title === 'string',
                )
                .sort((a, b) => (a.dist ?? 0) - (b.dist ?? 0))
                .find((r) => names.some((n) => this.namesMatch(n, r.title)));
            if (nearbyMatch) {
                const page = await this.fetchPageDetails(
                    lang,
                    nearbyMatch.title,
                    langlinkTarget,
                );
                if (page) return page;
            }
        }

        const searchTerm = [names[0], city?.trim()].filter(Boolean).join(' ');
        const searchData = (await this.fetchJson(
            this.apiUrl(lang, {
                generator: 'search',
                gsrsearch: searchTerm,
                gsrlimit: String(WIKIPEDIA_SEARCH_LIMIT),
                ...this.detailParams(langlinkTarget),
            }),
        )) as WikiQueryResponse | null;
        const candidates = (searchData?.query?.pages ?? []).filter(
            (p): p is WikiPage & { title: string } =>
                typeof p?.title === 'string' &&
                !this.isDisambiguation(p) &&
                names.some((n) => this.namesMatch(n, p.title as string)),
        );

        for (const page of candidates) {
            const lat = page.coordinates?.[0]?.lat;
            const lon = page.coordinates?.[0]?.lon;
            if (coords && typeof lat === 'number' && typeof lon === 'number') {
                if (
                    this.distanceMeters(coords, { lat, lon }) <=
                    WIKIPEDIA_SEARCH_MAX_DISTANCE_METERS
                ) {
                    return page;
                }
                continue;
            }
            // Koordinatsız maddede yalnızca birebir isim eşleşmesi kabul edilir.
            const normalizedTitle = this.normalizeName(
                this.stripQualifier(page.title),
            );
            if (names.some((n) => this.normalizeName(n) === normalizedTitle)) {
                return page;
            }
        }
        return null;
    }

    private isDisambiguation(page: WikiPage): boolean {
        return Boolean(page.pageprops && 'disambiguation' in page.pageprops);
    }

    private toSummary(
        lang: string,
        page: WikiPage,
    ): WikipediaPlaceSummary | null {
        const title = page.title?.trim();
        const extract = this.truncateExtract(page.extract ?? '');
        if (!title || !extract) {
            return null;
        }
        return {
            lang,
            title,
            extract,
            url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(
                title.replace(/ /g, '_'),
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
