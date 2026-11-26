import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PlaceStatus, RouteStatus, SubscriptionTier } from '../../common/enums';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { PlacesFeedQueryDto, SearchPlacesQueryDto } from './dto/places.dto';
import { Place } from './entities/place.entity';
import { PlacesService } from './places.service';

interface MockQbCall {
    clause: string;
    params?: Record<string, unknown>;
}

interface MockPlaceQueryBuilder {
    where: jest.Mock<MockPlaceQueryBuilder, [string, Record<string, unknown>?]>;
    andWhere: jest.Mock<
        MockPlaceQueryBuilder,
        [string, Record<string, unknown>?]
    >;
    orderBy: jest.Mock<MockPlaceQueryBuilder, [string, string?]>;
    addOrderBy: jest.Mock<MockPlaceQueryBuilder, [string, string?]>;
    setParameter: jest.Mock<MockPlaceQueryBuilder, [string, unknown]>;
    limit: jest.Mock<MockPlaceQueryBuilder, [number]>;
    skip: jest.Mock<MockPlaceQueryBuilder, [number]>;
    take: jest.Mock<MockPlaceQueryBuilder, [number]>;
    getMany: jest.Mock<Promise<Place[]>, []>;
}

function createMockPlaceQueryBuilder(resultPlaces: Place[]): {
    qb: MockPlaceQueryBuilder;
    whereCalls: MockQbCall[];
    andWhereCalls: MockQbCall[];
    orderByCalls: Array<{ sort: string; order?: string }>;
} {
    const andWhereCalls: MockQbCall[] = [];
    const whereCalls: MockQbCall[] = [];
    const orderByCalls: Array<{ sort: string; order?: string }> = [];

    const qb: MockPlaceQueryBuilder = {
        where: jest.fn((clause: string, params?: Record<string, unknown>) => {
            whereCalls.push({ clause, params });
            return qb;
        }),
        andWhere: jest.fn(
            (clause: string, params?: Record<string, unknown>) => {
                andWhereCalls.push({ clause, params });
                return qb;
            },
        ),
        orderBy: jest.fn((sort: string, order?: string) => {
            orderByCalls.push({ sort, order });
            return qb;
        }),
        addOrderBy: jest.fn((sort: string, order?: string) => {
            orderByCalls.push({ sort, order });
            return qb;
        }),
        setParameter: jest.fn(() => qb),
        limit: jest.fn(() => qb),
        skip: jest.fn(() => qb),
        take: jest.fn(() => qb),
        getMany: jest
            .fn<Promise<Place[]>, []>()
            .mockResolvedValue(resultPlaces),
    };

    return { qb, whereCalls, andWhereCalls, orderByCalls };
}

function makePlace(overrides: Partial<Place> = {}): Place {
    return {
        id: 'place-tr-amintas',
        google_place_id: 'ChIJ_amintas',
        default_name: 'Amintas Kaya Mezarları',
        name_translations: { tr: 'Amintas Kaya Mezarları' },
        location: { type: 'Point', coordinates: [29.1183, 36.6194] },
        country_code: 'TR',
        city: 'Fethiye',
        district: 'Muğla',
        google_types: ['historical_landmark', 'tourist_attraction'],
        ui_category: 'DESTINATION',
        short_summary:
            'Likya dönemi anıt mezarları ve panoramik körfez manzarası.',
        category_label: 'Tarihi & Manzara',
        average_rating: 4.9,
        verified_visit_count: 184,
        photo_urls: ['https://cdn.example.com/amintas-1.jpg'],
        media_gallery: [
            {
                url: 'https://cdn.example.com/amintas-1.jpg',
                author_username: 'selin_yolda',
                author_display_name: 'Selin Kaya',
            },
        ],
        is_from_google_fallback: false,
        community_vibes: { 'Gün Batımı': 32 },
        community_warnings: {},
        verified_hype_score: 210,
        status: PlaceStatus.ACTIVE,
        opening_hours: null,
        raw_google_payload: null,
        last_synced_at: new Date(),
        created_at: new Date(),
        updated_at: new Date(),
        ...overrides,
    };
}

