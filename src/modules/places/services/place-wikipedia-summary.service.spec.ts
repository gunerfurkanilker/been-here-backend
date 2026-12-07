import { ConfigService } from '@nestjs/config';
import { Place } from '../entities/place.entity';
import { PlaceEnrichmentMapper } from '../mappers/place-enrichment.mapper';
import { PlaceAiOverviewService } from './place-ai-overview.service';
import {
    PlaceWikipediaSummaryService,
    WikipediaRateLimitedError,
} from './place-wikipedia-summary.service';

type Responder = (url: URL) => unknown;

class FakeWikipediaService extends PlaceWikipediaSummaryService {
    public readonly requestedUrls: string[] = [];

    constructor(private readonly responder: Responder) {
        super(new ConfigService({}));
    }

    protected override fetchJson(url: string): Promise<unknown> {
        this.requestedUrls.push(url);
        return Promise.resolve(this.responder(new URL(url)) ?? null);
    }
}

const makePlace = (overrides: Partial<Place> = {}): Place =>
    ({
        id: 'place-1',
        default_name: 'Saat Kulesi',
        name_translations: { tr: 'Saat Kulesi', en: 'Izmir Clock Tower' },
        city: 'İzmir',
        country_code: 'TR',
        location: { type: 'Point', coordinates: [27.1287, 38.4189] },
        google_types: ['tourist_attraction'],
        ai_overview_translations: {},
        ...overrides,
    }) as unknown as Place;

const page = (
    title: string,
    extract: string,
    extra: Record<string, unknown> = {},
) => ({
    title,
    extract,
    coordinates: [{ lat: 38.4189, lon: 27.1287 }],
    ...extra,
});

const pagesResponse = (...pages: unknown[]) => ({ query: { pages } });

