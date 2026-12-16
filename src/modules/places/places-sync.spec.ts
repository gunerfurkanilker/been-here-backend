import 'reflect-metadata';
import { Global, Module, NotFoundException } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource } from 'typeorm';
import { PlaceStatus, RouteStatus, SubscriptionTier } from '../../common/enums';
import { GeographyService } from '../geography/geography.service';
import { RouteStop } from '../routes/entities/route-stop.entity';
import { RouteStats } from '../routes/entities/route-stats.entity';
import { Route } from '../routes/entities/route.entity';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { PlacesFeedQueryDto, SearchPlacesQueryDto } from './dto/places.dto';
import { PlaceListItem } from './entities/place-list-item.entity';
import { PlaceList } from './entities/place-list.entity';
import { Place } from './entities/place.entity';
import { PlaceEnrichmentMapper } from './mappers/place-enrichment.mapper';
import { PlaceListsController } from './place-lists.controller';
import { PlacesController } from './places.controller';
import { PlacesModule } from './places.module';
import { PlacesService } from './places.service';
import { PlaceCandidatePolicy } from './policies/place-candidate.policy';
import { PlaceAiOverviewService } from './services/place-ai-overview.service';
import { PlaceListsService } from './services/place-lists.service';
import { PlaceRelationsService } from './services/place-relations.service';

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
        default_name: 'Amintas Kaya Mezarları',
        name_translations: { tr: 'Amintas Kaya Mezarları' },
        location: { type: 'Point', coordinates: [29.1183, 36.6194] },
        country_code: 'TR',
        city: 'Fethiye',
        district: 'Muğla',
        ui_category: 'DESTINATION',
        short_summary:
            'Likya dönemi anıt mezarları ve panoramik körfez manzarası.',
        category_label: 'Tarihi & Manzara',
        average_rating: 4.9,
        verified_visit_count: 184,
        estimated_duration_minutes: 90,
        photo_urls: ['https://cdn.example.com/amintas-1.jpg'],
        media_gallery: [
            {
                url: 'https://cdn.example.com/amintas-1.jpg',
                author_username: 'selin_yolda',
                author_display_name: 'Selin Kaya',
            },
        ],
        community_vibes: { 'Gün Batımı': 32 },
        community_warnings: {},
        verified_hype_score: 210,
        status: PlaceStatus.ACTIVE,
        opening_hours: null,
        ai_overview_translations: {},
        created_at: new Date(),
        updated_at: new Date(),
        ...overrides,
    };
}

