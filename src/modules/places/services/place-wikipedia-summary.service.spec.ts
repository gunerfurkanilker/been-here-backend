import { ConfigService } from '@nestjs/config';
import { Place } from '../entities/place.entity';
import { PlaceEnrichmentMapper } from '../mappers/place-enrichment.mapper';
import { PlaceAiOverviewService } from './place-ai-overview.service';
import { PlaceWikipediaSummaryService } from './place-wikipedia-summary.service';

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

const restSummary = (
    title: string,
    extract: string,
    extra: Record<string, unknown> = {},
) => ({
    type: 'standard',
    title,
    extract,
    coordinates: { lat: 38.4189, lon: 27.1287 },
    content_urls: {
        desktop: {
            page: `https://tr.wikipedia.org/wiki/${encodeURIComponent(title)}`,
        },
    },
    ...extra,
});

describe('PlaceWikipediaSummaryService', () => {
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

    it('picks the nearest name-matching article from geosearch in the requested language', async () => {
        const service = new FakeWikipediaService((url) => {
            if (url.searchParams.get('list') === 'geosearch') {
                expect(url.hostname).toBe('tr.wikipedia.org');
                return {
                    query: {
                        geosearch: [
                            { title: 'Konak Meydanı', dist: 20 },
                            { title: 'İzmir Saat Kulesi', dist: 35 },
                        ],
                    },
                };
            }
            if (url.pathname.includes('/page/summary/')) {
                return restSummary(
                    'İzmir Saat Kulesi',
                    'İzmir Saat Kulesi, Konak Meydanı’nda bulunan tarihi bir saat kulesidir.',
                );
            }
            return null;
        });

        const result = await service.findPlaceSummary(makePlace(), 'tr');

        expect(result).toEqual({
            lang: 'tr',
            title: 'İzmir Saat Kulesi',
            description: null,
            extract:
                'İzmir Saat Kulesi, Konak Meydanı’nda bulunan tarihi bir saat kulesidir.',
            url: expect.stringContaining('tr.wikipedia.org/wiki/') as string,
        });
        expect(
            service.requestedUrls.some((u) => u.includes('list=search')),
        ).toBe(false);
    });

    it('falls back to English Wikipedia and follows the langlink back to the requested language', async () => {
        const service = new FakeWikipediaService((url) => {
            const isEn = url.hostname === 'en.wikipedia.org';
            if (url.searchParams.get('list') === 'geosearch') {
                return {
                    query: {
                        geosearch: isEn
                            ? [{ title: 'Izmir Clock Tower', dist: 10 }]
                            : [{ title: 'Konak Meydanı', dist: 10 }],
                    },
                };
            }
            if (url.searchParams.get('list') === 'search') {
                return { query: { search: [] } };
            }
            if (url.searchParams.get('prop') === 'langlinks') {
                return {
                    query: {
                        pages: [
                            { langlinks: [{ title: 'Saat Kulesi (İzmir)' }] },
                        ],
                    },
                };
            }
            if (url.pathname.includes('/page/summary/')) {
                expect(url.hostname).toBe('tr.wikipedia.org');
                return restSummary(
                    'Saat Kulesi (İzmir)',
                    'Tarihi saat kulesi.',
                );
            }
            return null;
        });

        const result = await service.findPlaceSummary(makePlace(), 'tr');

        expect(result?.title).toBe('Saat Kulesi (İzmir)');
        expect(result?.lang).toBe('tr');
    });

    it('rejects text-search hits that are far from the place and disambiguation pages', async () => {
        const service = new FakeWikipediaService((url) => {
            if (url.searchParams.get('list') === 'geosearch') {
                return { query: { geosearch: [] } };
            }
            if (url.searchParams.get('list') === 'search') {
                return {
                    query: {
                        search: [
                            { title: 'Saat Kulesi' },
                            { title: 'Saat Kulesi (Ankara)' },
                        ],
                    },
                };
            }
            if (url.pathname.includes('/page/summary/')) {
                const title = decodeURIComponent(
                    url.pathname.split('/').pop() ?? '',
                );
                if (title === 'Saat_Kulesi') {
                    return restSummary('Saat Kulesi', 'Anlam ayrımı', {
                        type: 'disambiguation',
                    });
                }
                return restSummary('Saat Kulesi (Ankara)', 'Ankara’da.', {
                    coordinates: { lat: 39.93, lon: 32.85 },
                });
            }
            return { query: { pages: [{}] } };
        });

        const result = await service.findPlaceSummary(makePlace(), 'tr');

        expect(result).toBeNull();
    });

    it('trims long extracts at a sentence boundary', async () => {
        const longExtract = `${'Bu çok uzun bir cümledir. '.repeat(60)}`;
        const service = new FakeWikipediaService((url) => {
            if (url.searchParams.get('list') === 'geosearch') {
                return {
                    query: { geosearch: [{ title: 'Saat Kulesi', dist: 1 }] },
                };
            }
            if (url.pathname.includes('/page/summary/')) {
                return restSummary('Saat Kulesi', longExtract);
            }
            return null;
        });

        const result = await service.findPlaceSummary(makePlace(), 'tr');

        expect(result?.extract.length).toBeLessThanOrEqual(700);
        expect(result?.extract.endsWith('.')).toBe(true);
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
                description: null,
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
});