describe('PlaceWikipediaSummaryService', () => {
    beforeEach(() => PlaceWikipediaSummaryService.resetRateLimiterForTests());

    it('matches names across Turkish characters, qualifiers and containment', () => {
        const service = new PlaceWikipediaSummaryService();
        expect(service.namesMatch('Saat Kulesi', 'İzmir Saat Kulesi')).toBe(
            true,
        );
        expect(service.namesMatch('Kızkalesi', 'Kızkalesi (Mersin)')).toBe(
            true,
        );
        expect(service.namesMatch('Ayasofya', 'AYASOFYA')).toBe(true);
        expect(service.namesMatch('Saat Kulesi', 'Konak Meydanı')).toBe(false);
        expect(service.namesMatch('Park', 'Kültürpark')).toBe(false);
    });

    it('uses the requested language wiki first and stops there when it finds a match (2 requests)', async () => {
        const service = new FakeWikipediaService((url) => {
            expect(url.hostname).toBe('tr.wikipedia.org');
            if (url.searchParams.get('list') === 'geosearch') {
                return {
                    query: {
                        geosearch: [
                            { title: 'Konak Meydanı', dist: 20 },
                            { title: 'İzmir Saat Kulesi', dist: 35 },
                        ],
                    },
                };
            }
            if (url.searchParams.get('titles') === 'İzmir Saat Kulesi') {
                return pagesResponse(
                    page(
                        'İzmir Saat Kulesi',
                        'İzmir Saat Kulesi, Konak Meydanı’nda bulunan tarihi bir saat kulesidir.',
                    ),
                );
            }
            return null;
        });

        const result = await service.findPlaceSummary(makePlace(), 'tr');

        expect(result).toEqual({
            lang: 'tr',
            title: 'İzmir Saat Kulesi',
            extract:
                'İzmir Saat Kulesi, Konak Meydanı’nda bulunan tarihi bir saat kulesidir.',
            url: 'https://tr.wikipedia.org/wiki/%C4%B0zmir_Saat_Kulesi',
        });
        expect(service.requestedUrls).toHaveLength(2);
    });

    it('is language-parametric: lang=de queries de.wikipedia.org first', async () => {
        const service = new FakeWikipediaService((url) => {
            if (url.searchParams.get('list') === 'geosearch') {
                return {
                    query: { geosearch: [{ title: 'Uhrturm', dist: 5 }] },
                };
            }
            return pagesResponse(page('Uhrturm', 'Ein Uhrturm in Izmir.'));
        });

        const result = await service.findPlaceSummary(
            makePlace({
                name_translations: { de: 'Uhrturm' },
            }),
            'de-AT',
        );

        expect(result?.lang).toBe('de');
        expect(new URL(service.requestedUrls[0]).hostname).toBe(
            'de.wikipedia.org',
        );
    });

    it('falls back to en.wikipedia and returns the requested-language article via langlink when it exists', async () => {
        const service = new FakeWikipediaService((url) => {
            const isEn = url.hostname === 'en.wikipedia.org';
            if (url.searchParams.get('list') === 'geosearch') {
                return {
                    query: {
                        geosearch: isEn
                            ? [{ title: 'Izmir Clock Tower', dist: 10 }]
                            : [],
                    },
                };
            }
            if (url.searchParams.get('generator') === 'search') {
                // Yedek dildeki aramada istek dilindeki şehir adı ("İzmir") kullanılmaz
                if (isEn) {
                    expect(url.searchParams.get('gsrsearch')).not.toContain(
                        'İzmir',
                    );
                }
                return pagesResponse();
            }
            if (
                isEn &&
                url.searchParams.get('titles') === 'Izmir Clock Tower'
            ) {
                expect(url.searchParams.get('lllang')).toBe('tr');
                return pagesResponse(
                    page('Izmir Clock Tower', 'A clock tower in Izmir.', {
                        langlinks: [
                            { lang: 'tr', title: 'Saat Kulesi (İzmir)' },
                        ],
                    }),
                );
            }
            if (
                !isEn &&
                url.searchParams.get('titles') === 'Saat Kulesi (İzmir)'
            ) {
                return pagesResponse(
                    page('Saat Kulesi (İzmir)', 'Tarihi saat kulesi.'),
                );
            }
            return null;
        });

        const result = await service.findPlaceSummary(
            makePlace({
                name_translations: {
                    tr: 'Saat Kulesi',
                    en: 'Izmir Clock Tower',
                },
            }),
            'tr',
        );

        expect(result).toMatchObject({
            lang: 'tr',
            title: 'Saat Kulesi (İzmir)',
            extract: 'Tarihi saat kulesi.',
        });
    });

    it('returns the English summary when en.wikipedia has the place but no requested-language article', async () => {
        const service = new FakeWikipediaService((url) => {
            const isEn = url.hostname === 'en.wikipedia.org';
            if (url.searchParams.get('list') === 'geosearch') {
                return {
                    query: {
                        geosearch: isEn
                            ? [{ title: 'Puerstner', dist: 10 }]
                            : [],
                    },
                };
            }
            if (url.searchParams.get('generator') === 'search') {
                return pagesResponse();
            }
            if (isEn) {
                return pagesResponse(
                    page('Puerstner', 'Puerstner is a restaurant in Vienna.'),
                );
            }
            return null;
        });

        const result = await service.findPlaceSummary(
            makePlace({
                default_name: 'Puerstner',
                name_translations: { tr: 'Puerstner' },
                city: 'Viyana',
            }),
            'tr',
        );

        expect(result).toMatchObject({
            lang: 'en',
            title: 'Puerstner',
            url: 'https://en.wikipedia.org/wiki/Puerstner',
        });
    });

    it('rejects text-search hits that are far from the place and disambiguation pages', async () => {
        const service = new FakeWikipediaService((url) => {
            if (url.searchParams.get('list') === 'geosearch') {
                return { query: { geosearch: [] } };
            }
            if (url.searchParams.get('generator') === 'search') {
                return pagesResponse(
                    page('Saat Kulesi', 'Anlam ayrımı', {
                        pageprops: { disambiguation: '' },
                    }),
                    page('Saat Kulesi (Ankara)', 'Ankara’da.', {
                        coordinates: [{ lat: 39.93, lon: 32.85 }],
                    }),
                );
            }
            return null;
        });

        const result = await service.findPlaceSummary(makePlace(), 'tr');

        expect(result).toBeNull();
    });

    it('trims long extracts at a sentence boundary', async () => {
        const longExtract = 'Bu çok uzun bir cümledir. '.repeat(60);
        const service = new FakeWikipediaService((url) => {
            if (url.searchParams.get('list') === 'geosearch') {
                return {
                    query: { geosearch: [{ title: 'Saat Kulesi', dist: 1 }] },
                };
            }
            return pagesResponse(page('Saat Kulesi', longExtract));
        });

        const result = await service.findPlaceSummary(makePlace(), 'tr');

        expect(result?.extract.length).toBeLessThanOrEqual(700);
        expect(result?.extract.endsWith('.')).toBe(true);
    });

    it('on HTTP 429 pauses all Wikipedia requests (Retry-After) and throws instead of reporting "not found"', async () => {
        const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(
            new Response('', {
                status: 429,
                headers: { 'retry-after': '120' },
            }),
        );
        try {
            const service = new PlaceWikipediaSummaryService(
                new ConfigService({
                    placeOverview: { wikipediaUserAgent: 'Test/1.0 (t@e.st)' },
                }),
            );

            await expect(
                service.findPlaceSummary(makePlace(), 'tr'),
            ).rejects.toBeInstanceOf(WikipediaRateLimitedError);
            expect(fetchMock).toHaveBeenCalledTimes(1);
            const headers = fetchMock.mock.calls[0][1]?.headers as Record<
                string,
                string
            >;
            expect(headers['User-Agent']).toBe('Test/1.0 (t@e.st)');

            // Bekleme süresinde yeni istek atılmaz
            const rejection = await service
                .findPlaceSummary(makePlace(), 'tr')
                .catch((e: unknown) => e);
            expect(rejection).toBeInstanceOf(WikipediaRateLimitedError);
            expect(
                (rejection as WikipediaRateLimitedError).retryAt - Date.now(),
            ).toBeGreaterThan(100_000);
            expect(fetchMock).toHaveBeenCalledTimes(1);
        } finally {
            fetchMock.mockRestore();
        }
    });

    it('never runs more than 2 Wikipedia requests at the same time', async () => {
        let active = 0;
        let maxActive = 0;
        const fetchMock = jest
            .spyOn(global, 'fetch')
            .mockImplementation(async () => {
                active += 1;
                maxActive = Math.max(maxActive, active);
                await new Promise((r) => setTimeout(r, 5));
                active -= 1;
                return new Response(
                    JSON.stringify({ query: { geosearch: [] } }),
                    {
                        status: 200,
                    },
                );
            });
        try {
            const service = new PlaceWikipediaSummaryService();
            await Promise.all(
                Array.from({ length: 6 }, (_, i) =>
                    service.findPlaceSummary(makePlace({ id: `p-${i}` }), 'tr'),
                ),
            );
            expect(fetchMock).toHaveBeenCalled();
            expect(maxActive).toBeLessThanOrEqual(2);
        } finally {
            fetchMock.mockRestore();
        }
    });
});

