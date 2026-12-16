import { ConfigService } from '@nestjs/config';
import { DataSource, Repository } from 'typeorm';
import { Place } from '../places/entities/place.entity';
import {
    extractCommonsFileTitle,
    mergeCommonsPhoto,
    OsmCommonsPhotoService,
    parseCommonsImageInfo,
} from './osm-commons-photo.service';
import { resolveOsmImportCountry } from './osm-import.countries';
import { OsmImportService } from './osm-import.service';
import { WikidataSitelinksService } from './wikidata-sitelinks.service';
import {
    parseOsmOpeningHours,
    resolveUtcOffsetMinutes,
} from './osm-opening-hours.parser';

describe('parseOsmOpeningHours', () => {
    it('parses weekday ranges into Google-style periods (0 = Sunday)', () => {
        const parsed = parseOsmOpeningHours(
            'Mo-Fr 09:00-18:00; Sa 10:00-14:00',
        );
        expect(parsed?.weekday_descriptions).toEqual([
            'Pazartesi: 09:00–18:00',
            'Salı: 09:00–18:00',
            'Çarşamba: 09:00–18:00',
            'Perşembe: 09:00–18:00',
            'Cuma: 09:00–18:00',
            'Cumartesi: 10:00–14:00',
            'Pazar: Kapalı',
        ]);
        expect(parsed?.closed_days).toEqual(['Pazar']);
        expect(parsed?.periods[0]).toEqual({
            open: { day: 1, hour: 9, minute: 0 },
            close: { day: 1, hour: 18, minute: 0 },
        });
        expect(parsed?.periods).toHaveLength(6);
    });

    it('handles 24/7, overnight ranges, split ranges, off days and PH rules', () => {
        expect(parseOsmOpeningHours('24/7')?.periods).toEqual([
            { open: { day: 0, hour: 0, minute: 0 } },
        ]);
        const overnight = parseOsmOpeningHours('Fr 18:00-02:00');
        expect(overnight?.periods).toEqual([
            {
                open: { day: 5, hour: 18, minute: 0 },
                close: { day: 6, hour: 2, minute: 0 },
            },
        ]);
        const split = parseOsmOpeningHours(
            'Mo-Su 09:00-12:00, 13:00-17:00; Mo off; PH off',
        );
        expect(split?.weekday_descriptions[0]).toBe('Pazartesi: Kapalı');
        expect(split?.weekday_descriptions[1]).toBe(
            'Salı: 09:00–12:00, 13:00–17:00',
        );
        expect(split?.closed_days).toEqual(['Pazartesi']);
        expect(parseOsmOpeningHours('Su-Tu 10:00-11:00')?.closed_days).toEqual([
            'Çarşamba',
            'Perşembe',
            'Cuma',
            'Cumartesi',
        ]);
    });

    it('returns null for syntax it cannot safely interpret', () => {
        expect(parseOsmOpeningHours('Apr-Oct Mo-Su 09:00-19:00')).toBeNull();
        expect(parseOsmOpeningHours('sunrise-sunset')).toBeNull();
        expect(parseOsmOpeningHours('Mo-Fr 09:00+')).toBeNull();
        expect(parseOsmOpeningHours('off')).toBeNull();
        expect(parseOsmOpeningHours('')).toBeNull();
    });

    it('resolves the current UTC offset of a time zone', () => {
        expect(resolveUtcOffsetMinutes('Europe/Istanbul')).toBe(180);
        expect(resolveUtcOffsetMinutes('UTC')).toBe(0);
        expect(resolveUtcOffsetMinutes('Not/AZone')).toBeNull();
    });
});

