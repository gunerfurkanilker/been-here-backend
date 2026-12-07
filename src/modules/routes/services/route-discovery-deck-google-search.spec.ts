import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PlaceStatus, UiCategory } from '../../../common/enums';
import { Place } from '../../places/entities/place.entity';
import { PlaceEnrichmentMapper } from '../../places/mappers/place-enrichment.mapper';
import { PlaceCandidatePolicy } from '../../places/policies/place-candidate.policy';
import { PlaceGoogleSyncService } from '../../places/services/place-google-sync.service';
import { DiscoveryDeckGoogleSearchDto } from '../dto/routes.dto';
import {
    DISCOVERY_DECK_GOOGLE_SEARCH_MAX_LOCATIONS,
    RouteDiscoveryDeckService,
} from './route-discovery-deck.service';

function makePlace(overrides: Partial<Place>): Place {
    return {
        id: 'place-1',
        google_place_id: 'g-1',
        default_name: 'Mekan',
        name_translations: {},
        country_code: 'FR',
        city: 'Paris',
        ui_category: UiCategory.DESTINATION,
        status: PlaceStatus.ACTIVE,
        estimated_duration_minutes: null,
        photo_urls: ['https://example.com/p.jpg'],
        ...overrides,
    } as unknown as Place;
}

function makeDeckService(googleSync: Partial<PlaceGoogleSyncService>) {
    return new RouteDiscoveryDeckService(
        {} as never,
        {} as never,
        {} as never,
        new ConfigService(),
        {} as never,
        {} as never,
        {} as never,
        undefined,
        undefined,
        undefined,
        googleSync as never,
    );
}