describe('PlaceAiOverviewService with the default Wikipedia provider', () => {
    it('stores the Wikipedia summary in ai_overview_translations[lang] without needing a Gemini key, then serves it from cache', async () => {
        const place = makePlace();
        const placeRepo = {
            findOne: jest.fn().mockResolvedValue(place),
            save: jest
                .fn()
                .mockImplementation((p: Place) => Promise.resolve(p)),
        };
        const wikipedia = new PlaceWikipediaSummaryService();
        const findSpy = jest
            .spyOn(wikipedia, 'findPlaceSummary')
            .mockResolvedValue({
                lang: 'tr',
                title: 'Saat Kulesi (İzmir)',
                extract: 'Tarihi saat kulesi.',
                url: 'https://tr.wikipedia.org/wiki/Saat_Kulesi_(%C4%B0zmir)',
            });

        const service = new PlaceAiOverviewService(
            placeRepo as never,
            new ConfigService({ gemini: { apiKey: '' } }),
            new PlaceEnrichmentMapper(),
            wikipedia,
        );

        const first = await service.getPlaceAiOverview('place-1', 'tr');
        expect(first).toMatchObject({
            available: true,
            cached: false,
            model: 'wikipedia',
            summary: 'Tarihi saat kulesi.',
            section_title: 'Saat Kulesi',
            bullets: [],
            sources: [
                {
                    title: 'Wikipedia: Saat Kulesi (İzmir)',
                    url: 'https://tr.wikipedia.org/wiki/Saat_Kulesi_(%C4%B0zmir)',
                },
            ],
        });
        expect(placeRepo.save).toHaveBeenCalledTimes(1);
        expect(place.ai_overview_translations.tr?.model).toBe('wikipedia');

        const second = await service.getPlaceAiOverview('place-1', 'tr');
        expect(second.cached).toBe(true);
        expect(findSpy).toHaveBeenCalledTimes(1);
    });

    it('returns NOT_FOUND and does not re-query Wikipedia for the same place soon after a miss', async () => {
        const place = makePlace();
        const placeRepo = {
            findOne: jest.fn().mockResolvedValue(place),
            save: jest.fn(),
        };
        const wikipedia = new PlaceWikipediaSummaryService();
        const findSpy = jest
            .spyOn(wikipedia, 'findPlaceSummary')
            .mockResolvedValue(null);

        const service = new PlaceAiOverviewService(
            placeRepo as never,
            new ConfigService({}),
            new PlaceEnrichmentMapper(),
            wikipedia,
        );

        const first = await service.getPlaceAiOverview('place-1', 'tr');
        const second = await service.getPlaceAiOverview('place-1', 'tr');

        expect(first).toMatchObject({ available: false, reason: 'NOT_FOUND' });
        expect(second).toMatchObject({ available: false, reason: 'NOT_FOUND' });
        expect(findSpy).toHaveBeenCalledTimes(1);
        expect(placeRepo.save).not.toHaveBeenCalled();
    });

    it('returns RATE_LIMITED without caching a miss, so the next request tries Wikipedia again', async () => {
        const place = makePlace();
        const placeRepo = {
            findOne: jest.fn().mockResolvedValue(place),
            save: jest.fn(),
        };
        const wikipedia = new PlaceWikipediaSummaryService();
        const findSpy = jest
            .spyOn(wikipedia, 'findPlaceSummary')
            .mockRejectedValue(
                new WikipediaRateLimitedError(Date.now() + 1000),
            );

        const service = new PlaceAiOverviewService(
            placeRepo as never,
            new ConfigService({}),
            new PlaceEnrichmentMapper(),
            wikipedia,
        );

        const first = await service.getPlaceAiOverview('place-1', 'tr');
        await service.getPlaceAiOverview('place-1', 'tr');

        expect(first).toMatchObject({
            available: false,
            reason: 'RATE_LIMITED',
        });
        expect(findSpy).toHaveBeenCalledTimes(2);
        expect(placeRepo.save).not.toHaveBeenCalled();
    });
});