describe('Places Module — Mobile PlaceDiscoveryItem & UserFavoritePlaceList Sync', () => {
    describe('enrichPlaceDiscoveryFields & resolveCategoryLabel', () => {
        let placesService: PlacesService;

        beforeEach(() => {
            placesService = new PlacesService({} as never, new ConfigService());
        });

        it('enriches continent, country_name, numeric rating/visit count, photo_urls fallback, photo_authors, distance_km and related_route_ids', () => {
            const placeFromDb = makePlace({
                id: 'place-jp-kyoto',
                country_code: 'JP',
                category_label: null,
                google_types: ['buddhist_temple', 'point_of_interest'],
                average_rating: '4.85' as unknown as number,
                verified_visit_count: 92,
                photo_urls: [],
                media_gallery: [
                    {
                        url: 'https://cdn.example.com/kyoto-1.jpg',
                        author_username: 'can_uzakdogu',
                        author_display_name: 'Can Özkan',
                    },
                    {
                        url: 'https://cdn.example.com/kyoto-2.jpg',
                        author_username: '@elif_rotada',
                        author_display_name: null,
                    },
                ],
            });

            const enriched = placesService.enrichPlaceDiscoveryFields(
                placeFromDb,
                {
                    distanceKm: 12.45,
                    relatedRouteIds: ['route-jp-01', 'route-jp-02'],
                },
            );

            expect(enriched.continent).toBe('ASIA');
            expect(enriched.country_name).toBe('Japonya');
            expect(enriched.category_label).toBe('Tapınak & Kültür');
            expect(enriched.short_summary).toBe(placeFromDb.short_summary);
            expect(enriched.average_rating).toBe(4.85);
            expect(enriched.verified_visit_count).toBe(92);
            expect(enriched.photo_urls).toEqual([
                'https://cdn.example.com/kyoto-1.jpg',
                'https://cdn.example.com/kyoto-2.jpg',
            ]);
            expect(enriched.photo_authors).toEqual([
                'Can Özkan (@can_uzakdogu)',
                '@elif_rotada',
            ]);
            expect(enriched.distance_km).toBe(12.45);
            expect(enriched.related_route_ids).toEqual([
                'route-jp-01',
                'route-jp-02',
            ]);
        });

        it('falls back gracefully when country_code is unknown/null and maps STAY/ACTIVITY categories', () => {
            const stayPlace = makePlace({
                country_code: null,
                category_label: null,
                google_types: [],
                ui_category: 'STAY',
                photo_urls: ['https://cdn.example.com/stay.jpg'],
                media_gallery: [],
            });

            const enrichedStay =
                placesService.enrichPlaceDiscoveryFields(stayPlace);

            expect(enrichedStay.continent).toBe('EUROPE');
            expect(enrichedStay.country_name).toBeNull();
            expect(enrichedStay.category_label).toBe('Konaklama & Butik Otel');
            expect(enrichedStay.photo_urls).toEqual([
                'https://cdn.example.com/stay.jpg',
            ]);
            expect(enrichedStay.photo_authors).toEqual([null]);
            expect(enrichedStay.distance_km).toBeNull();
            expect(enrichedStay.related_route_ids).toEqual([]);

            expect(
                placesService.resolveCategoryLabel({
                    category_label: null,
                    ui_category: 'ACTIVITY',
                    google_types: [],
                }),
            ).toBe('Aktivite & Deneyim');
        });
    });

    describe('getRelatedPublishedRouteIdsMap', () => {
        it('returns empty map safely when route repositories are absent', async () => {
            const serviceWithoutRoutes = new PlacesService(
                {} as never,
                new ConfigService(),
            );
            const map =
                await serviceWithoutRoutes.getRelatedPublishedRouteIdsMap([
                    'place-1',
                ]);
            expect(map.size).toBe(0);
        });

        it('groups only PUBLISHED route IDs per place and deduplicates them', async () => {
            const routeStopRepo = {
                find: jest.fn().mockResolvedValue([
                    { place_id: 'p1', route_id: 'r-pub-1' },
                    { place_id: 'p1', route_id: 'r-pub-1' },
                    { place_id: 'p1', route_id: 'r-draft-1' },
                    { place_id: 'p2', route_id: 'r-pub-2' },
                    { place_id: 'p2', route_id: 'r-priv-1' },
                ]),
            };
            const routeRepo = {
                find: jest.fn().mockResolvedValue([
                    { id: 'r-pub-1', status: RouteStatus.PUBLISHED },
                    { id: 'r-pub-2', status: RouteStatus.PUBLISHED },
                    { id: 'r-draft-1', status: RouteStatus.DRAFT },
                    { id: 'r-priv-1', status: RouteStatus.PRIVATE_MEMORY },
                ]),
            };

            const service = new PlacesService(
                {} as never,
                new ConfigService(),
                undefined,
                undefined,
                undefined,
                undefined,
                routeRepo as never,
                routeStopRepo as never,
            );

            const map = await service.getRelatedPublishedRouteIdsMap([
                'p1',
                'p2',
            ]);
            expect(map.get('p1')).toEqual(['r-pub-1']);
            expect(map.get('p2')).toEqual(['r-pub-2']);
        });
    });

    describe('getMyPlaceLists — place_ids alignment with UserFavoritePlaceList', () => {
        it('includes deduplicated place_ids array alongside item_count for every list', async () => {
            const lists = [
                {
                    id: 'list-ege',
                    user_id: 'u-1',
                    title: 'Ege & Akdeniz Koyları',
                    icon: '🌊',
                },
                {
                    id: 'list-gurme',
                    user_id: 'u-1',
                    title: 'Gurme Lezzet Durakları',
                    icon: '🍽️',
                },
            ];

            const placeListItemFindMock = jest
                .fn()
                .mockResolvedValueOnce([
                    { list_id: 'list-ege', place_id: 'place-tr-amintas' },
                    { list_id: 'list-ege', place_id: 'place-tr-yuvarlakcay' },
                    { list_id: 'list-ege', place_id: 'place-tr-amintas' },
                ])
                .mockResolvedValueOnce([]);

            const service = new PlacesService(
                {} as never,
                new ConfigService(),
                undefined,
                {
                    find: jest.fn().mockResolvedValue(lists),
                } as never,
                {
                    find: placeListItemFindMock,
                } as never,
                new UsersService({} as never),
            );

            const freeUser = {
                id: 'u-1',
                subscription_tier: SubscriptionTier.FREE,
                subscription_expires_at: null,
            } as User;

            const result = await service.getMyPlaceLists(freeUser);

            expect(result.count).toBe(2);
            expect(result.items[0]).toMatchObject({
                id: 'list-ege',
                title: 'Ege & Akdeniz Koyları',
                item_count: 2,
                place_ids: ['place-tr-amintas', 'place-tr-yuvarlakcay'],
            });
            expect(result.items[1]).toMatchObject({
                id: 'list-gurme',
                item_count: 0,
                place_ids: [],
            });
        });
    });

    describe('upsertSingleGoogleCandidate & is_from_google_fallback', () => {
        it('creates new Google fallback record with is_from_google_fallback=true and populates rating, photo, summary & category_label', async () => {
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(null),
                create: jest.fn((entity: Partial<Place>) => entity),
                save: jest.fn((entity: Partial<Place>) =>
                    Promise.resolve({ id: 'place-new-google', ...entity }),
                ),
            };

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService(),
            );

            const saved = await service.upsertSingleGoogleCandidate(
                {
                    google_place_id: 'ChIJ_gizli_kanyon',
                    name: 'Gizli Kanyon Seyir Terası',
                    lat: 36.7,
                    lng: 29.1,
                    country_code: 'TR',
                    city: 'Fethiye',
                    types: ['natural_feature', 'tourist_attraction'],
                    business_status: 'OPERATIONAL',
                    short_summary: null,
                    photo_urls: ['https://cdn.example.com/kanyon.jpg'],
                    raw_payload: {
                        rating: 4.7,
                        editorialSummary: {
                            text: 'Vadi manzaralı gizli yürüyüş ve seyir noktası.',
                        },
                    },
                },
                'tr',
            );

            expect(placeRepo.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    google_place_id: 'ChIJ_gizli_kanyon',
                    is_from_google_fallback: true,
                    short_summary:
                        'Vadi manzaralı gizli yürüyüş ve seyir noktası.',
                    category_label: 'Doğa & Manzara',
                    average_rating: 4.7,
                    photo_urls: ['https://cdn.example.com/kanyon.jpg'],
                }),
            );
            expect(saved.is_from_google_fallback).toBe(true);
            expect(saved.average_rating).toBe(4.7);
        });
    });

    describe('SearchPlacesQueryDto & PlacesFeedQueryDto validation and multi-geography searchPlaces', () => {
        it('accepts multi-geography fields and STAY / ACTIVITY ui_category values while rejecting unknown ui_category', async () => {
            const validDto = plainToInstance(SearchPlacesQueryDto, {
                continent: 'EUROPE',
                continents: 'EUROPE,ASIA',
                regions: 'western_europe,scandinavia',
                country_codes: 'TR,IT',
                cities: 'Fethiye,Como',
                ui_category: 'STAY',
                lat: '36.6194',
                lng: '29.1183',
            });
            const validErrors = await validate(validDto);
            expect(validErrors).toHaveLength(0);

            const activityDto = plainToInstance(SearchPlacesQueryDto, {
                ui_category: 'ACTIVITY',
            });
            expect(await validate(activityDto)).toHaveLength(0);

            const invalidDto = plainToInstance(SearchPlacesQueryDto, {
                ui_category: 'UNKNOWN_CATEGORY',
            });
            const invalidErrors = await validate(invalidDto);
            expect(invalidErrors.length).toBeGreaterThan(0);

            const feedDto = plainToInstance(PlacesFeedQueryDto, {
                continent: 'ASIA',
                continents: 'EUROPE,ASIA',
                regions: 'east_asia',
                country_codes: 'JP,TH',
                cities: 'Kyoto,Bangkok',
            });
            expect(await validate(feedDto)).toHaveLength(0);
        });

        it('applies multi-geography OR filters, normalizes STAY -> ACCOMMODATION, calculates distance_km and enriches items in searchPlaces', async () => {
            const place = makePlace({
                id: 'place-tr-amintas',
                location: { type: 'Point', coordinates: [29.1183, 36.6194] },
            });
            const { qb, andWhereCalls } = createMockPlaceQueryBuilder([place]);

            const placeRepo = {
                createQueryBuilder: jest.fn(() => qb),
            };
            const placeListItemRepo = {
                find: jest
                    .fn()
                    .mockResolvedValue([
                        { list_id: 'list-ege', place_id: 'place-tr-amintas' },
                    ]),
            };
            const routeStopRepo = {
                find: jest.fn().mockResolvedValue([
                    {
                        place_id: 'place-tr-amintas',
                        route_id: 'route-tr-marmaris-00',
                    },
                ]),
            };
            const routeRepo = {
                find: jest.fn().mockResolvedValue([
                    {
                        id: 'route-tr-marmaris-00',
                        status: RouteStatus.PUBLISHED,
                    },
                ]),
            };

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService(),
                undefined,
                undefined,
                placeListItemRepo as never,
                undefined,
                routeRepo as never,
                routeStopRepo as never,
            );

            const response = await service.searchPlaces(
                {
                    search_mode: 'GLOBAL',
                    continents: 'ASIA',
                    regions: 'scandinavia',
                    country_codes: 'TR',
                    cities: 'Roma',
                    ui_category: 'STAY',
                    lat: 36.65,
                    lng: 29.12,
                },
                { id: 'user-1' } as User,
            );

            const geoFilterCall = andWhereCalls.find((c) =>
                c.clause.includes('geoCountryCodes'),
            );
            expect(geoFilterCall).toBeDefined();
            expect(geoFilterCall?.clause).toContain('OR LOWER(place.city) IN');
            expect(geoFilterCall?.params?.geoCountryCodes as string[]).toEqual(
                expect.arrayContaining(['JP', 'TH', 'NO', 'SE', 'TR']),
            );
            expect(geoFilterCall?.params?.geoCitiesLower).toEqual(
                expect.arrayContaining(['roma', 'rome']),
            );

            const categoryFilterCall = andWhereCalls.find((c) =>
                c.clause.includes('place.ui_category = :uiCategory'),
            );
            expect(categoryFilterCall?.params?.uiCategory).toBe(
                'ACCOMMODATION',
            );

            expect(response.count).toBe(1);
            const item = response.items[0];
            expect(item.continent).toBe('EUROPE');
            expect(item.country_name).toBe('Türkiye');
            expect(item.category_label).toBe('Tarihi & Manzara');
            expect(item.is_flagged).toBe(true);
            expect(item.flagged_in_list_ids).toEqual(['list-ege']);
            expect(item.related_route_ids).toEqual(['route-tr-marmaris-00']);
            expect(item.photo_authors).toEqual(['Selin Kaya (@selin_yolda)']);
            expect(typeof item.distance_km).toBe('number');
            expect(item.distance_km).toBeGreaterThan(3);
            expect(item.distance_km).toBeLessThan(4);
        });

        it('applies geography filters and enrichment in getPersonalizedPlacesFeed and findById', async () => {
            const place = makePlace({
                id: 'place-it-bellagio',
                country_code: 'IT',
                city: 'Como',
                category_label: 'Göl & Mimari',
                average_rating: 5.0,
                verified_visit_count: 276,
            });
            const { qb, andWhereCalls } = createMockPlaceQueryBuilder([place]);
            const placeRepo = {
                createQueryBuilder: jest.fn(() => qb),
                findOne: jest.fn().mockResolvedValue(place),
            };

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService(),
            );

            const feed = await service.getPersonalizedPlacesFeed({
                page: 1,
                limit: 10,
                country_codes: 'IT',
                cities: 'Como',
            });

            const feedGeoCall = andWhereCalls.find((c) =>
                c.clause.includes('geoCountryCodes'),
            );
            expect(feedGeoCall).toBeDefined();
            expect(feed.items[0].continent).toBe('EUROPE');
            expect(feed.items[0].country_name).toBe('İtalya');
            expect(feed.items[0].category_label).toBe('Göl & Mimari');
            expect(feed.items[0].average_rating).toBe(5);

            const detail = await service.findById('place-it-bellagio', false);
            expect(detail.continent).toBe('EUROPE');
            expect(detail.country_name).toBe('İtalya');
            expect(detail.category_label).toBe('Göl & Mimari');
            expect(detail.photo_authors).toEqual(['Selin Kaya (@selin_yolda)']);
            expect(detail.related_route_ids).toEqual([]);
        });

        it('supports multi-district filtering (districts), ui_category, vibe, and total_count in getPersonalizedPlacesFeed and searchPlaces', async () => {
            const place = makePlace({
                id: 'place-tr-selcuk-efes',
                country_code: 'TR',
                city: 'İzmir',
                district: 'Selçuk',
                ui_category: 'FOOD',
            });
            const { qb, andWhereCalls } = createMockPlaceQueryBuilder([place]);
            const qbWithCount = Object.assign(qb, {
                getManyAndCount: jest
                    .fn<Promise<[Place[], number]>, []>()
                    .mockResolvedValue([[place], 24]),
            });

            const placeRepo = {
                createQueryBuilder: jest.fn(() => qbWithCount),
                findOne: jest.fn().mockResolvedValue(place),
            };

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService(),
            );

            const feed = await service.getPersonalizedPlacesFeed({
                page: 1,
                limit: 10,
                districts: 'Selçuk,Bergama',
                ui_category: 'FOOD',
                vibe: 'Tarihi Doku',
            });

            const districtFilterCall = andWhereCalls.find((c) =>
                c.clause.includes('geoDistrictsLower'),
            );
            expect(districtFilterCall).toBeDefined();
            expect(districtFilterCall?.params?.geoDistrictsLower).toEqual(
                expect.arrayContaining(['selçuk', 'selcuk', 'bergama']),
            );

            const categoryCall = andWhereCalls.find((c) =>
                c.clause.includes('place.ui_category = :uiCategory'),
            );
            expect(categoryCall?.params?.uiCategory).toBe('FOOD');

            const vibeCall = andWhereCalls.find((c) =>
                c.clause.includes('place.community_vibes ? :vibe'),
            );
            expect(vibeCall?.params?.vibe).toBe('Tarihi Doku');

            expect(feed.count).toBe(1);
            expect(feed.total_count).toBe(24);
            expect(feed.has_more).toBe(true);

            const searchRes = await service.searchPlaces({
                search_mode: 'GLOBAL',
                districts: 'Selçuk,Bergama',
                ui_category: 'FOOD',
            });
            expect(searchRes.count).toBe(1);
            expect(searchRes.total_count).toBe(24);
        });
    });

    describe('Google Places API (New) integration — headers, addressComponents, skipHttpRedirect photos, errors & bootstrap', () => {
        const originalFetch = global.fetch;

        const toUrlString = (input: string | URL | Request): string => {
            if (typeof input === 'string') return input;
            if (input instanceof URL) return input.toString();
            return input.url;
        };

        const parseRequestBody = (
            body?: BodyInit | null,
        ): Record<string, unknown> => {
            if (typeof body !== 'string' || !body.trim()) {
                return {};
            }
            return JSON.parse(body) as Record<string, unknown>;
        };

        afterEach(() => {
            global.fetch = originalFetch;
            jest.restoreAllMocks();
        });

        it('sends Solution ID header, expanded FieldMask, parses addressComponents, and resolves photoUri via skipHttpRedirect without exposing apiKey', async () => {
            const apiKey = 'test-secret-google-key';
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(null),
                create: jest.fn((entity: Partial<Place>) => ({
                    id: 'place-ayasofya',
                    ...entity,
                })),
                save: jest.fn((entity: Partial<Place>) =>
                    Promise.resolve({ id: 'place-ayasofya', ...entity }),
                ),
            };

            const fetchSpy = jest
                .spyOn(global, 'fetch')
                .mockImplementation((input, init) => {
                    const url = toUrlString(input);
                    const headers = (init?.headers ?? {}) as Record<
                        string,
                        string
                    >;
                    expect(headers['X-Goog-Api-Key']).toBe(apiKey);
                    expect(headers['X-Goog-Maps-Solution-ID']).toBe(
                        'gmp_git_agentskills_v1',
                    );

                    if (url.includes('places:searchText')) {
                        expect(headers['X-Goog-FieldMask']).toContain(
                            'places.photos',
                        );
                        expect(headers['X-Goog-FieldMask']).toContain(
                            'places.primaryTypeDisplayName',
                        );
                        expect(headers['X-Goog-FieldMask']).toBe(
                            'places.id,places.displayName,places.location,places.types,places.primaryType,places.primaryTypeDisplayName,places.businessStatus,places.regularOpeningHours,places.addressComponents,places.formattedAddress,places.shortFormattedAddress,places.rating,places.userRatingCount,places.editorialSummary,places.photos',
                        );

                        return Promise.resolve({
                            ok: true,
                            status: 200,
                            json: () =>
                                Promise.resolve({
                                    places: [
                                        {
                                            id: 'ChIJ_ayasofya_1',
                                            displayName: {
                                                text: 'Ayasofya Camii',
                                            },
                                            location: {
                                                latitude: 41.0086,
                                                longitude: 28.9802,
                                            },
                                            types: [
                                                'mosque',
                                                'historical_landmark',
                                            ],
                                            primaryType: 'historical_landmark',
                                            primaryTypeDisplayName: {
                                                text: 'Tarihi Anıt',
                                            },
                                            businessStatus: 'OPERATIONAL',
                                            rating: 4.9,
                                            userRatingCount: 145000,
                                            editorialSummary: {
                                                text: 'Bizans ve Osmanlı mirasını buluşturan simge yapı.',
                                            },
                                            addressComponents: [
                                                {
                                                    longText: 'Fatih',
                                                    shortText: 'Fatih',
                                                    types: [
                                                        'administrative_area_level_2',
                                                        'political',
                                                    ],
                                                },
                                                {
                                                    longText: 'İstanbul',
                                                    shortText: 'İstanbul',
                                                    types: [
                                                        'locality',
                                                        'political',
                                                    ],
                                                },
                                                {
                                                    longText: 'Türkiye',
                                                    shortText: 'tr',
                                                    types: [
                                                        'country',
                                                        'political',
                                                    ],
                                                },
                                            ],
                                            photos: [
                                                {
                                                    name: 'places/ChIJ_ayasofya_1/photos/p1',
                                                    authorAttributions: [
                                                        {
                                                            displayName:
                                                                'Ayşe Demir',
                                                        },
                                                    ],
                                                },
                                                {
                                                    name: 'places/ChIJ_ayasofya_1/photos/p2',
                                                    authorAttributions: [],
                                                },
                                                {
                                                    name: 'places/ChIJ_ayasofya_1/photos/p3',
                                                },
                                                {
                                                    name: 'places/ChIJ_ayasofya_1/photos/p4',
                                                },
                                            ],
                                        },
                                    ],
                                }),
                        } as Response);
                    }

                    expect(url).toContain('maxWidthPx=900');
                    expect(url).toContain('skipHttpRedirect=true');
                    const photoId = url.split('/photos/')[1]?.split('/')[0];
                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () =>
                            Promise.resolve({
                                photoUri: `https://lh3.googleusercontent.com/places/resolved-${photoId}`,
                            }),
                    } as Response);
                });

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { apiKey } }),
            );

            const results = await service.fetchAndUpsertFromGoogle({
                query: 'Ayasofya',
                lang: 'tr',
            });

            // 1 searchText + 3 photo media calls (capped from 4 photos)
            expect(fetchSpy).toHaveBeenCalledTimes(4);
            expect(results).toHaveLength(1);
            expect(results[0]).toMatchObject({
                google_place_id: 'ChIJ_ayasofya_1',
                country_code: 'TR',
                city: 'İstanbul',
                district: 'Fatih',
                category_label: 'Tarihi Anıt',
                short_summary:
                    'Bizans ve Osmanlı mirasını buluşturan simge yapı.',
                average_rating: 4.9,
            });
            expect(results[0].photo_urls).toEqual([
                'https://lh3.googleusercontent.com/places/resolved-p1',
                'https://lh3.googleusercontent.com/places/resolved-p2',
                'https://lh3.googleusercontent.com/places/resolved-p3',
            ]);
            expect(
                results[0].photo_urls.every(
                    (u) => !u.includes(apiKey) && !u.startsWith('places/'),
                ),
            ).toBe(true);
            expect(results[0].media_gallery).toEqual([
                {
                    url: 'https://lh3.googleusercontent.com/places/resolved-p1',
                    author_display_name: 'Ayşe Demir',
                    author_username: null,
                },
                {
                    url: 'https://lh3.googleusercontent.com/places/resolved-p2',
                    author_display_name: 'Google Maps',
                    author_username: null,
                },
                {
                    url: 'https://lh3.googleusercontent.com/places/resolved-p3',
                    author_display_name: 'Google Maps',
                    author_username: null,
                },
            ]);
        });

        it('uses shortFormattedAddress / formattedAddress fallback, limits photo resolution to first 5 places, and tolerates single photo fetch failure', async () => {
            const apiKey = 'test-google-key';
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(null),
                create: jest.fn((entity: Partial<Place>) => ({
                    id: `id-${entity.google_place_id}`,
                    ...entity,
                })),
                save: jest.fn((entity: Partial<Place>) =>
                    Promise.resolve(entity),
                ),
            };

            const placesPayload = Array.from({ length: 6 }, (_, i) => ({
                id: `ChIJ_place_${i}`,
                displayName: { text: `Mekan ${i}` },
                location: { latitude: 38.4 + i * 0.01, longitude: 27.1 },
                types: ['cafe'],
                shortFormattedAddress:
                    i === 0 ? 'Alsancak, Konak/İzmir' : undefined,
                formattedAddress:
                    i === 1 ? 'Kordonboyu No: 12, İzmir, Türkiye' : undefined,
                addressComponents: [
                    {
                        longText: 'Konak',
                        types: ['administrative_area_level_2'],
                    },
                    {
                        longText: 'İzmir',
                        types: ['administrative_area_level_1'],
                    },
                    {
                        longText: 'Türkiye',
                        shortText: 'TR',
                        types: ['country'],
                    },
                ],
                photos:
                    i === 0
                        ? [
                              { name: 'places/ChIJ_place_0/photos/ok' },
                              { name: 'places/ChIJ_place_0/photos/fail' },
                          ]
                        : [{ name: `places/ChIJ_place_${i}/photos/main` }],
            }));

            const mediaUrlsCalled: string[] = [];
            jest.spyOn(global, 'fetch').mockImplementation((input) => {
                const url = toUrlString(input);
                if (url.includes('places:searchText')) {
                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () => Promise.resolve({ places: placesPayload }),
                    } as Response);
                }

                mediaUrlsCalled.push(url);
                if (url.includes('/photos/fail/')) {
                    return Promise.reject(new Error('Network timeout'));
                }
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () =>
                        Promise.resolve({
                            photoUri: `https://lh3.googleusercontent.com/${url.split('/places/')[1]}`,
                        }),
                } as Response);
            });

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { apiKey } }),
            );

            const results = await service.fetchAndUpsertFromGoogle({
                query: 'Alsancak Kafe',
                lang: 'tr',
            });

            expect(results).toHaveLength(5);
            expect(results[0].short_summary).toBe('Alsancak, Konak/İzmir');
            expect(results[1].short_summary).toBe(
                'Kordonboyu No: 12, İzmir, Türkiye',
            );
            expect(results[0].city).toBe('İzmir');
            expect(results[0].district).toBe('Konak');
            // Failed second photo on place 0 did not abort search; first photo succeeded
            expect(results[0].photo_urls).toHaveLength(1);
            // 6th place (index 5) must NOT trigger a photo media request and is excluded because it has no resolved photos
            expect(
                mediaUrlsCalled.some((u) => u.includes('ChIJ_place_5')),
            ).toBe(false);
        });

        it('throws BadRequestException instead of returning mock data when apiKey is set and Google API errors', async () => {
            const placeRepo = {
                findOne: jest.fn(),
                save: jest.fn(),
            };

            const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
                ok: false,
                status: 403,
                text: () => Promise.resolve('API key invalid'),
            } as unknown as Response);

            const serviceWithKey = new PlacesService(
                placeRepo as never,
                new ConfigService({
                    googlePlaces: { apiKey: 'configured-key' },
                }),
            );

            await expect(
                serviceWithKey.fetchAndUpsertFromGoogle({
                    query: 'Efes Antik Kenti',
                    lang: 'tr',
                }),
            ).rejects.toThrow(BadRequestException);
            expect(placeRepo.save).not.toHaveBeenCalled();

            fetchSpy.mockRejectedValueOnce(new Error('ECONNREFUSED'));

            await expect(
                serviceWithKey.fetchAndUpsertFromGoogle({
                    query: 'Efes Antik Kenti',
                    lang: 'tr',
                }),
            ).rejects.toThrow(BadRequestException);
        });

        it('updates existing Place record with non-empty country_code, city, district, average_rating, photo_urls, and media_gallery', async () => {
            const existingPlace = makePlace({
                id: 'place-existing-como',
                google_place_id: 'ChIJ_como_1',
                country_code: null,
                city: null,
                district: null,
                average_rating: 0,
                photo_urls: [],
                media_gallery: [],
            });
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(existingPlace),
                save: jest.fn((entity: Place) => Promise.resolve(entity)),
            };

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService(),
            );

            const updated = await service.upsertSingleGoogleCandidate(
                {
                    google_place_id: 'ChIJ_como_1',
                    name: 'Villa Balbianello',
                    lat: 45.965,
                    lng: 9.202,
                    country_code: 'IT',
                    city: 'Como',
                    district: 'Tremezzina',
                    types: ['tourist_attraction'],
                    average_rating: 4.9,
                    photo_urls: ['https://lh3.googleusercontent.com/como-1'],
                    media_gallery: [
                        {
                            url: 'https://lh3.googleusercontent.com/como-1',
                            author_display_name: 'Marco Rossi',
                            author_username: null,
                        },
                    ],
                    raw_payload: { id: 'ChIJ_como_1' },
                },
                'tr',
            );

            expect(updated.country_code).toBe('IT');
            expect(updated.city).toBe('Como');
            expect(updated.district).toBe('Tremezzina');
            expect(updated.average_rating).toBe(4.9);
            expect(updated.photo_urls).toEqual([
                'https://lh3.googleusercontent.com/como-1',
            ]);
            expect(updated.media_gallery).toEqual([
                {
                    url: 'https://lh3.googleusercontent.com/como-1',
                    author_display_name: 'Marco Rossi',
                    author_username: null,
                },
            ]);
        });

        it('refreshPlaceFromGoogle sends Solution ID header, expanded fields, and updates address, rating, summary, and photos', async () => {
            const apiKey = 'refresh-test-key';
            const stalePlace = makePlace({
                id: 'place-stale-1',
                google_place_id: 'ChIJ_stale_1',
                country_code: null,
                city: null,
                district: null,
                short_summary: null,
                average_rating: 0,
                photo_urls: [],
                media_gallery: [],
            });
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(stalePlace),
                save: jest.fn((entity: Place) => Promise.resolve(entity)),
            };

            jest.spyOn(global, 'fetch').mockImplementation((input, init) => {
                const url = toUrlString(input);
                const headers = (init?.headers ?? {}) as Record<string, string>;
                expect(headers['X-Goog-Api-Key']).toBe(apiKey);
                expect(headers['X-Goog-Maps-Solution-ID']).toBe(
                    'gmp_git_agentskills_v1',
                );

                if (url.includes('/media?')) {
                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () =>
                            Promise.resolve({
                                photoUri:
                                    'https://lh3.googleusercontent.com/refreshed-photo',
                            }),
                    } as Response);
                }

                expect(url).toContain(
                    'fields=id,displayName,businessStatus,types,location,regularOpeningHours,addressComponents,rating,editorialSummary,formattedAddress,photos',
                );
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () =>
                        Promise.resolve({
                            id: 'ChIJ_stale_1',
                            businessStatus: 'OPERATIONAL',
                            displayName: {
                                text: 'Galata Kulesi',
                                languageCode: 'tr',
                            },
                            types: ['tourist_attraction', 'landmark'],
                            rating: 4.8,
                            editorialSummary: {
                                text: 'Orta Çağ Ceneviz kulesi ve panoramik İstanbul manzarası.',
                            },
                            addressComponents: [
                                {
                                    longText: 'Beyoğlu',
                                    types: ['administrative_area_level_2'],
                                },
                                {
                                    longText: 'İstanbul',
                                    types: ['administrative_area_level_1'],
                                },
                                {
                                    longText: 'Türkiye',
                                    shortText: 'TR',
                                    types: ['country'],
                                },
                            ],
                            photos: [
                                {
                                    name: 'places/ChIJ_stale_1/photos/ref1',
                                    authorAttributions: [
                                        { displayName: 'Can Kaya' },
                                    ],
                                },
                            ],
                        }),
                } as Response);
            });

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { apiKey } }),
            );

            const refreshed =
                await service.refreshPlaceFromGoogle('place-stale-1');

            expect(refreshed).not.toBeNull();
            expect(refreshed?.country_code).toBe('TR');
            expect(refreshed?.city).toBe('İstanbul');
            expect(refreshed?.district).toBe('Beyoğlu');
            expect(refreshed?.average_rating).toBe(4.8);
            expect(refreshed?.short_summary).toBe(
                'Orta Çağ Ceneviz kulesi ve panoramik İstanbul manzarası.',
            );
            expect(refreshed?.photo_urls).toEqual([
                'https://lh3.googleusercontent.com/refreshed-photo',
            ]);
            expect(refreshed?.media_gallery).toEqual([
                {
                    url: 'https://lh3.googleusercontent.com/refreshed-photo',
                    author_display_name: 'Can Kaya',
                    author_username: null,
                },
            ]);
        });

        it('cleans unreferenced mock and pure-region places once and keeps getPersonalizedPlacesFeed strictly DB-only without calling Google API', async () => {
            const apiKey = 'feed-db-only-key';
            const getManyMock = jest
                .fn<Promise<Place[]>, []>()
                .mockResolvedValue([]);

            const { qb } = createMockPlaceQueryBuilder([]);
            qb.getMany = getManyMock;

            const placeRepo = {
                query: jest.fn().mockResolvedValue([]),
                createQueryBuilder: jest.fn(() => qb),
                findOne: jest.fn().mockResolvedValue(null),
            };

            const fetchSpy = jest.spyOn(global, 'fetch');

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { apiKey } }),
            );

            const feed = await service.getPersonalizedPlacesFeed({
                page: 1,
                limit: 10,
                country_codes: 'IT',
                cities: 'Roma',
            });

            expect(placeRepo.query).toHaveBeenCalledTimes(1);
            expect(placeRepo.query).toHaveBeenCalledWith(
                expect.stringContaining("google_place_id LIKE 'ChIJ_mock_%'"),
            );
            // Feed must NEVER call Google Places API automatically
            expect(fetchSpy).not.toHaveBeenCalled();
            expect(feed.count).toBe(0);
            expect(feed.items).toEqual([]);

            // Subsequent feed call does not repeat mock cleanup query
            await service.getPersonalizedPlacesFeed({
                page: 1,
                limit: 10,
                country_codes: 'IT',
                cities: 'Roma',
            });
            expect(placeRepo.query).toHaveBeenCalledTimes(1);
            expect(fetchSpy).not.toHaveBeenCalled();
        });

        it('filters out non-venue regions (e.g. "Trevi" neighborhood and "Göreme" locality) and auto-expands pure region queries to venues', async () => {
            const apiKey = 'venue-filter-key';
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(null),
                create: jest.fn((entity: Partial<Place>) => ({
                    id: `id-${entity.google_place_id}`,
                    ...entity,
                })),
                save: jest.fn((entity: Partial<Place>) =>
                    Promise.resolve(entity),
                ),
            };

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { apiKey } }),
            );

            expect(
                service.isVenuePlaceCandidate({
                    types: ['neighborhood', 'political'],
                    primaryType: 'neighborhood',
                }),
            ).toBe(false);
            expect(
                service.isVenuePlaceCandidate({
                    types: ['locality', 'political'],
                }),
            ).toBe(false);
            expect(
                service.isVenuePlaceCandidate({
                    types: [
                        'fountain',
                        'tourist_attraction',
                        'point_of_interest',
                    ],
                    primaryType: 'historical_landmark',
                }),
            ).toBe(true);

            const capturedTextQueries: string[] = [];
            jest.spyOn(global, 'fetch').mockImplementation((input, init) => {
                const url = toUrlString(input);
                if (url.includes('places:searchText')) {
                    const body = parseRequestBody(init?.body);
                    const q =
                        typeof body.textQuery === 'string'
                            ? body.textQuery
                            : '';
                    capturedTextQueries.push(q);

                    if (q === 'Göreme') {
                        // First response returns only the town/locality "Göreme"
                        return Promise.resolve({
                            ok: true,
                            status: 200,
                            json: () =>
                                Promise.resolve({
                                    places: [
                                        {
                                            id: 'ChIJ_goreme_town',
                                            displayName: { text: 'Göreme' },
                                            location: {
                                                latitude: 38.6431,
                                                longitude: 34.8289,
                                            },
                                            types: ['locality', 'political'],
                                            primaryType: 'locality',
                                        },
                                    ],
                                }),
                        } as Response);
                    }

                    // Auto-expanded query "Göreme gezilecek yerler" returns actual POI + region
                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () =>
                            Promise.resolve({
                                places: [
                                    {
                                        id: 'ChIJ_goreme_town',
                                        displayName: { text: 'Göreme' },
                                        location: {
                                            latitude: 38.6431,
                                            longitude: 34.8289,
                                        },
                                        types: ['locality', 'political'],
                                    },
                                    {
                                        id: 'ChIJ_goreme_open_air',
                                        displayName: {
                                            text: 'Göreme Açık Hava Müzesi',
                                        },
                                        location: {
                                            latitude: 38.6406,
                                            longitude: 34.8453,
                                        },
                                        types: [
                                            'museum',
                                            'tourist_attraction',
                                            'point_of_interest',
                                        ],
                                        primaryType: 'museum',
                                        rating: 4.8,
                                        photos: [
                                            {
                                                name: 'places/ChIJ_goreme_open_air/photos/p1',
                                            },
                                        ],
                                    },
                                ],
                            }),
                    } as Response);
                }
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () =>
                        Promise.resolve({
                            photoUri:
                                'https://lh3.googleusercontent.com/places/goreme-open-air.jpg',
                        }),
                } as Response);
            });

            const results = await service.fetchAndUpsertFromGoogle({
                query: 'Göreme',
                lang: 'tr',
            });

            expect(capturedTextQueries).toEqual([
                'Göreme',
                'Göreme gezilecek yerler',
            ]);
            expect(results).toHaveLength(1);
            expect(results[0].google_place_id).toBe('ChIJ_goreme_open_air');
            expect(results[0].default_name).toBe('Göreme Açık Hava Müzesi');
        });

        it('deduplicates near-duplicate Google listings for the same landmark (e.g. Efes Antik Kenti vs Selçuk Efes ören yeri vs Efes Arkeolojik Alanı) keeping the highest-rated/most-reviewed entry', async () => {
            const apiKey = 'efes-dedup-key';
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(null),
                find: jest.fn().mockResolvedValue([]),
                create: jest.fn((entity: Partial<Place>) => ({
                    id: `id-${entity.google_place_id}`,
                    ...entity,
                })),
                save: jest.fn((entity: Partial<Place>) =>
                    Promise.resolve(entity),
                ),
            };

            jest.spyOn(global, 'fetch').mockImplementation((input) => {
                const url = toUrlString(input);
                if (url.includes('places:searchText')) {
                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () =>
                            Promise.resolve({
                                places: [
                                    {
                                        id: 'ChIJ_selcuk_efes_oren',
                                        displayName: {
                                            text: 'Selçuk Efes ören yeri',
                                        },
                                        location: {
                                            latitude: 37.9412,
                                            longitude: 27.3421,
                                        },
                                        types: [
                                            'historical_landmark',
                                            'tourist_attraction',
                                        ],
                                        rating: 4.8,
                                        userRatingCount: 121,
                                        photos: [
                                            {
                                                name: 'places/ChIJ_selcuk_efes_oren/photos/p1',
                                            },
                                        ],
                                        addressComponents: [
                                            {
                                                longText: 'Selçuk',
                                                types: [
                                                    'administrative_area_level_2',
                                                ],
                                            },
                                            {
                                                longText: 'İzmir',
                                                types: [
                                                    'administrative_area_level_1',
                                                ],
                                            },
                                            {
                                                shortText: 'TR',
                                                types: ['country'],
                                            },
                                        ],
                                    },
                                    {
                                        id: 'ChIJ_efes_antik_kenti',
                                        displayName: {
                                            text: 'Efes Antik Kenti',
                                        },
                                        location: {
                                            latitude: 37.9398,
                                            longitude: 27.3414,
                                        },
                                        types: [
                                            'historical_landmark',
                                            'tourist_attraction',
                                        ],
                                        rating: 4.8,
                                        userRatingCount: 41905,
                                        photos: [
                                            {
                                                name: 'places/ChIJ_efes_antik_kenti/photos/p1',
                                            },
                                        ],
                                        addressComponents: [
                                            {
                                                longText: 'Selçuk',
                                                types: [
                                                    'administrative_area_level_2',
                                                ],
                                            },
                                            {
                                                longText: 'İzmir',
                                                types: [
                                                    'administrative_area_level_1',
                                                ],
                                            },
                                            {
                                                shortText: 'TR',
                                                types: ['country'],
                                            },
                                        ],
                                    },
                                    {
                                        id: 'ChIJ_efes_arkeolojik_alani',
                                        displayName: {
                                            text: 'Efes Arkeolojik Alanı',
                                        },
                                        location: {
                                            latitude: 37.9435,
                                            longitude: 27.3455,
                                        },
                                        types: [
                                            'historical_landmark',
                                            'point_of_interest',
                                        ],
                                        rating: 4.9,
                                        userRatingCount: 15711,
                                        photos: [
                                            {
                                                name: 'places/ChIJ_efes_arkeolojik_alani/photos/p1',
                                            },
                                        ],
                                        addressComponents: [
                                            {
                                                longText: 'Selçuk',
                                                types: [
                                                    'administrative_area_level_2',
                                                ],
                                            },
                                            {
                                                longText: 'İzmir',
                                                types: [
                                                    'administrative_area_level_1',
                                                ],
                                            },
                                            {
                                                shortText: 'TR',
                                                types: ['country'],
                                            },
                                        ],
                                    },
                                ],
                            }),
                    } as Response);
                }
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () =>
                        Promise.resolve({
                            photoUri:
                                'https://lh3.googleusercontent.com/places/efes-antik-kenti.jpg',
                        }),
                } as Response);
            });

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { apiKey } }),
            );

            const results = await service.fetchAndUpsertFromGoogle({
                query: 'Efes Antik Kenti',
                lang: 'tr',
            });

            expect(results).toHaveLength(1);
            expect(results[0].google_place_id).toBe('ChIJ_efes_antik_kenti');
            expect(results[0].default_name).toBe('Efes Antik Kenti');
        });

        it('keeps findNearbyContextual 100% DB-only (can_fetch_from_google: false) and excludes near-duplicates of basePlace', async () => {
            const basePlace = makePlace({
                id: 'place-efes-main',
                google_place_id: 'ChIJ_efes_main',
                default_name: 'Efes Antik Kenti',
                city: 'İzmir',
                district: 'Selçuk',
                location: { type: 'Point', coordinates: [27.3414, 37.9398] },
            });
            const duplicatePlace = makePlace({
                id: 'place-efes-dup',
                google_place_id: 'ChIJ_efes_dup',
                default_name: 'Selçuk Efes ören yeri',
                city: 'İzmir',
                district: 'Selçuk',
                location: { type: 'Point', coordinates: [27.3421, 37.9412] },
            });
            const distinctPlace = makePlace({
                id: 'place-artemis',
                google_place_id: 'ChIJ_artemis',
                default_name: 'Artemis Tapınağı',
                city: 'İzmir',
                district: 'Selçuk',
                location: { type: 'Point', coordinates: [27.3639, 37.9497] },
            });

            const { qb } = createMockPlaceQueryBuilder([
                duplicatePlace,
                distinctPlace,
            ]);
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(basePlace),
                createQueryBuilder: jest.fn(() => qb),
            };

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService(),
            );

            const nearbyResult = await service.findNearbyContextual(
                'place-efes-main',
                { radius: 3000, limit: 15 },
            );

            expect(nearbyResult.can_fetch_from_google).toBe(false);
            expect(nearbyResult.count).toBe(1);
            expect(nearbyResult.items[0].id).toBe('place-artemis');
            expect(nearbyResult.items[0].default_name).toBe('Artemis Tapınağı');
        });

        it('enforces the 4-category concept whitelist and 3 gray-area rules (rejecting "White House Moda" clothing_store and retrying with tourist_attraction to fetch The White House)', async () => {
            const apiKey = 'whitelist-white-house-key';
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(null),
                find: jest.fn().mockResolvedValue([]),
                create: jest.fn((entity: Partial<Place>) => ({
                    id: `id-${entity.google_place_id}`,
                    ...entity,
                })),
                save: jest.fn((entity: Partial<Place>) =>
                    Promise.resolve(entity),
                ),
            };

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { apiKey } }),
            );

            // Commercial / retail exclusion ("White House Moda" in İzmir)
            expect(
                service.isVenuePlaceCandidate({
                    primaryType: 'clothing_store',
                    types: [
                        'clothing_store',
                        'wholesaler',
                        'store',
                        'point_of_interest',
                        'service',
                        'establishment',
                    ],
                }),
            ).toBe(false);

            // Gray Area #1: Shopping malls & bookstores require landmark tags; local markets are allowed directly
            expect(
                service.isVenuePlaceCandidate({
                    primaryType: 'shopping_mall',
                    types: ['shopping_mall', 'point_of_interest'],
                }),
            ).toBe(false);
            expect(
                service.isVenuePlaceCandidate({
                    primaryType: 'book_store',
                    types: ['book_store', 'store', 'point_of_interest'],
                }),
            ).toBe(false);
            expect(
                service.isVenuePlaceCandidate({
                    primaryType: 'shopping_mall',
                    types: [
                        'shopping_mall',
                        'tourist_attraction',
                        'historical_landmark',
                    ],
                }),
            ).toBe(true);
            expect(
                service.isVenuePlaceCandidate({
                    primaryType: 'market',
                    types: ['market', 'point_of_interest'],
                }),
            ).toBe(true);

            // Gray Area #2: Places of worship require landmark tag OR >= 50 reviews
            expect(
                service.isVenuePlaceCandidate({
                    primaryType: 'mosque',
                    types: ['mosque', 'place_of_worship'],
                    userRatingCount: 10,
                }),
            ).toBe(false);
            expect(
                service.isVenuePlaceCandidate({
                    primaryType: 'mosque',
                    types: ['mosque', 'place_of_worship'],
                    userRatingCount: 120,
                }),
            ).toBe(true);
            expect(
                service.isVenuePlaceCandidate({
                    primaryType: 'cathedral',
                    types: ['cathedral', 'tourist_attraction'],
                    userRatingCount: 15,
                }),
            ).toBe(true);

            // Gray Area #3: Stadium, Arena, and University are allowed
            expect(
                service.isVenuePlaceCandidate({
                    primaryType: 'stadium',
                    types: ['stadium', 'point_of_interest'],
                }),
            ).toBe(true);
            expect(
                service.isVenuePlaceCandidate({
                    primaryType: 'arena',
                    types: ['arena', 'event_venue'],
                }),
            ).toBe(true);
            expect(
                service.isVenuePlaceCandidate({
                    primaryType: 'university',
                    types: ['university', 'point_of_interest'],
                }),
            ).toBe(true);

            // End-to-end "White House" search: first call returns "White House Moda" (clothing_store),
            // which is rejected, triggering automatic tourist_attraction retry that returns The White House (US)
            const capturedBodies: Array<Record<string, unknown>> = [];
            jest.spyOn(global, 'fetch').mockImplementation((input, init) => {
                const url = toUrlString(input);
                if (url.includes('places:searchText')) {
                    const body = parseRequestBody(init?.body);
                    capturedBodies.push(body);

                    if (!body.includedType) {
                        return Promise.resolve({
                            ok: true,
                            status: 200,
                            json: () =>
                                Promise.resolve({
                                    places: [
                                        {
                                            id: 'ChIJ_white_house_moda_izmir',
                                            displayName: {
                                                text: 'White House Moda',
                                            },
                                            location: {
                                                latitude: 38.425,
                                                longitude: 27.136,
                                            },
                                            primaryType: 'clothing_store',
                                            types: [
                                                'clothing_store',
                                                'wholesaler',
                                                'store',
                                                'point_of_interest',
                                                'service',
                                                'establishment',
                                            ],
                                        },
                                    ],
                                }),
                        } as Response);
                    }

                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () =>
                            Promise.resolve({
                                places: [
                                    {
                                        id: 'ChIJ37HL3ry3t4kRv3YLbdhpWXE',
                                        displayName: {
                                            text: 'Beyaz Saray',
                                        },
                                        location: {
                                            latitude: 38.8977,
                                            longitude: -77.0365,
                                        },
                                        primaryType: 'government_office',
                                        types: [
                                            'historical_landmark',
                                            'tourist_attraction',
                                            'historical_place',
                                            'government_office',
                                            'point_of_interest',
                                            'establishment',
                                        ],
                                        rating: 4.7,
                                        userRatingCount: 98500,
                                        photos: [
                                            {
                                                name: 'places/ChIJ37HL3ry3t4kRv3YLbdhpWXE/photos/p1',
                                            },
                                        ],
                                        addressComponents: [
                                            {
                                                longText: 'Washington',
                                                types: ['locality'],
                                            },
                                            {
                                                shortText: 'US',
                                                types: ['country'],
                                            },
                                        ],
                                    },
                                ],
                            }),
                    } as Response);
                }
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () =>
                        Promise.resolve({
                            photoUri:
                                'https://lh3.googleusercontent.com/places/white-house.jpg',
                        }),
                } as Response);
            });

            const results = await service.fetchAndUpsertFromGoogle({
                query: 'White House',
                lang: 'tr',
            });

            expect(capturedBodies).toHaveLength(2);
            expect(capturedBodies[1]).toMatchObject({
                textQuery: 'White House',
                includedType: 'tourist_attraction',
            });
            expect(results).toHaveLength(1);
            expect(results[0].google_place_id).toBe(
                'ChIJ37HL3ry3t4kRv3YLbdhpWXE',
            );
            expect(results[0].default_name).toBe('Beyaz Saray');
            expect(results[0].name_translations).toEqual({
                tr: 'Beyaz Saray',
                alias: 'White House',
            });
            expect(results[0].country_code).toBe('US');
        });

        it('extracts Türkiye province as city (e.g. Muğla) and town as district (e.g. Fethiye) and syncs with GeographyService.ensureGeographyFromPlace', async () => {
            const apiKey = 'geo-sync-hook-key';
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(null),
                find: jest.fn().mockResolvedValue([]),
                create: jest.fn((entity: Partial<Place>) => ({
                    id: `id-${entity.google_place_id}`,
                    ...entity,
                })),
                save: jest.fn((entity: Partial<Place>) =>
                    Promise.resolve(entity),
                ),
            };
            const geographyService = {
                ensureGeographyFromPlace: jest
                    .fn()
                    .mockResolvedValue(undefined),
            };

            jest.spyOn(global, 'fetch').mockImplementation((input) => {
                const url = toUrlString(input);
                if (url.includes('places:searchText')) {
                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () =>
                            Promise.resolve({
                                places: [
                                    {
                                        id: 'ChIJ_kayakoy_fethiye',
                                        displayName: {
                                            text: 'Kayaköy Tarihi Hayalet Köy',
                                        },
                                        location: {
                                            latitude: 36.5744,
                                            longitude: 29.0889,
                                        },
                                        primaryType: 'historical_landmark',
                                        types: [
                                            'historical_landmark',
                                            'tourist_attraction',
                                        ],
                                        rating: 4.8,
                                        userRatingCount: 6400,
                                        photos: [
                                            {
                                                name: 'places/ChIJ_kayakoy_fethiye/photos/p1',
                                            },
                                        ],
                                        addressComponents: [
                                            {
                                                longText: 'Fethiye',
                                                types: ['locality'],
                                            },
                                            {
                                                longText: 'Fethiye',
                                                types: [
                                                    'administrative_area_level_2',
                                                ],
                                            },
                                            {
                                                longText: 'Muğla',
                                                types: [
                                                    'administrative_area_level_1',
                                                ],
                                            },
                                            {
                                                longText: 'Türkiye',
                                                shortText: 'TR',
                                                types: ['country'],
                                            },
                                        ],
                                    },
                                ],
                            }),
                    } as Response);
                }
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () =>
                        Promise.resolve({
                            photoUri:
                                'https://lh3.googleusercontent.com/places/kayakoy-fethiye.jpg',
                        }),
                } as Response);
            });

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { apiKey } }),
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                geographyService as never,
            );

            const results = await service.fetchAndUpsertFromGoogle({
                query: 'Kayaköy Fethiye',
                lang: 'tr',
            });

            expect(results).toHaveLength(1);
            expect(results[0].country_code).toBe('TR');
            expect(results[0].city).toBe('Muğla');
            expect(results[0].district).toBe('Fethiye');
            expect(
                geographyService.ensureGeographyFromPlace,
            ).toHaveBeenCalledWith(
                expect.objectContaining({
                    country_code: 'TR',
                    country_name: 'Türkiye',
                    city: 'Muğla',
                    district: 'Fethiye',
                    lang: 'tr',
                }),
            );
        });

        it('strictly excludes places without at least 1 photo from searchPlaces, getPersonalizedPlacesFeed, findNearbyContextual, and fetchAndUpsertFromGoogle (never persisting photoless Google candidates)', async () => {
            const placeWithPhoto = makePlace({
                id: 'place-with-photo',
                default_name: 'Fotoğraflı Koy',
                photo_urls: ['https://cdn.example.com/koy.jpg'],
                media_gallery: [],
            });
            const photolessPlace = makePlace({
                id: 'place-without-photo',
                default_name: 'Fotoğrafsız Nokta',
                photo_urls: [],
                media_gallery: [],
            });

            const { qb, andWhereCalls } = createMockPlaceQueryBuilder([
                placeWithPhoto,
                photolessPlace,
            ]);
            const createMock = jest.fn((entity: Partial<Place>) => ({
                id: `id-${entity.google_place_id}`,
                ...entity,
            }));
            const saveMock = jest.fn((entity: Partial<Place>) =>
                Promise.resolve(entity),
            );

            const placeRepo = {
                createQueryBuilder: jest.fn(() => qb),
                findOne: jest.fn().mockResolvedValue(placeWithPhoto),
                find: jest.fn().mockResolvedValue([]),
                create: createMock,
                save: saveMock,
            };

            const service = new PlacesService(
                placeRepo as never,
                new ConfigService({
                    googlePlaces: { apiKey: 'photo-filter-key' },
                }),
            );

            const searchRes = await service.searchPlaces({
                search_mode: 'GLOBAL',
                q: 'Koy',
            });
            expect(
                andWhereCalls.some((c) =>
                    c.clause.includes(
                        'jsonb_array_length(COALESCE(place.photo_urls',
                    ),
                ),
            ).toBe(true);
            expect(searchRes.items.map((i) => i.id)).toEqual([
                'place-with-photo',
            ]);
            expect(searchRes.count).toBe(1);
            expect(searchRes.total_count).toBe(1);

            const feedRes = await service.getPersonalizedPlacesFeed({
                page: 1,
                limit: 10,
            });
            expect(feedRes.items.map((i) => i.id)).toEqual([
                'place-with-photo',
            ]);
            expect(feedRes.count).toBe(1);

            const nearbyRes = await service.findNearbyContextual(
                'place-with-photo',
                { radius: 3000, limit: 15 },
            );
            // placeWithPhoto has the same name/coords as basePlace so it's deduped, and photolessPlace is filtered out by hasPlacePhoto
            expect(nearbyRes.items).toEqual([]);

            jest.spyOn(global, 'fetch').mockImplementation((input) => {
                const url = toUrlString(input);
                if (url.includes('places:searchText')) {
                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () =>
                            Promise.resolve({
                                places: [
                                    {
                                        id: 'ChIJ_photoless_1',
                                        displayName: {
                                            text: 'Fotoğrafsız Müze',
                                        },
                                        location: {
                                            latitude: 38.42,
                                            longitude: 27.13,
                                        },
                                        primaryType: 'museum',
                                        types: ['museum', 'tourist_attraction'],
                                        photos: [],
                                    },
                                    {
                                        id: 'ChIJ_broken_photo_2',
                                        displayName: {
                                            text: 'Bozuk Fotoğraflı Müze',
                                        },
                                        location: {
                                            latitude: 38.45,
                                            longitude: 27.16,
                                        },
                                        primaryType: 'museum',
                                        types: ['museum', 'tourist_attraction'],
                                        photos: [
                                            {
                                                name: 'places/ChIJ_broken_photo_2/photos/broken',
                                            },
                                        ],
                                    },
                                    {
                                        id: 'ChIJ_valid_photo_3',
                                        displayName: {
                                            text: 'Geçerli Fotoğraflı Müze',
                                        },
                                        location: {
                                            latitude: 38.48,
                                            longitude: 27.19,
                                        },
                                        primaryType: 'museum',
                                        types: ['museum', 'tourist_attraction'],
                                        photos: [
                                            {
                                                name: 'places/ChIJ_valid_photo_3/photos/ok',
                                            },
                                        ],
                                    },
                                ],
                            }),
                    } as Response);
                }
                if (url.includes('ChIJ_broken_photo_2')) {
                    return Promise.resolve({
                        ok: false,
                        status: 404,
                        json: () => Promise.resolve({}),
                    } as Response);
                }
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () =>
                        Promise.resolve({
                            photoUri:
                                'https://lh3.googleusercontent.com/places/valid-museum.jpg',
                        }),
                } as Response);
            });

            placeRepo.findOne.mockResolvedValue(null);
            const googleResults = await service.fetchAndUpsertFromGoogle({
                query: 'Müze',
                lang: 'tr',
            });

            expect(googleResults).toHaveLength(1);
            expect(googleResults[0].google_place_id).toBe('ChIJ_valid_photo_3');
            expect(createMock).toHaveBeenCalledTimes(1);
            expect(saveMock).toHaveBeenCalledTimes(1);
        });
    });
});