describe('OsmImportService.buildPlaceRow', () => {
    const service = new OsmImportService(
        {} as DataSource,
        { get: () => undefined } as unknown as ConfigService,
        {} as WikidataSitelinksService,
    );
    const tr = resolveOsmImportCountry('tr')!;

    it('builds a place row with names, categories and opening hours', () => {
        const row = service.buildPlaceRow(
            {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [27.2, 38.2] },
                properties: {
                    '@type': 'node',
                    '@id': 10,
                    amenity: 'cafe',
                    name: 'Deniz Kafe',
                    'name:en': 'Sea Cafe',
                    wikidata: 'Q42',
                    opening_hours: 'Mo-Su 08:00-22:00',
                },
            },
            tr,
            180,
        );
        expect(row).toMatchObject({
            osm_type: 'node',
            osm_id: '10',
            name: 'Deniz Kafe',
            name_translations: { tr: 'Deniz Kafe', en: 'Sea Cafe' },
            wikidata_id: 'Q42',
            deck_categories: ['CAFE_PASTRY'],
            ui_category: 'FOOD',
            category_label: 'Kafe',
            duration: 45,
        });
        expect(row?.opening_hours).toMatchObject({
            utc_offset_minutes: 180,
            osm: 'Mo-Su 08:00-22:00',
        });
        expect(row?.tags).not.toHaveProperty('@id');
    });

    it('keeps only the raw text when opening hours cannot be parsed', () => {
        const row = service.buildPlaceRow(
            {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [27, 38] },
                properties: {
                    '@type': 'way',
                    '@id': 5,
                    tourism: 'museum',
                    name: 'Müze',
                    wikidata: 'Q5',
                    opening_hours: 'Apr-Oct Tu-Su 09:00-19:00',
                },
            },
            tr,
            180,
        );
        expect(row?.opening_hours).toEqual({
            osm: 'Apr-Oct Tu-Su 09:00-19:00',
        });
        expect(row?.wikidata_id).toBe('Q5');
        expect(row?.min_sitelinks).toBe(1);
    });

    it('rejects out-of-scope or nameless features', () => {
        const base = {
            type: 'Feature' as const,
            geometry: { type: 'Point', coordinates: [27, 38] },
        };
        expect(
            service.buildPlaceRow(
                {
                    ...base,
                    properties: { '@type': 'node', '@id': 1, amenity: 'cafe' },
                },
                tr,
                180,
            ),
        ).toBeNull();
        expect(
            service.buildPlaceRow(
                {
                    ...base,
                    properties: {
                        '@type': 'node',
                        '@id': 2,
                        tourism: 'hotel',
                        name: 'Otel',
                    },
                },
                tr,
                180,
            ),
        ).toBeNull();
    });
});

describe('WikidataSitelinksService', () => {
    it('counts sitelinks per item, following redirects and missing items', async () => {
        const fetchMock = jest.fn(() =>
            Promise.resolve({
                ok: true,
                json: () =>
                    Promise.resolve({
                        entities: {
                            Q1: {
                                id: 'Q1',
                                sitelinks: { trwiki: {}, enwiki: {} },
                            },
                            Q3: {
                                id: 'Q3',
                                redirects: { from: 'Q2', to: 'Q3' },
                                sitelinks: { dewiki: {} },
                            },
                            Q9: { id: 'Q9', missing: '' },
                        },
                    }),
            }),
        );
        const originalFetch = global.fetch;
        global.fetch = fetchMock as unknown as typeof fetch;
        try {
            const service = new WikidataSitelinksService({
                get: () => 'BeenHereTest/1.0',
            } as unknown as ConfigService);
            const counts = await service.fetchSitelinkCounts([
                'Q1',
                'Q2',
                'Q9',
                'Q1',
            ]);
            expect(counts.get('Q1')).toBe(2);
            expect(counts.get('Q2')).toBe(1);
            expect(counts.get('Q9')).toBe(0);
            expect(fetchMock).toHaveBeenCalledTimes(1);
        } finally {
            global.fetch = originalFetch;
        }
    });

    it('throws when Wikidata rejects the request so the import aborts', async () => {
        const originalFetch = global.fetch;
        global.fetch = jest.fn(() =>
            Promise.resolve({ ok: false, status: 403 }),
        ) as unknown as typeof fetch;
        try {
            const service = new WikidataSitelinksService({
                get: () => undefined,
            } as unknown as ConfigService);
            await expect(service.fetchSitelinkCounts(['Q1'])).rejects.toThrow(
                /HTTP 403/,
            );
        } finally {
            global.fetch = originalFetch;
        }
    });
});