describe('Discovery deck manual search — Google Places in selected locations', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('validates query length and requires at least one location', async () => {
        const tooShort = plainToInstance(DiscoveryDeckGoogleSearchDto, {
            q: 'ab',
            locations: [{ country_code: 'DE' }],
        });
        expect((await validate(tooShort)).length).toBeGreaterThan(0);

        const noLocations = plainToInstance(DiscoveryDeckGoogleSearchDto, {
            q: 'Louvre',
            locations: [],
        });
        expect((await validate(noLocations)).length).toBeGreaterThan(0);

        const badCode = plainToInstance(DiscoveryDeckGoogleSearchDto, {
            q: 'Louvre',
            locations: [{ country_code: 'FRA' }],
        });
        expect((await validate(badCode)).length).toBeGreaterThan(0);

        const ok = plainToInstance(DiscoveryDeckGoogleSearchDto, {
            q: 'Louvre',
            locations: [{ country_code: 'FR', city: 'Paris' }],
        });
        expect(await validate(ok)).toHaveLength(0);
    });

    it('searches once per location with country-scoped options and returns deck items', async () => {
        const fetchAndUpsertFromGoogle = jest
            .fn()
            .mockImplementation(
                (
                    _dto: { query: string },
                    options: { allowedCountryCodes: string[] },
                ) =>
                    Promise.resolve(
                        options.allowedCountryCodes[0] === 'FR'
                            ? [
                                  makePlace({
                                      id: 'louvre',
                                      default_name: 'Louvre Museum',
                                      name_translations: {
                                          tr: 'Louvre Müzesi',
                                      },
                                  }),
                                  makePlace({
                                      id: 'hotel',
                                      ui_category: UiCategory.ACCOMMODATION,
                                  }),
                              ]
                            : [],
                    ),
            );
        const service = makeDeckService({ fetchAndUpsertFromGoogle });

        const result = await service.searchGooglePlacesForDeck({
            q: ' Louvre ',
            lang: 'tr',
            locations: [
                { country_code: 'de' },
                { country_code: 'FR', city: 'Paris' },
                { country_code: 'FR', city: 'paris' },
            ],
        });

        expect(fetchAndUpsertFromGoogle).toHaveBeenCalledTimes(2);
        expect(fetchAndUpsertFromGoogle).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({ query: 'Louvre Almanya', lang: 'tr' }),
            {
                regionCode: 'DE',
                allowedCountryCodes: ['DE'],
                aliasQuery: 'Louvre',
            },
        );
        expect(fetchAndUpsertFromGoogle).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ query: 'Louvre Paris, Fransa' }),
            {
                regionCode: 'FR',
                allowedCountryCodes: ['FR'],
                aliasQuery: 'Louvre',
            },
        );

        expect(result.searched_locations).toEqual([
            { country_code: 'DE', city: null, label: 'Almanya' },
            { country_code: 'FR', city: 'Paris', label: 'Paris' },
        ]);
        expect(result.skipped_locations_count).toBe(0);
        expect(result.items.map((i) => i.id)).toEqual(['louvre']);
        expect(result.items[0]).toMatchObject({
            name: 'Louvre Müzesi',
            country_name: 'Fransa',
            estimated_duration_minutes: 90,
            supported_modes: ['ORIGINAL_ROUTE'],
            traveler_author: null,
        });
    });

    it(`caps Google calls at ${DISCOVERY_DECK_GOOGLE_SEARCH_MAX_LOCATIONS} locations and reports skipped ones`, async () => {
        const fetchAndUpsertFromGoogle = jest.fn().mockResolvedValue([]);
        const service = makeDeckService({ fetchAndUpsertFromGoogle });
        const codes = ['DE', 'FR', 'IT', 'ES', 'PT', 'NL', 'BE'];

        const result = await service.searchGooglePlacesForDeck({
            q: 'Museum',
            locations: codes.map((country_code) => ({ country_code })),
        });

        expect(fetchAndUpsertFromGoogle).toHaveBeenCalledTimes(
            DISCOVERY_DECK_GOOGLE_SEARCH_MAX_LOCATIONS,
        );
        expect(result.skipped_locations_count).toBe(
            codes.length - DISCOVERY_DECK_GOOGLE_SEARCH_MAX_LOCATIONS,
        );
        expect(result.items).toEqual([]);
    });

    it('keeps partial results when one location fails, throws when all fail', async () => {
        const failing = new Error('Google down');
        const partial = makeDeckService({
            fetchAndUpsertFromGoogle: jest
                .fn()
                .mockRejectedValueOnce(failing)
                .mockResolvedValueOnce([makePlace({ id: 'ok' })]),
        });
        const result = await partial.searchGooglePlacesForDeck({
            q: 'Louvre',
            locations: [{ country_code: 'DE' }, { country_code: 'FR' }],
        });
        expect(result.items.map((i) => i.id)).toEqual(['ok']);

        const allFail = makeDeckService({
            fetchAndUpsertFromGoogle: jest.fn().mockRejectedValue(failing),
        });
        await expect(
            allFail.searchGooglePlacesForDeck({
                q: 'Louvre',
                locations: [{ country_code: 'DE' }],
            }),
        ).rejects.toBe(failing);
    });

    it('PlaceGoogleSyncService drops candidates outside allowed countries before resolving photos and sends regionCode', async () => {
        const requestBodies: Array<Record<string, unknown>> = [];
        const mediaRequests: string[] = [];
        const addr = (code: string, city: string) => [
            { longText: city, types: ['locality'] },
            { longText: code, shortText: code, types: ['country'] },
        ];
        jest.spyOn(global, 'fetch').mockImplementation((input, init) => {
            const url =
                typeof input === 'string'
                    ? input
                    : input instanceof URL
                      ? input.toString()
                      : input.url;
            if (url.includes('/media?')) {
                mediaRequests.push(url);
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () =>
                        Promise.resolve({
                            photoUri: `https://lh3.googleusercontent.com/${mediaRequests.length}`,
                        }),
                } as Response);
            }
            requestBodies.push(
                JSON.parse(init?.body as string) as Record<string, unknown>,
            );
            return Promise.resolve({
                ok: true,
                status: 200,
                json: () =>
                    Promise.resolve({
                        places: [
                            {
                                id: 'g-fr',
                                displayName: { text: 'Musée du Louvre' },
                                types: ['museum', 'tourist_attraction'],
                                primaryType: 'museum',
                                location: { latitude: 48.86, longitude: 2.33 },
                                addressComponents: addr('FR', 'Paris'),
                                photos: [{ name: 'places/g-fr/photos/1' }],
                            },
                            {
                                id: 'g-us',
                                displayName: { text: 'Louvre Bistro' },
                                types: ['museum', 'tourist_attraction'],
                                primaryType: 'museum',
                                location: { latitude: 40.7, longitude: -74 },
                                addressComponents: addr('US', 'New York'),
                                photos: [{ name: 'places/g-us/photos/1' }],
                            },
                        ],
                    }),
            } as Response);
        });

        const saved: Place[] = [];
        const placeRepo = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn((e: Partial<Place>) => ({ ...e }) as Place),
            save: jest.fn((e: Place) => {
                const withId = { ...e, id: e.id ?? `id-${e.google_place_id}` };
                saved.push(withId);
                return Promise.resolve(withId);
            }),
        };
        const enrichmentMapper = new PlaceEnrichmentMapper();
        const service = new PlaceGoogleSyncService(
            placeRepo as never,
            new ConfigService({ googlePlaces: { apiKey: 'k' } }),
            enrichmentMapper,
            new PlaceCandidatePolicy(enrichmentMapper),
        );

        const results = await service.fetchAndUpsertFromGoogle(
            { query: 'Louvre Paris, Fransa', lang: 'tr' },
            {
                regionCode: 'FR',
                allowedCountryCodes: ['FR'],
                aliasQuery: 'Louvre',
            },
        );

        expect(requestBodies[0]).toMatchObject({
            textQuery: 'Louvre Paris, Fransa',
            regionCode: 'fr',
        });
        expect(mediaRequests).toHaveLength(1);
        expect(mediaRequests[0]).toContain('g-fr');
        expect(results.map((p) => p.google_place_id)).toEqual(['g-fr']);
        expect(saved[0].name_translations?.alias).toBe('Louvre');
    });
});