describe('Places Module — Mobile PlaceDiscoveryItem & UserFavoritePlaceList Sync', () => {
    describe('enrichPlaceDiscoveryFields & resolveCategoryLabel', () => {
        let enrichmentMapper: PlaceEnrichmentMapper;

        beforeEach(() => {
            enrichmentMapper = new PlaceEnrichmentMapper();
        });

        it('enriches continent, country_name, numeric rating/visit count, photo_urls fallback, photo_authors, distance_km and related_route_ids', () => {
            const placeFromDb = makePlace({
                id: 'place-jp-kyoto',
                country_code: 'JP',
                category_label: 'Tapınak & Kültür',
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

            const enriched = enrichmentMapper.enrichPlaceDiscoveryFields(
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
                ui_category: 'STAY',
                photo_urls: ['https://cdn.example.com/stay.jpg'],
                media_gallery: [],
            });

            const enrichedStay =
                enrichmentMapper.enrichPlaceDiscoveryFields(stayPlace);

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
                enrichmentMapper.resolveCategoryLabel({
                    category_label: null,
                    ui_category: 'ACTIVITY',
                }),
            ).toBe('Aktivite & Deneyim');
        });
    });

    describe('getRelatedPublishedRouteIdsMap', () => {
        it('returns empty map safely when route repositories are absent', async () => {
            const serviceWithoutRoutes = new PlaceRelationsService(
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

            const service = new PlaceRelationsService(
                {} as never,
                new ConfigService(),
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

    describe('getPlaceRelatedRoutes', () => {
        it('left-joins RouteStats and orders by route_stats.fork_count and route_stats.swipe_right_count DESC NULLS LAST', async () => {
            const leftJoinCalls: Array<{
                entity: unknown;
                alias: string;
                condition: string;
            }> = [];
            const orderByCalls: Array<{
                sort: string;
                order?: string;
                nulls?: string;
            }> = [];

            interface MockRelatedRouteQueryBuilder {
                innerJoin: jest.Mock<
                    MockRelatedRouteQueryBuilder,
                    [unknown, string, string]
                >;
                leftJoin: jest.Mock<
                    MockRelatedRouteQueryBuilder,
                    [unknown, string, string]
                >;
                addSelect: jest.Mock<MockRelatedRouteQueryBuilder, [string[]]>;
                where: jest.Mock<
                    MockRelatedRouteQueryBuilder,
                    [string, Record<string, unknown>?]
                >;
                andWhere: jest.Mock<
                    MockRelatedRouteQueryBuilder,
                    [string, Record<string, unknown>?]
                >;
                orderBy: jest.Mock<
                    MockRelatedRouteQueryBuilder,
                    [string, string?]
                >;
                addOrderBy: jest.Mock<
                    MockRelatedRouteQueryBuilder,
                    [string, string?, string?]
                >;
                skip: jest.Mock<MockRelatedRouteQueryBuilder, [number]>;
                take: jest.Mock<MockRelatedRouteQueryBuilder, [number]>;
                getMany: jest.Mock<Promise<Partial<Route>[]>, []>;
            }

            const qb: MockRelatedRouteQueryBuilder = {
                innerJoin: jest.fn(() => qb),
                leftJoin: jest.fn(
                    (entity: unknown, alias: string, condition: string) => {
                        leftJoinCalls.push({ entity, alias, condition });
                        return qb;
                    },
                ),
                addSelect: jest.fn(() => qb),
                where: jest.fn(() => qb),
                andWhere: jest.fn(() => qb),
                orderBy: jest.fn((sort: string, order?: string) => {
                    orderByCalls.push({ sort, order });
                    return qb;
                }),
                addOrderBy: jest.fn(
                    (sort: string, order?: string, nulls?: string) => {
                        orderByCalls.push({ sort, order, nulls });
                        return qb;
                    },
                ),
                skip: jest.fn(() => qb),
                take: jest.fn(() => qb),
                getMany: jest
                    .fn<Promise<Partial<Route>[]>, []>()
                    .mockResolvedValue([
                        {
                            id: 'r-pub-1',
                            status: RouteStatus.PUBLISHED,
                        },
                    ]),
            };

            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(makePlace({ id: 'p1' })),
                find: jest
                    .fn()
                    .mockResolvedValue([
                        makePlace({ id: 'p1', default_name: 'Amintas' }),
                    ]),
            };
            const routeRepo = {
                createQueryBuilder: jest.fn(() => qb),
            };
            const routeStopRepo = {
                find: jest
                    .fn()
                    .mockResolvedValue([
                        { place_id: 'p1', route_id: 'r-pub-1', order_index: 0 },
                    ]),
            };

            const service = new PlaceRelationsService(
                placeRepo as never,
                new ConfigService(),
                routeRepo as never,
                routeStopRepo as never,
            );

            const res = await service.getPlaceRelatedRoutes('p1', {
                page: 1,
                limit: 10,
            });

            expect(res.count).toBe(1);
            expect(leftJoinCalls).toEqual([
                {
                    entity: RouteStats,
                    alias: 'route_stats',
                    condition: 'route_stats.route_id = route.id',
                },
            ]);
            expect(qb.addSelect).toHaveBeenCalledWith([
                'route_stats.fork_count',
                'route_stats.swipe_right_count',
            ]);
            expect(orderByCalls).toEqual([
                { sort: 'route.is_boosted', order: 'DESC' },
                {
                    sort: 'route_stats.fork_count',
                    order: 'DESC',
                    nulls: 'NULLS LAST',
                },
                {
                    sort: 'route_stats.swipe_right_count',
                    order: 'DESC',
                    nulls: 'NULLS LAST',
                },
                { sort: 'route.created_at', order: 'DESC' },
            ]);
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

            const service = new PlaceListsService(
                {} as never,
                {
                    find: jest.fn().mockResolvedValue(lists),
                } as never,
                {
                    find: placeListItemFindMock,
                } as never,
                new UsersService({} as never),
                new ConfigService(),
                new PlaceEnrichmentMapper(),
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy();
            const configService = new ConfigService();
            const placeRelationsService = new PlaceRelationsService(
                placeRepo as never,
                configService,
                routeRepo as never,
                routeStopRepo as never,
            );
            const placeListsService = new PlaceListsService(
                placeRepo as never,
                undefined as never,
                placeListItemRepo as never,
                undefined as never,
                configService,
                enrichmentMapper,
                placeRelationsService,
            );
            const service = new PlacesService(
                placeRepo as never,
                configService,
                enrichmentMapper,
                candidatePolicy,
                placeRelationsService,
                placeListsService,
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy();
            const service = new PlacesService(
                placeRepo as never,
                new ConfigService(),
                enrichmentMapper,
                candidatePolicy,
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

            const detail = await service.findById('place-it-bellagio');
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy();
            const service = new PlacesService(
                placeRepo as never,
                new ConfigService(),
                enrichmentMapper,
                candidatePolicy,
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

    describe('estimated_duration_minutes — category defaults', () => {
        it('resolves category-based default estimated_duration_minutes and respects explicit values', () => {
            const enrichmentMapper = new PlaceEnrichmentMapper();

            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    ui_category: 'FOOD',
                }),
            ).toBe(60);

            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    ui_category: 'ACCOMMODATION',
                }),
            ).toBe(60);

            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    ui_category: 'STAY',
                }),
            ).toBe(60);

            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    ui_category: 'ACTIVITY',
                }),
            ).toBe(120);

            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    ui_category: 'DESTINATION',
                }),
            ).toBe(90);

            // Açıkça verilen süre korunur
            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    estimated_duration_minutes: 45,
                    ui_category: 'DESTINATION',
                }),
            ).toBe(45);
        });
    });

    describe('getPlaceGallery (kart arka yüzü kapak galerisi)', () => {
        it('kayıtlı fotoğrafları döner, dış servise istek atmaz', async () => {
            const place = makePlace({
                photo_urls: ['https://upload.wikimedia.org/a.jpg'],
                media_gallery: [
                    {
                        url: 'https://upload.wikimedia.org/a.jpg',
                        provider: 'wikimedia_commons',
                        license: 'CC BY-SA 4.0',
                    },
                ],
            });
            const fetchSpy = jest.spyOn(global, 'fetch');
            const enrichmentMapper = new PlaceEnrichmentMapper();
            const service = new PlacesService(
                { findOne: jest.fn().mockResolvedValue(place) } as never,
                new ConfigService(),
                enrichmentMapper,
                new PlaceCandidatePolicy(),
            );

            await expect(service.getPlaceGallery(place.id)).resolves.toEqual({
                photo_urls: place.photo_urls,
                media_gallery: place.media_gallery,
            });
            expect(fetchSpy).not.toHaveBeenCalled();
            fetchSpy.mockRestore();
        });

        it('mekan yoksa NotFoundException fırlatır', async () => {
            const service = new PlacesService(
                { findOne: jest.fn().mockResolvedValue(null) } as never,
                new ConfigService(),
                new PlaceEnrichmentMapper(),
                new PlaceCandidatePolicy(),
            );
            await expect(service.getPlaceGallery('yok')).rejects.toBeInstanceOf(
                NotFoundException,
            );
        });
    });

    describe('getPlaceAiOverview — Gemini Interactions API (@google/genai) + DB Cache + In-Flight Lock', () => {
        class TestablePlaceAiOverviewService extends PlaceAiOverviewService {
            public invokeGeminiMock = jest.fn<
                Promise<{ output_text?: string | null; steps?: unknown[] }>,
                [{ apiKey: string; model: string; prompt: string }]
            >();

            protected override invokeGeminiAiOverview(params: {
                apiKey: string;
                model: string;
                prompt: string;
            }): Promise<{ output_text?: string | null; steps?: unknown[] }> {
                return this.invokeGeminiMock(params);
            }
        }

        it('throws NotFoundException when place does not exist', async () => {
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(null),
                save: jest.fn(),
            };
            const service = new TestablePlaceAiOverviewService(
                placeRepo as never,
                new ConfigService({
                    placeOverview: { provider: 'gemini' },
                    gemini: {
                        apiKey: 'gemini-test-key',
                        model: 'gemini-3.5-flash-lite',
                    },
                }),
                new PlaceEnrichmentMapper(),
            );

            await expect(
                service.getPlaceAiOverview('non-existent-id', 'tr'),
            ).rejects.toThrow(NotFoundException);
            expect(service.invokeGeminiMock).not.toHaveBeenCalled();
        });

        it('returns cached: true without calling Gemini when ai_overview_translations[lang] is already cached in DB', async () => {
            const cachedEntry = {
                summary:
                    'Neue Burg, Viyana Hofburg Sarayı kompleksinin 19. yüzyıl sonunda inşa edilen anıtsal kanadıdır.',
                section_title: "Viyana'daki Neue Burg",
                bullets: [
                    {
                        title: 'Tarih ve Mimari',
                        text: 'İmparator Franz Joseph döneminde Neo-Barok üslupla inşa edilmiştir.',
                    },
                    {
                        title: 'Bugünkü Kullanımı',
                        text: 'Dünya Müzesi, Efes Müzesi ve Avusturya Ulusal Kütüphanesi bölümlerine ev sahipliği yapar.',
                    },
                ],
                sources: [
                    {
                        title: 'Visiting Vienna',
                        url: 'https://www.visitingvienna.com/sights/hofburg/neue-burg/',
                    },
                ],
                model: 'gemini-3.5-flash-lite',
                generated_at: '2026-12-05T10:00:00.000Z',
            };

            const cachedPlace = makePlace({
                id: 'place-at-neue-burg',
                default_name: 'Neue Burg',
                country_code: 'AT',
                city: 'Viyana',
                ai_overview_translations: { tr: cachedEntry },
            });

            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(cachedPlace),
                save: jest.fn(),
            };

            const service = new TestablePlaceAiOverviewService(
                placeRepo as never,
                new ConfigService({ placeOverview: { provider: 'gemini' } }),
                new PlaceEnrichmentMapper(),
            );

            const result = await service.getPlaceAiOverview(
                'place-at-neue-burg',
                'TR',
            );

            expect(result).toEqual({
                place_id: 'place-at-neue-burg',
                lang: 'tr',
                available: true,
                cached: true,
                model: 'gemini-3.5-flash-lite',
                summary: cachedEntry.summary,
                section_title: "Viyana'daki Neue Burg",
                bullets: cachedEntry.bullets,
                sources: cachedEntry.sources,
                generated_at: '2026-12-05T10:00:00.000Z',
            });
            expect(service.invokeGeminiMock).not.toHaveBeenCalled();
            expect(placeRepo.save).not.toHaveBeenCalled();
        });

        it('returns available: false with reason NO_API_KEY without throwing 500 when GEMINI_API_KEY is missing', async () => {
            const place = makePlace({
                id: 'place-no-key',
                ai_overview_translations: {},
            });
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(place),
                save: jest.fn(),
            };

            const service = new TestablePlaceAiOverviewService(
                placeRepo as never,
                new ConfigService({
                    placeOverview: { provider: 'gemini' },
                    gemini: { apiKey: '' },
                }),
                new PlaceEnrichmentMapper(),
            );

            const result = await service.getPlaceAiOverview(
                'place-no-key',
                'tr',
            );

            expect(result).toEqual({
                place_id: 'place-no-key',
                lang: 'tr',
                available: false,
                cached: false,
                model: null,
                summary: null,
                section_title: null,
                bullets: [],
                sources: [],
                generated_at: null,
                reason: 'NO_API_KEY',
            });
            expect(service.invokeGeminiMock).not.toHaveBeenCalled();
            expect(placeRepo.save).not.toHaveBeenCalled();
        });

        it('parses Gemini Interactions output & grounding sources (max 4 deduplicated), saves to DB, omits raw_google_payload from prompt, and serves 2nd call from cache', async () => {
            let storedPlace = makePlace({
                id: 'place-at-neue-burg-live',
                default_name: 'Neue Burg',
                name_translations: { tr: 'Neue Burg', en: 'Neue Burg' },
                country_code: 'AT',
                city: 'Viyana',
                ui_category: 'DESTINATION',
                category_label: 'Tarihi & Müze',
                osm_tags: { note: 'DO_NOT_SEND_TO_GEMINI_12345' },
                ai_overview_translations: {},
            });

            const placeRepo = {
                findOne: jest.fn(() => Promise.resolve(storedPlace)),
                save: jest.fn((entity: Place) => {
                    storedPlace = {
                        ...entity,
                        ai_overview_translations: {
                            ...(entity.ai_overview_translations || {}),
                        },
                    };
                    return Promise.resolve(storedPlace);
                }),
            };

            const service = new TestablePlaceAiOverviewService(
                placeRepo as never,
                new ConfigService({
                    placeOverview: { provider: 'gemini' },
                    gemini: {
                        apiKey: 'gemini-live-key',
                        model: 'gemini-3.5-flash-lite',
                    },
                }),
                new PlaceEnrichmentMapper(),
            );

            service.invokeGeminiMock.mockResolvedValue({
                output_text: [
                    '```json',
                    JSON.stringify({
                        summary:
                            'Neue Burg, Hofburg İmparatorluk Sarayı’nın Heldenplatz’a bakan görkemli güneydoğu kanadıdır.',
                        section_title: "Viyana'daki Neue Burg",
                        bullets: [
                            {
                                title: 'Tarih ve Mimari',
                                text: '1881-1913 yılları arasında Gottfried Semper ve Karl von Hasenauer tasarımıyla inşa edilmiştir.',
                            },
                            {
                                title: 'Bugünkü Kullanımı',
                                text: 'Weltmuseum Wien, Efes Müzesi ve Tarihi Müzik Aletleri Koleksiyonu burada yer alır.',
                            },
                        ],
                    }),
                    '```',
                ].join('\n'),
                steps: [
                    {
                        type: 'model_output',
                        content: [
                            {
                                type: 'text',
                                text: '...',
                                annotations: [
                                    {
                                        type: 'url_citation',
                                        title: 'Visiting Vienna',
                                        url: 'https://www.visitingvienna.com/sights/hofburg/neue-burg/',
                                    },
                                    {
                                        type: 'url_citation',
                                        title: 'Duplicate Link',
                                        url: 'https://www.visitingvienna.com/sights/hofburg/neue-burg/',
                                    },
                                    {
                                        type: 'url_citation',
                                        title: 'Kunsthistorisches Museum',
                                        url: 'https://www.khm.at/en/visit/collections/ephesos-museum/',
                                    },
                                ],
                            },
                        ],
                    },
                    {
                        type: 'google_search_result',
                        result: [
                            {
                                title: 'Weltmuseum Wien',
                                url: 'https://www.weltmuseumwien.at/en/',
                            },
                            {
                                title: '',
                                uri: 'https://www.wien.info/en/sightseeing/sights/imperial/hofburg-vienna',
                            },
                            {
                                title: 'Fifth Source Ignored',
                                url: 'https://example.com/fifth-source',
                            },
                        ],
                    },
                ],
            });

            // 1. çağrı: Gemini'den üretir ve DB'ye kaydeder
            const firstRes = await service.getPlaceAiOverview(
                'place-at-neue-burg-live',
                'tr',
            );

            expect(service.invokeGeminiMock).toHaveBeenCalledTimes(1);
            const sentParams = service.invokeGeminiMock.mock.calls[0][0];
            expect(sentParams.model).toBe('gemini-3.5-flash-lite');
            expect(sentParams.apiKey).toBe('gemini-live-key');
            expect(sentParams.prompt).toContain('Neue Burg');
            expect(sentParams.prompt).toContain('Viyana');
            expect(sentParams.prompt).not.toContain(
                'DO_NOT_SEND_TO_GEMINI_12345',
            );

            expect(firstRes.available).toBe(true);
            expect(firstRes.cached).toBe(false);
            expect(firstRes.place_id).toBe('place-at-neue-burg-live');
            expect(firstRes.lang).toBe('tr');
            expect(firstRes.model).toBe('gemini-3.5-flash-lite');
            expect(firstRes.section_title).toBe("Viyana'daki Neue Burg");
            expect(firstRes.bullets).toHaveLength(2);
            expect(firstRes.sources).toEqual([
                {
                    title: 'Visiting Vienna',
                    url: 'https://www.visitingvienna.com/sights/hofburg/neue-burg/',
                },
                {
                    title: 'Kunsthistorisches Museum',
                    url: 'https://www.khm.at/en/visit/collections/ephesos-museum/',
                },
                {
                    title: 'Weltmuseum Wien',
                    url: 'https://www.weltmuseumwien.at/en/',
                },
                {
                    title: 'wien.info',
                    url: 'https://www.wien.info/en/sightseeing/sights/imperial/hofburg-vienna',
                },
            ]);
            expect(placeRepo.save).toHaveBeenCalledTimes(1);
            expect(storedPlace.ai_overview_translations.tr).toBeDefined();

            // 2. çağrı: DB önbelleğinden cached: true dönmeli, Gemini tekrar çağrılmamalı
            const secondRes = await service.getPlaceAiOverview(
                'place-at-neue-burg-live',
                'tr',
            );
            expect(service.invokeGeminiMock).toHaveBeenCalledTimes(1);
            expect(secondRes.available).toBe(true);
            expect(secondRes.cached).toBe(true);
            expect(secondRes.summary).toBe(firstRes.summary);
            expect(secondRes.sources).toEqual(firstRes.sources);
        });

        it('deduplicates concurrent requests for the same place and language via in-flight lock so Gemini is invoked once', async () => {
            const place = makePlace({
                id: 'place-concurrent-ai',
                default_name: 'Galata Kulesi',
                city: 'İstanbul',
                ai_overview_translations: {},
            });
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(place),
                save: jest.fn((entity: Place) => Promise.resolve(entity)),
            };

            const service = new TestablePlaceAiOverviewService(
                placeRepo as never,
                new ConfigService({
                    placeOverview: { provider: 'gemini' },
                    gemini: {
                        apiKey: 'gemini-lock-key',
                        model: 'gemini-3.5-flash-lite',
                    },
                }),
                new PlaceEnrichmentMapper(),
            );

            service.invokeGeminiMock.mockImplementation(
                () =>
                    new Promise((resolve) => {
                        setTimeout(() => {
                            resolve({
                                output_text: JSON.stringify({
                                    summary:
                                        "Galata Kulesi, İstanbul Beyoğlu'nda 14. yüzyılda Cenevizliler tarafından inşa edilen tarihi kuledir.",
                                    section_title:
                                        "İstanbul'daki Galata Kulesi",
                                    bullets: [
                                        {
                                            title: 'Tarih ve Mimari',
                                            text: '1348 yılında gözetleme kulesi olarak yapılmıştır.',
                                        },
                                        {
                                            title: 'Öne Çıkanlar',
                                            text: '360 derece Haliç ve Boğaz panoraması sunar.',
                                        },
                                    ],
                                }),
                                steps: [],
                            });
                        }, 25);
                    }),
            );

            const [res1, res2] = await Promise.all([
                service.getPlaceAiOverview('place-concurrent-ai', 'tr'),
                service.getPlaceAiOverview('place-concurrent-ai', 'tr'),
            ]);

            expect(service.invokeGeminiMock).toHaveBeenCalledTimes(1);
            expect(placeRepo.save).toHaveBeenCalledTimes(1);
            expect(res1.available).toBe(true);
            expect(res2.available).toBe(true);
            expect(res1.section_title).toBe("İstanbul'daki Galata Kulesi");
            expect(res2.section_title).toBe("İstanbul'daki Galata Kulesi");
        });

        it('returns available: false with reason GENERATION_FAILED without throwing 500 when Gemini errors or returns unparseable output', async () => {
            const place = makePlace({
                id: 'place-gemini-error',
                ai_overview_translations: {},
            });
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(place),
                save: jest.fn(),
            };

            const service = new TestablePlaceAiOverviewService(
                placeRepo as never,
                new ConfigService({
                    placeOverview: { provider: 'gemini' },
                    gemini: {
                        apiKey: 'gemini-err-key',
                        model: 'gemini-3.5-flash-lite',
                    },
                }),
                new PlaceEnrichmentMapper(),
            );

            // 1. SDK error (örn. 429 rate limit)
            service.invokeGeminiMock.mockRejectedValueOnce(
                Object.assign(new Error('429 Too Many Requests'), {
                    status: 429,
                }),
            );

            const errRes = await service.getPlaceAiOverview(
                'place-gemini-error',
                'tr',
            );
            expect(errRes).toEqual({
                place_id: 'place-gemini-error',
                lang: 'tr',
                available: false,
                cached: false,
                model: null,
                summary: null,
                section_title: null,
                bullets: [],
                sources: [],
                generated_at: null,
                reason: 'GENERATION_FAILED',
            });
            expect(placeRepo.save).not.toHaveBeenCalled();

            // 2. Geçersiz / JSON olmayan çıktı
            service.invokeGeminiMock.mockResolvedValueOnce({
                output_text: 'Not a valid JSON overview',
                steps: [],
            });

            const badJsonRes = await service.getPlaceAiOverview(
                'place-gemini-error',
                'tr',
            );
            expect(badJsonRes.available).toBe(false);
            expect(badJsonRes.reason).toBe('GENERATION_FAILED');
            expect(placeRepo.save).not.toHaveBeenCalled();
        });
    });

    describe('PlacesModule — NestJS DI & Acyclic Module Wiring', () => {
        it('compiles PlacesModule with zero circular/missing dependencies and registers PlaceListsController before PlacesController', async () => {
            const mockRepo = {
                find: jest.fn(),
                findOne: jest.fn(),
                save: jest.fn(),
                create: jest.fn(),
                count: jest.fn(),
                delete: jest.fn(),
                query: jest.fn(),
                createQueryBuilder: jest.fn(),
            };
            const mockDataSource = {
                options: { type: 'postgres' },
                entityMetadatas: [],
                getRepository: jest.fn(() => mockRepo),
                getTreeRepository: jest.fn(() => mockRepo),
                getMongoRepository: jest.fn(() => mockRepo),
                manager: { getRepository: jest.fn(() => mockRepo) },
            };
            @Global()
            @Module({
                providers: [{ provide: DataSource, useValue: mockDataSource }],
                exports: [DataSource],
            })
            class MockDataSourceModule {}

            const moduleRef = await Test.createTestingModule({
                imports: [
                    ConfigModule.forRoot({ isGlobal: true }),
                    MockDataSourceModule,
                    PlacesModule,
                ],
            })
                .overrideProvider(getRepositoryToken(Place))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(PlaceList))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(PlaceListItem))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(Route))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(RouteStop))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(RouteStats))
                .useValue(mockRepo)
                .overrideProvider(UsersService)
                .useValue({ isPremiumActive: jest.fn(() => false) })
                .overrideProvider(GeographyService)
                .useValue({ ensureGeographyFromPlace: jest.fn() })
                .overrideProvider(ConfigService)
                .useValue(new ConfigService())
                .compile();

            expect(moduleRef.get(PlaceListsController)).toBeInstanceOf(
                PlaceListsController,
            );
            expect(moduleRef.get(PlacesController)).toBeInstanceOf(
                PlacesController,
            );
            expect(moduleRef.get(PlacesService)).toBeInstanceOf(PlacesService);
            expect(moduleRef.get(PlaceEnrichmentMapper)).toBeInstanceOf(
                PlaceEnrichmentMapper,
            );
            expect(moduleRef.get(PlaceCandidatePolicy)).toBeInstanceOf(
                PlaceCandidatePolicy,
            );
            expect(moduleRef.get(PlaceRelationsService)).toBeInstanceOf(
                PlaceRelationsService,
            );
            expect(moduleRef.get(PlaceListsService)).toBeInstanceOf(
                PlaceListsService,
            );
            expect(moduleRef.get(PlaceAiOverviewService)).toBeInstanceOf(
                PlaceAiOverviewService,
            );

            // PlaceListsController must be registered BEFORE PlacesController so /places/lists/* beats /places/:id
            const registeredControllers = Reflect.getMetadata(
                'controllers',
                PlacesModule,
            ) as Array<unknown>;
            expect(registeredControllers).toEqual([
                PlaceListsController,
                PlacesController,
            ]);
            expect(
                Reflect.getMetadata(PATH_METADATA, PlaceListsController),
            ).toBe('places/lists');
            expect(Reflect.getMetadata(PATH_METADATA, PlacesController)).toBe(
                'places',
            );

            await moduleRef.close();
        });
    });
});