describe('Commons photos', () => {
    it('extracts Commons file titles from OSM tags', () => {
        expect(
            extractCommonsFileTitle({
                wikimedia_commons: 'File:Saat_Kulesi.jpg',
            }),
        ).toBe('File:Saat Kulesi.jpg');
        expect(
            extractCommonsFileTitle({
                image: 'https://commons.wikimedia.org/wiki/File:Saat%20Kulesi.jpg',
            }),
        ).toBe('File:Saat Kulesi.jpg');
        expect(
            extractCommonsFileTitle({ wikimedia_commons: 'Category:Izmir' }),
        ).toBeNull();
        expect(
            extractCommonsFileTitle({ image: 'https://example.com/a.jpg' }),
        ).toBeNull();
    });

    it('parses author and license from extmetadata', () => {
        expect(
            parseCommonsImageInfo({
                thumburl: 'https://upload.wikimedia.org/thumb/a.jpg',
                descriptionurl: 'https://commons.wikimedia.org/wiki/File:A.jpg',
                extmetadata: {
                    Artist: {
                        value: '<a href="//commons.wikimedia.org/wiki/User:X">Ayşe &amp; Ali</a>',
                    },
                    LicenseShortName: { value: 'CC BY-SA 4.0' },
                    LicenseUrl: {
                        value: 'https://creativecommons.org/licenses/by-sa/4.0',
                    },
                },
            }),
        ).toEqual({
            url: 'https://upload.wikimedia.org/thumb/a.jpg',
            author: 'Ayşe & Ali',
            license: 'CC BY-SA 4.0',
            license_url: 'https://creativecommons.org/licenses/by-sa/4.0',
            source_url: 'https://commons.wikimedia.org/wiki/File:A.jpg',
        });
    });

    it('replaces previous Commons photos but keeps traveler photos', () => {
        const merged = mergeCommonsPhoto(
            {
                photo_urls: [
                    'https://old-commons/a.jpg',
                    'https://r2/traveler.jpg',
                ],
                media_gallery: [
                    {
                        url: 'https://old-commons/a.jpg',
                        provider: 'wikimedia_commons',
                    },
                    {
                        url: 'https://r2/traveler.jpg',
                        author_username: 'gezgin',
                    },
                ],
            },
            {
                url: 'https://new-commons/b.jpg',
                author: 'X',
                license: 'CC0',
                license_url: null,
                source_url: 'https://commons.wikimedia.org/wiki/File:B.jpg',
            },
        );
        expect(merged.photo_urls).toEqual([
            'https://new-commons/b.jpg',
            'https://r2/traveler.jpg',
        ]);
        expect(merged.media_gallery.map((m) => m.url)).toEqual([
            'https://new-commons/b.jpg',
            'https://r2/traveler.jpg',
        ]);
        expect(merged.media_gallery[0]).toMatchObject({
            provider: 'wikimedia_commons',
            license: 'CC0',
            author_display_name: 'X',
        });
    });

    it('resolves photos via OSM tag or Wikidata P18 and marks places as checked', async () => {
        const updates: Array<[string, Record<string, unknown>]> = [];
        const repo = {
            update: jest.fn((id: string, patch: Record<string, unknown>) => {
                updates.push([id, patch]);
                return Promise.resolve();
            }),
        } as unknown as Repository<Place>;
        const service = new OsmCommonsPhotoService(repo, {
            get: () => 'BeenHereTest/1.0',
        } as unknown as ConfigService);

        const fetchMock = jest.fn((url: string) => {
            if (url.startsWith('https://www.wikidata.org/')) {
                return Promise.resolve({
                    ok: true,
                    json: () =>
                        Promise.resolve({
                            entities: {
                                Q1: {
                                    claims: {
                                        P18: [
                                            {
                                                mainsnak: {
                                                    datavalue: {
                                                        value: 'Kule.jpg',
                                                    },
                                                },
                                            },
                                        ],
                                    },
                                },
                                Q2: { claims: {} },
                            },
                        }),
                });
            }
            return Promise.resolve({
                ok: true,
                json: () =>
                    Promise.resolve({
                        query: {
                            pages: [
                                {
                                    title: 'File:Kule.jpg',
                                    imageinfo: [
                                        {
                                            thumburl: 'https://upload/kule.jpg',
                                            descriptionurl:
                                                'https://commons/File:Kule.jpg',
                                            extmetadata: {
                                                LicenseShortName: {
                                                    value: 'CC BY 4.0',
                                                },
                                            },
                                        },
                                    ],
                                },
                                {
                                    title: 'File:Muze.jpg',
                                    imageinfo: [
                                        {
                                            thumburl: 'https://upload/muze.jpg',
                                            descriptionurl:
                                                'https://commons/File:Muze.jpg',
                                        },
                                    ],
                                },
                            ],
                        },
                    }),
            });
        });
        const originalFetch = global.fetch;
        global.fetch = fetchMock as unknown as typeof fetch;
        try {
            const added = await service.enrichPlaces([
                {
                    id: 'a',
                    wikidata_id: 'Q1',
                    osm_tags: {},
                    photo_urls: [],
                    media_gallery: [],
                },
                {
                    id: 'b',
                    wikidata_id: 'Q2',
                    osm_tags: {},
                    photo_urls: [],
                    media_gallery: [],
                },
                {
                    id: 'c',
                    wikidata_id: null,
                    osm_tags: { wikimedia_commons: 'File:Muze.jpg' },
                    photo_urls: [],
                    media_gallery: [],
                },
            ] as unknown as Place[]);
            expect(added).toBe(2);
        } finally {
            global.fetch = originalFetch;
        }
        expect(fetchMock).toHaveBeenCalledTimes(2);
        const byId = Object.fromEntries(updates);
        expect(byId.a.photo_urls).toEqual(['https://upload/kule.jpg']);
        expect(Object.keys(byId.b)).toEqual(['photos_checked_at']);
        expect(byId.b.photos_checked_at).toBeInstanceOf(Date);
        expect(byId.c.photo_urls).toEqual(['https://upload/muze.jpg']);
        const [requestUrl, init] = fetchMock.mock.calls[0] as unknown as [
            string,
            { headers: Record<string, string> },
        ];
        expect(requestUrl).toContain('wbgetentities');
        expect(init.headers['User-Agent']).toBe('BeenHereTest/1.0');
    });
});
