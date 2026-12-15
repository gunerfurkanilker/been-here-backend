import 'reflect-metadata';
import {
    BadRequestException,
    Global,
    Module,
    NotFoundException,
} from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { PATH_METADATA } from '@nestjs/common/constants';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource } from 'typeorm';
import { PlaceStatus, RouteStatus, SubscriptionTier } from '../../common/enums';
import {
    APPROVED_CURATED_GOOGLE_TYPES_ARRAY,
    EXCLUDED_NON_CURATED_GOOGLE_TYPES_ARRAY,
    HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES_ARRAY,
    HIGH_VALUE_LANDMARK_TYPES_ARRAY,
} from '../../common/constants/place-types.constants';
import { GeographyService } from '../geography/geography.service';
import { RouteStop } from '../routes/entities/route-stop.entity';
import { RouteStats } from '../routes/entities/route-stats.entity';
import { Route } from '../routes/entities/route.entity';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { PLACE_REFRESH_QUEUE } from './constants/places.constants';
import { PlacesFeedQueryDto, SearchPlacesQueryDto } from './dto/places.dto';
import { PlaceListItem } from './entities/place-list-item.entity';
import { PlaceList } from './entities/place-list.entity';
import { Place } from './entities/place.entity';
import { PlaceEnrichmentMapper } from './mappers/place-enrichment.mapper';
import { PlaceListsController } from './place-lists.controller';
import { PlaceRefreshProcessor } from './place-refresh.processor';
import { PlacesController } from './places.controller';
import { PlacesModule } from './places.module';
import { PlacesService } from './places.service';
import { PlaceCandidatePolicy } from './policies/place-candidate.policy';
import { PlaceAiOverviewService } from './services/place-ai-overview.service';
import { PlaceAutoSeedService } from './services/place-auto-seed.service';
import { PlaceGoogleSyncService } from './services/place-google-sync.service';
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
        estimated_duration_minutes: 90,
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
        ai_overview_translations: {},
        last_synced_at: new Date(),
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
                google_types: [],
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
                    google_types: [],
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

    describe('upsertSingleGoogleCandidate & is_from_google_fallback', () => {
        it('creates new Google fallback record with is_from_google_fallback=true and populates rating, photo, summary & category_label', async () => {
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(null),
                create: jest.fn((entity: Partial<Place>) => entity),
                save: jest.fn((entity: Partial<Place>) =>
                    Promise.resolve({ id: 'place-new-google', ...entity }),
                ),
            };

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const service = new PlaceGoogleSyncService(
                placeRepo as never,
                new ConfigService(),
                enrichmentMapper,
                candidatePolicy,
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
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
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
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

    describe('ensurePlaceGallery (kart arka yüzü kapak galerisi)', () => {
        const originalFetch = global.fetch;
        afterEach(() => {
            global.fetch = originalFetch;
            jest.restoreAllMocks();
        });

        const buildService = (place: Partial<Place> | null) => {
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(place),
                update: jest.fn().mockResolvedValue(undefined),
            };
            const configService = {
                get: jest.fn((key: string) =>
                    key === 'googlePlaces.apiKey'
                        ? 'test-key'
                        : key === 'googlePlaces.enabled'
                          ? true
                          : undefined,
                ),
            };
            const enrichmentMapper = new PlaceEnrichmentMapper();
            const service = new PlaceGoogleSyncService(
                placeRepo as never,
                configService as never,
                enrichmentMapper,
                new PlaceCandidatePolicy(enrichmentMapper),
            );
            return { service, placeRepo };
        };

        it('1 fotoğraflı mekan için raw payload fotoğraflarından 3 tanesini çözüp kaydeder', async () => {
            const { service, placeRepo } = buildService({
                id: 'p1',
                photo_urls: ['https://img/1'],
                media_gallery: [
                    {
                        url: 'https://img/1',
                        author_display_name: 'Google Maps',
                        author_username: null,
                    },
                ],
                raw_google_payload: {
                    photos: [
                        { name: 'places/x/photos/a' },
                        { name: 'places/x/photos/b' },
                        { name: 'places/x/photos/c' },
                        { name: 'places/x/photos/d' },
                    ],
                },
            });
            const fetchMock = jest.fn((input: string) => {
                const url = input;
                const id = url.split('/photos/')[1].split('/')[0];
                return Promise.resolve(
                    new Response(
                        JSON.stringify({ photoUri: `https://lh3/${id}` }),
                        { status: 200 },
                    ),
                );
            });
            global.fetch = fetchMock as never;

            const result = await service.ensurePlaceGallery('p1');

            expect(fetchMock).toHaveBeenCalledTimes(3);
            expect(result.photo_urls).toEqual([
                'https://lh3/a',
                'https://lh3/b',
                'https://lh3/c',
            ]);
            expect(placeRepo.update).toHaveBeenCalledWith(
                'p1',
                expect.objectContaining({ photo_urls: result.photo_urls }),
            );
        });

        it("yeterli fotoğraf varsa veya ek fotoğraf yoksa Google'a istek atmaz", async () => {
            const fetchMock = jest.fn();
            global.fetch = fetchMock as never;

            const full = buildService({
                id: 'p2',
                photo_urls: ['a', 'b', 'c'],
                media_gallery: [],
                raw_google_payload: { photos: [{ name: 'places/x/photos/z' }] },
            });
            expect(
                (await full.service.ensurePlaceGallery('p2')).photo_urls,
            ).toEqual(['a', 'b', 'c']);

            const single = buildService({
                id: 'p3',
                photo_urls: ['a'],
                media_gallery: [],
                raw_google_payload: { photos: [{ name: 'places/x/photos/a' }] },
            });
            await single.service.ensurePlaceGallery('p3');

            expect(fetchMock).not.toHaveBeenCalled();
            expect(full.placeRepo.update).not.toHaveBeenCalled();
            expect(single.placeRepo.update).not.toHaveBeenCalled();
        });

        it('mekan yoksa NotFoundException fırlatır', async () => {
            const { service } = buildService(null);
            await expect(service.ensurePlaceGallery('yok')).rejects.toThrow(
                'Mekan bulunamadı.',
            );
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
                            'places.id,places.displayName,places.location,places.types,places.primaryType,places.primaryTypeDisplayName,places.businessStatus,places.regularOpeningHours,places.utcOffsetMinutes,places.addressComponents,places.formattedAddress,places.shortFormattedAddress,places.rating,places.userRatingCount,places.editorialSummary,places.photos',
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const service = new PlaceGoogleSyncService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { enabled: true, apiKey } }),
                enrichmentMapper,
                candidatePolicy,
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const service = new PlaceGoogleSyncService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { enabled: true, apiKey } }),
                enrichmentMapper,
                candidatePolicy,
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const serviceWithKey = new PlaceGoogleSyncService(
                placeRepo as never,
                new ConfigService({
                    googlePlaces: { enabled: true, apiKey: 'configured-key' },
                }),
                enrichmentMapper,
                candidatePolicy,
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const service = new PlaceGoogleSyncService(
                placeRepo as never,
                new ConfigService(),
                enrichmentMapper,
                candidatePolicy,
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
                    'fields=id,displayName,businessStatus,types,location,regularOpeningHours,utcOffsetMinutes,addressComponents,rating,userRatingCount,editorialSummary,formattedAddress,shortFormattedAddress,primaryTypeDisplayName,photos',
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const service = new PlaceGoogleSyncService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { enabled: true, apiKey } }),
                enrichmentMapper,
                candidatePolicy,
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const service = new PlacesService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { enabled: true, apiKey } }),
                enrichmentMapper,
                candidatePolicy,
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
                expect.any(Array),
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const service = new PlaceGoogleSyncService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { enabled: true, apiKey } }),
                enrichmentMapper,
                candidatePolicy,
            );

            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    types: ['neighborhood', 'political'],
                    primaryType: 'neighborhood',
                }),
            ).toBe(false);
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    types: ['locality', 'political'],
                }),
            ).toBe(false);
            expect(
                candidatePolicy.isVenuePlaceCandidate({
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const service = new PlaceGoogleSyncService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { enabled: true, apiKey } }),
                enrichmentMapper,
                candidatePolicy,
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const service = new PlacesService(
                placeRepo as never,
                new ConfigService(),
                enrichmentMapper,
                candidatePolicy,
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const service = new PlaceGoogleSyncService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { enabled: true, apiKey } }),
                enrichmentMapper,
                candidatePolicy,
            );

            // Commercial / retail exclusion ("White House Moda" in İzmir)
            expect(
                candidatePolicy.isVenuePlaceCandidate({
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

            // Gray Area #1: Shopping malls, bookstores & generic markets require landmark tags; bazaars / flea markets are allowed directly
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'shopping_mall',
                    types: ['shopping_mall', 'point_of_interest'],
                }),
            ).toBe(false);
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'book_store',
                    types: ['book_store', 'store', 'point_of_interest'],
                }),
            ).toBe(false);
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'shopping_mall',
                    types: [
                        'shopping_mall',
                        'tourist_attraction',
                        'historical_landmark',
                    ],
                }),
            ).toBe(true);
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'market',
                    types: ['market', 'point_of_interest'],
                }),
            ).toBe(false);
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'bazaar',
                    types: ['bazaar', 'point_of_interest'],
                }),
            ).toBe(true);

            // Gray Area #2: Places of worship require landmark tag OR >= 50 reviews
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'mosque',
                    types: ['mosque', 'place_of_worship'],
                    userRatingCount: 10,
                }),
            ).toBe(false);
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'mosque',
                    types: ['mosque', 'place_of_worship'],
                    userRatingCount: 120,
                }),
            ).toBe(true);
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'cathedral',
                    types: ['cathedral', 'tourist_attraction'],
                    userRatingCount: 15,
                }),
            ).toBe(true);

            // Gray Area #3: Stadium & Arena are allowed; generic University without landmark tag is rejected
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'stadium',
                    types: ['stadium', 'point_of_interest'],
                }),
            ).toBe(true);
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'arena',
                    types: ['arena', 'event_venue'],
                }),
            ).toBe(true);
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'university',
                    types: ['university', 'point_of_interest'],
                }),
            ).toBe(false);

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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const service = new PlaceGoogleSyncService(
                placeRepo as never,
                new ConfigService({ googlePlaces: { enabled: true, apiKey } }),
                enrichmentMapper,
                candidatePolicy,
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

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const configService = new ConfigService({
                googlePlaces: { enabled: true, apiKey: 'photo-filter-key' },
            });
            const service = new PlacesService(
                placeRepo as never,
                configService,
                enrichmentMapper,
                candidatePolicy,
            );
            const googleSyncService = new PlaceGoogleSyncService(
                placeRepo as never,
                configService,
                enrichmentMapper,
                candidatePolicy,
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
            const googleResults =
                await googleSyncService.fetchAndUpsertFromGoogle({
                    query: 'Müze',
                    lang: 'tr',
                });

            expect(googleResults).toHaveLength(1);
            expect(googleResults[0].google_place_id).toBe('ChIJ_valid_photo_3');
            expect(createMock).toHaveBeenCalledTimes(1);
            expect(saveMock).toHaveBeenCalledTimes(1);
        });
    });

    describe('estimated_duration_minutes — category/type defaults, upsert & JSON output', () => {
        it('resolves category-based and google_types-based default estimated_duration_minutes and respects explicit values', () => {
            const enrichmentMapper = new PlaceEnrichmentMapper();

            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    ui_category: 'FOOD',
                    google_types: ['restaurant'],
                }),
            ).toBe(60);

            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    ui_category: 'ACCOMMODATION',
                    google_types: ['hotel'],
                }),
            ).toBe(60);

            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    ui_category: 'STAY',
                    google_types: ['boutique_hotel'],
                }),
            ).toBe(60);

            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    ui_category: 'ACTIVITY',
                    google_types: ['hiking_area'],
                }),
            ).toBe(120);

            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    ui_category: 'DESTINATION',
                    google_types: ['historical_landmark'],
                }),
            ).toBe(90);

            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    ui_category: 'DESTINATION',
                    google_types: ['museum', 'tourist_attraction'],
                }),
            ).toBe(150);

            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    ui_category: 'ACTIVITY',
                    google_types: ['theme_park'],
                }),
            ).toBe(150);

            // Müze içindeki kafe/restoran FOOD kategorisinde kaldığı için 60 dk atanır
            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    ui_category: 'FOOD',
                    google_types: ['cafe', 'museum'],
                }),
            ).toBe(60);

            // Açıkça verilen süre korunur
            expect(
                enrichmentMapper.resolveEstimatedDurationMinutes({
                    estimated_duration_minutes: 45,
                    ui_category: 'DESTINATION',
                    google_types: ['museum'],
                }),
            ).toBe(45);
        });

        it('assigns category-aware estimated_duration_minutes on upsertSingleGoogleCandidate and exposes it in enrichPlaceDiscoveryFields / search / feed / findById', async () => {
            const placeRepo = {
                findOne: jest.fn().mockResolvedValue(null),
                create: jest.fn((entity: Partial<Place>) => ({
                    id: 'place-created-duration',
                    ...entity,
                })),
                save: jest.fn((entity: Partial<Place>) =>
                    Promise.resolve({
                        id: 'place-created-duration',
                        ...entity,
                    }),
                ),
            };

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const service = new PlaceGoogleSyncService(
                placeRepo as never,
                new ConfigService(),
                enrichmentMapper,
                candidatePolicy,
            );

            // 1. Museum -> 150 dk
            const museum = await service.upsertSingleGoogleCandidate(
                {
                    google_place_id: 'ChIJ_museum_dur',
                    name: 'Efes Müzesi',
                    lat: 37.949,
                    lng: 27.367,
                    country_code: 'TR',
                    city: 'İzmir',
                    types: ['museum', 'tourist_attraction'],
                    photo_urls: ['https://cdn.example.com/efes.jpg'],
                    raw_payload: {},
                },
                'tr',
            );
            expect(museum.estimated_duration_minutes).toBe(150);

            // 2. Restaurant (FOOD) -> 60 dk
            const restaurant = await service.upsertSingleGoogleCandidate(
                {
                    google_place_id: 'ChIJ_food_dur',
                    name: 'Sahil Balıkçısı',
                    lat: 38.43,
                    lng: 27.14,
                    country_code: 'TR',
                    city: 'İzmir',
                    types: ['seafood_restaurant', 'restaurant'],
                    photo_urls: ['https://cdn.example.com/fish.jpg'],
                    raw_payload: {},
                },
                'tr',
            );
            expect(restaurant.estimated_duration_minutes).toBe(60);

            // 3. Explicit duration on candidate overrides default
            const customPlace = await service.upsertSingleGoogleCandidate(
                {
                    google_place_id: 'ChIJ_custom_dur',
                    name: 'Özel Atölye',
                    lat: 38.44,
                    lng: 27.15,
                    country_code: 'TR',
                    city: 'İzmir',
                    types: ['hiking_area'],
                    estimated_duration_minutes: 180,
                    photo_urls: ['https://cdn.example.com/workshop.jpg'],
                    raw_payload: {},
                },
                'tr',
            );
            expect(customPlace.estimated_duration_minutes).toBe(180);

            // 4. enrichPlaceDiscoveryFields preserves entity value and falls back to 90 when missing
            const enrichedWithValue =
                enrichmentMapper.enrichPlaceDiscoveryFields(
                    makePlace({ estimated_duration_minutes: 150 }),
                );
            expect(enrichedWithValue.estimated_duration_minutes).toBe(150);

            const legacyPlaceWithoutDuration = makePlace({
                estimated_duration_minutes: undefined as unknown as number,
            });
            const enrichedFallback =
                enrichmentMapper.enrichPlaceDiscoveryFields(
                    legacyPlaceWithoutDuration,
                );
            expect(enrichedFallback.estimated_duration_minutes).toBe(90);

            // 5. JSON responses of searchPlaces, getPersonalizedPlacesFeed and findById include estimated_duration_minutes
            const place120 = makePlace({
                id: 'place-activity-120',
                ui_category: 'ACTIVITY',
                estimated_duration_minutes: 120,
            });
            const { qb } = createMockPlaceQueryBuilder([place120]);
            const queryRepo = {
                createQueryBuilder: jest.fn(() => qb),
                findOne: jest.fn().mockResolvedValue(place120),
            };
            const queryService = new PlacesService(
                queryRepo as never,
                new ConfigService(),
                enrichmentMapper,
                candidatePolicy,
            );

            const searchRes = await queryService.searchPlaces({
                search_mode: 'GLOBAL',
            });
            expect(searchRes.items[0].estimated_duration_minutes).toBe(120);

            const feedRes = await queryService.getPersonalizedPlacesFeed({
                page: 1,
                limit: 10,
            });
            expect(feedRes.items[0].estimated_duration_minutes).toBe(120);

            const detailRes = await queryService.findById(
                'place-activity-120',
                false,
            );
            expect(detailRes.estimated_duration_minutes).toBe(120);
        });
    });

    describe('Strict Curated Allowlist & Safe Parameterized DB Cleanup', () => {
        it('rejects hard-excluded and non-curated primaryTypes (including picnic_ground with tourist_attraction, fast_food_restaurant, bowling_alley, park, library, university, spa, night_club)', () => {
            const candidatePolicy = new PlaceCandidatePolicy(
                new PlaceEnrichmentMapper(),
            );

            // Hard-excluded primaryType: rejected even if Google attaches tourist_attraction
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'picnic_ground',
                    types: ['picnic_ground', 'tourist_attraction', 'park'],
                }),
            ).toBe(false);

            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'dog_park',
                    types: ['dog_park', 'park', 'tourist_attraction'],
                }),
            ).toBe(false);

            const hardExcludedCases = [
                'bowling_alley',
                'movie_theater',
                'tour_agency',
                'fast_food_restaurant',
                'meal_delivery',
                'food_court',
            ];
            for (const primaryType of hardExcludedCases) {
                expect(
                    candidatePolicy.isVenuePlaceCandidate({
                        primaryType,
                        types: [primaryType, 'tourist_attraction'],
                    }),
                ).toBe(false);
            }

            // Non-curated primaryType without high-value landmark: rejected
            const nonCuratedCases = [
                'park',
                'library',
                'university',
                'city_hall',
                'farmers_market',
                'market',
                'spa',
                'night_club',
            ];
            for (const primaryType of nonCuratedCases) {
                expect(
                    candidatePolicy.isVenuePlaceCandidate({
                        primaryType,
                        types: [primaryType, 'point_of_interest'],
                    }),
                ).toBe(false);
            }

            // Without primaryType, non-curated types / dangerous _park & _garden wildcards must NOT pass
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    types: ['picnic_ground', 'park', 'point_of_interest'],
                }),
            ).toBe(false);
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    types: [
                        'dog_park',
                        'community_garden',
                        'fast_food_restaurant',
                    ],
                }),
            ).toBe(false);
        });

        it('accepts landmark exceptions, real restaurants carrying secondary food/meal_takeaway tags, and all curated allowlist venue types', () => {
            const candidatePolicy = new PlaceCandidatePolicy(
                new PlaceEnrichmentMapper(),
            );

            // Landmark exception: historic park with historical_landmark + tourist_attraction
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'park',
                    types: [
                        'park',
                        'historical_landmark',
                        'tourist_attraction',
                    ],
                }),
            ).toBe(true);

            // Real restaurant carrying secondary food & meal_takeaway tags
            expect(
                candidatePolicy.isVenuePlaceCandidate({
                    primaryType: 'turkish_restaurant',
                    types: [
                        'turkish_restaurant',
                        'restaurant',
                        'food',
                        'meal_takeaway',
                    ],
                }),
            ).toBe(true);

            // Approved curated venue types
            const approvedVenueTypes = [
                'national_park',
                'botanical_garden',
                'museum',
                'archaeological_site',
                'beach',
                'bazaar',
                'flea_market',
                'hiking_area',
                'aquarium',
                'hammam',
                'stadium',
                'cafe',
                'winery',
            ];
            for (const type of approvedVenueTypes) {
                expect(
                    candidatePolicy.isVenuePlaceCandidate({
                        primaryType: type,
                        types: [type, 'point_of_interest'],
                    }),
                ).toBe(true);
            }
        });

        it('executes parameterized cleanUnreferencedMockPlacesOnce SQL targeting non-curated records while protecting route_stops and place_list_items', async () => {
            const { qb } = createMockPlaceQueryBuilder([]);
            const queryMock = jest.fn().mockResolvedValue([]);
            const placeRepo = {
                query: queryMock,
                createQueryBuilder: jest.fn(() => qb),
            };

            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const service = new PlacesService(
                placeRepo as never,
                new ConfigService({
                    googlePlaces: { enabled: true, apiKey: 'cleanup-test-key' },
                }),
                enrichmentMapper,
                candidatePolicy,
            );

            await service.searchPlaces({ search_mode: 'GLOBAL' });

            expect(queryMock).toHaveBeenCalledTimes(1);
            const [sql, params] = queryMock.mock.calls[0] as [
                string,
                unknown[],
            ];

            // Targets hard-excluded primaryType ($1), non-curated primaryType ($2) without landmarks ($3),
            // and google_types arrays lacking any approved curated type ($4) or approved pattern suffix
            expect(sql).toContain(
                "LOWER(COALESCE(raw_google_payload->>'primaryType', '')) = ANY($1::text[])",
            );
            expect(sql).toContain(
                "LOWER(COALESCE(raw_google_payload->>'primaryType', '')) = ANY($2::text[])",
            );
            expect(sql).toContain('LOWER(lm) = ANY($3::text[])');
            expect(sql).toContain('LOWER(elem) = ANY($4::text[])');
            expect(sql).toContain('NOT (LOWER(elem) = ANY($2::text[]))');
            expect(sql).toContain(
                "LOWER(elem) ~ '_(restaurant|cafe|bar|hotel|museum|beach|temple|shrine)$'",
            );

            // Strictly preserves any place referenced by route_stops or place_list_items
            expect(sql).toContain(
                'AND id NOT IN (SELECT place_id FROM route_stops WHERE place_id IS NOT NULL)',
            );
            expect(sql).toContain(
                'AND id NOT IN (SELECT place_id FROM place_list_items WHERE place_id IS NOT NULL)',
            );

            // Parameterized arrays match single-source constants
            expect(params).toHaveLength(4);
            expect(params[0]).toEqual([
                ...HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES_ARRAY,
            ]);
            expect(params[1]).toEqual([
                ...EXCLUDED_NON_CURATED_GOOGLE_TYPES_ARRAY,
            ]);
            expect(params[2]).toEqual([...HIGH_VALUE_LANDMARK_TYPES_ARRAY]);
            expect(params[3]).toEqual([...APPROVED_CURATED_GOOGLE_TYPES_ARRAY]);
        });
    });

    describe('seedTopRatedPlacesForLocations — Google Places API (New) v1 Auto-Seeder & Guardrails', () => {
        const originalFetch = global.fetch;

        const toUrlString = (input: string | URL | Request): string => {
            if (typeof input === 'string') return input;
            if (input instanceof URL) return input.toString();
            return input.url;
        };

        const parseBody = (body?: BodyInit | null): Record<string, unknown> => {
            if (typeof body !== 'string' || !body.trim()) {
                return {};
            }
            return JSON.parse(body) as Record<string, unknown>;
        };

        const buildGooglePlace = (
            index: number,
            overrides: Record<string, unknown> = {},
        ) => ({
            id: `ChIJ_lisbon_${index}`,
            displayName: {
                text: `Lisbon Landmark ${index}`,
                languageCode: 'tr',
            },
            location: {
                // Her mekanı ~1.1km+ aralıkla koy ki near-duplicate olmasın
                latitude: 38.7 + index * 0.02,
                longitude: -9.15 - index * 0.02,
            },
            primaryType: 'historical_landmark',
            primaryTypeDisplayName: { text: 'Tarihi Anıt', languageCode: 'tr' },
            types: ['historical_landmark', 'tourist_attraction'],
            businessStatus: 'OPERATIONAL',
            rating: 4.6,
            userRatingCount: 1000 + index * 100,
            editorialSummary: {
                text: `Lizbon simge mekanı ${index}.`,
            },
            addressComponents: [
                {
                    longText: 'Santa Maria Maior',
                    shortText: 'Santa Maria Maior',
                    types: ['sublocality_level_1', 'sublocality', 'political'],
                },
                {
                    longText: 'Lisboa',
                    shortText: 'Lisboa',
                    types: ['locality', 'political'],
                },
                {
                    longText: 'Portugal',
                    shortText: 'PT',
                    types: ['country', 'political'],
                },
            ],
            photos: [
                {
                    name: `places/ChIJ_lisbon_${index}/photos/cover_1`,
                    authorAttributions: [{ displayName: 'Gezgin Foto' }],
                },
                {
                    name: `places/ChIJ_lisbon_${index}/photos/extra_2`,
                    authorAttributions: [{ displayName: 'Gezgin Foto 2' }],
                },
                {
                    name: `places/ChIJ_lisbon_${index}/photos/extra_3`,
                },
            ],
            ...overrides,
        });

        const createInMemoryPlaceRepo = () => {
            const store = new Map<string, Place>();
            let seq = 1;
            return {
                store,
                findOne: jest.fn(
                    (opts?: {
                        where?: { google_place_id?: string; id?: string };
                    }) => {
                        const gpId = opts?.where?.google_place_id;
                        if (gpId) {
                            return Promise.resolve(store.get(gpId) ?? null);
                        }
                        return Promise.resolve(null);
                    },
                ),
                create: jest.fn((entity: Partial<Place>) => ({
                    id: `place-auto-${seq++}`,
                    ...entity,
                })),
                save: jest.fn((entity: Place) => {
                    const persisted: Place = {
                        ...entity,
                        id: entity.id || `place-auto-${seq++}`,
                    };
                    if (persisted.google_place_id) {
                        store.set(persisted.google_place_id, persisted);
                    }
                    return Promise.resolve(persisted);
                }),
            };
        };

        afterEach(() => {
            global.fetch = originalFetch;
            jest.restoreAllMocks();
        });

        it('returns NO_API_KEY and generates 0 places without calling fetch when Google API key is missing', async () => {
            const placeRepo = createInMemoryPlaceRepo();
            const fetchSpy = jest.spyOn(global, 'fetch');

            const configService = new ConfigService({
                googlePlaces: { enabled: true },
            });
            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const googleSyncService = new PlaceGoogleSyncService(
                placeRepo as never,
                configService,
                enrichmentMapper,
                candidatePolicy,
            );
            const service = new PlaceAutoSeedService(
                configService,
                enrichmentMapper,
                candidatePolicy,
                googleSyncService,
            );

            const result = await service.seedTopRatedPlacesForLocations({
                cities: ['Lizbon'],
                countryCodes: ['PT'],
            });

            expect(result).toEqual({
                seededCount: 0,
                savedPlaces: [],
                skippedReason: 'NO_API_KEY',
            });
            expect(fetchSpy).not.toHaveBeenCalled();
            expect(placeRepo.save).not.toHaveBeenCalled();
        });

        it('returns NO_TARGETS when neither valid cities nor valid countryCodes are provided', async () => {
            const placeRepo = createInMemoryPlaceRepo();
            const fetchSpy = jest.spyOn(global, 'fetch');

            const configService = new ConfigService({
                googlePlaces: { enabled: true, apiKey: 'test-key' },
            });
            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const googleSyncService = new PlaceGoogleSyncService(
                placeRepo as never,
                configService,
                enrichmentMapper,
                candidatePolicy,
            );
            const service = new PlaceAutoSeedService(
                configService,
                enrichmentMapper,
                candidatePolicy,
                googleSyncService,
            );

            const result = await service.seedTopRatedPlacesForLocations({
                cities: ['  ', 'ALL', 'Tümü'],
                countryCodes: [''],
            });

            expect(result).toEqual({
                seededCount: 0,
                savedPlaces: [],
                skippedReason: 'NO_TARGETS',
            });
            expect(fetchSpy).not.toHaveBeenCalled();
        });

        it('queries all 6 official Table A categories with required headers/params, filters non-curated/low-rated/closed/foreign places, sorts by userRatingCount DESC, caps at 50 places with 1 photo each, and maps canonical city name', async () => {
            const apiKey = 'secret-seed-key';
            const placeRepo = createInMemoryPlaceRepo();
            const geographyService = {
                ensureGeographyFromPlace: jest
                    .fn()
                    .mockResolvedValue(undefined),
            };

            const searchBodies: Record<string, unknown>[] = [];
            const photoCallUrls: string[] = [];

            // 60 geçerli mekan + kürasyon dışı / düşük puanlı / kapalı / başka ülke / near-duplicate mekanlar üret
            const categoryPools: Record<string, unknown[]> = {
                tourist_attraction: [
                    // 10 geçerli (en yüksek userRatingCount: 51000..60000)
                    ...Array.from({ length: 10 }, (_, idx) =>
                        buildGooglePlace(idx + 1, {
                            primaryType: 'tourist_attraction',
                            types: ['tourist_attraction', 'landmark'],
                            userRatingCount: 51000 + idx * 1000,
                            rating: 4.8,
                        }),
                    ),
                    // Elenecek #1: rating < 4.0
                    buildGooglePlace(901, {
                        id: 'ChIJ_low_rating',
                        displayName: { text: 'Düşük Puanlı Nokta' },
                        rating: 3.9,
                        userRatingCount: 999999,
                    }),
                    // Elenecek #2: CLOSED_PERMANENTLY
                    buildGooglePlace(902, {
                        id: 'ChIJ_closed_perm',
                        displayName: { text: 'Kalıcı Kapalı Anıt' },
                        businessStatus: 'CLOSED_PERMANENTLY',
                        rating: 4.9,
                        userRatingCount: 999998,
                    }),
                    // Elenecek #3: picnic_ground (hard excluded, tourist_attraction taşısa bile)
                    buildGooglePlace(903, {
                        id: 'ChIJ_picnic',
                        displayName: { text: 'Piknik Alanı' },
                        primaryType: 'picnic_ground',
                        types: ['picnic_ground', 'tourist_attraction'],
                        rating: 4.8,
                        userRatingCount: 999997,
                    }),
                    // Elenecek #4: hotel (konaklama Swipe Deck'te elenir)
                    buildGooglePlace(904, {
                        id: 'ChIJ_hotel',
                        displayName: { text: 'Lizbon Grand Otel' },
                        primaryType: 'hotel',
                        types: ['hotel', 'lodging'],
                        rating: 4.9,
                        userRatingCount: 999996,
                    }),
                    // Elenecek #5: supermarket (ticari mağaza)
                    buildGooglePlace(905, {
                        id: 'ChIJ_supermarket',
                        displayName: { text: 'Pingo Doce Market' },
                        primaryType: 'supermarket',
                        types: ['supermarket', 'grocery_store'],
                        rating: 4.5,
                        userRatingCount: 999995,
                    }),
                    // Elenecek #6: başka ülkeden alakasız sonuç (BR != PT)
                    buildGooglePlace(906, {
                        id: 'ChIJ_wrong_country',
                        displayName: { text: 'Lisboa Bar Brasil' },
                        rating: 4.9,
                        userRatingCount: 999994,
                        addressComponents: [
                            {
                                longText: 'São Paulo',
                                shortText: 'São Paulo',
                                types: ['locality'],
                            },
                            {
                                longText: 'Brazil',
                                shortText: 'BR',
                                types: ['country'],
                            },
                        ],
                    }),
                    // Elenecek #7: fotoğrafsız mekan
                    buildGooglePlace(907, {
                        id: 'ChIJ_no_photo',
                        displayName: { text: 'Fotoğrafsız Anıt' },
                        photos: [],
                        rating: 4.9,
                        userRatingCount: 999993,
                    }),
                ],
                historical_landmark: [
                    // 10 geçerli (userRatingCount: 41000..50000)
                    ...Array.from({ length: 10 }, (_, idx) =>
                        buildGooglePlace(idx + 11, {
                            primaryType: 'historical_landmark',
                            types: [
                                'historical_landmark',
                                'tourist_attraction',
                            ],
                            userRatingCount: 41000 + idx * 1000,
                            rating: 4.7,
                        }),
                    ),
                    // Duplicate google_place_id (ChIJ_lisbon_1 tekrar geldi — tekilleştirilmeli)
                    buildGooglePlace(1, {
                        primaryType: 'historical_landmark',
                        types: ['historical_landmark'],
                        userRatingCount: 51000,
                    }),
                    // Near-duplicate (ChIJ_lisbon_11 ile aynı koordinat ve çekirdek isim, daha düşük oy)
                    buildGooglePlace(908, {
                        id: 'ChIJ_near_dup_11',
                        displayName: { text: 'Lisbon Landmark 11 Tarihi' },
                        location: {
                            latitude: 38.7 + 11 * 0.02 + 0.0005,
                            longitude: -9.15 - 11 * 0.02,
                        },
                        userRatingCount: 500,
                    }),
                ],
                museum: Array.from({ length: 10 }, (_, idx) =>
                    buildGooglePlace(idx + 21, {
                        primaryType: 'museum',
                        types: ['museum', 'tourist_attraction'],
                        userRatingCount: 31000 + idx * 1000,
                        rating: 4.6,
                    }),
                ),
                park: [
                    // 10 geçerli (tarihi/turistik simge park — userRatingCount: 21000..30000)
                    ...Array.from({ length: 10 }, (_, idx) =>
                        buildGooglePlace(idx + 31, {
                            primaryType: 'park',
                            types: ['park', 'tourist_attraction'],
                            userRatingCount: 21000 + idx * 1000,
                            rating: 4.5,
                        }),
                    ),
                    // Elenecek #8: sıradan mahalle parkı (landmark etiketi yok)
                    buildGooglePlace(909, {
                        id: 'ChIJ_ordinary_park',
                        displayName: { text: 'Sıradan Mahalle Parkı' },
                        primaryType: 'park',
                        types: ['park', 'point_of_interest'],
                        rating: 4.5,
                        userRatingCount: 999990,
                    }),
                ],
                restaurant: Array.from({ length: 10 }, (_, idx) =>
                    buildGooglePlace(idx + 41, {
                        primaryType: 'restaurant',
                        types: ['restaurant', 'portuguese_restaurant'],
                        userRatingCount: 11000 + idx * 1000,
                        rating: 4.4,
                    }),
                ),
                cafe: Array.from({ length: 10 }, (_, idx) =>
                    buildGooglePlace(idx + 51, {
                        primaryType: 'cafe',
                        types: ['cafe', 'bakery'],
                        // En düşük userRatingCount: 1000..10000 -> ilk 50'nin dışında kalmalı!
                        userRatingCount: 1000 + idx * 1000,
                        rating: 4.3,
                    }),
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

                    if (
                        url ===
                        'https://places.googleapis.com/v1/places:searchText'
                    ) {
                        expect(headers['Content-Type']).toBe(
                            'application/json',
                        );
                        expect(headers['X-Goog-FieldMask']).toBe(
                            'places.id,places.displayName,places.location,places.types,places.primaryType,places.primaryTypeDisplayName,places.businessStatus,places.regularOpeningHours,places.utcOffsetMinutes,places.addressComponents,places.formattedAddress,places.shortFormattedAddress,places.rating,places.userRatingCount,places.editorialSummary,places.photos',
                        );

                        const body = parseBody(init?.body);
                        searchBodies.push(body);
                        const includedType =
                            typeof body.includedType === 'string'
                                ? body.includedType
                                : '';

                        return Promise.resolve({
                            ok: true,
                            status: 200,
                            json: () =>
                                Promise.resolve({
                                    places: categoryPools[includedType] ?? [],
                                }),
                        } as Response);
                    }

                    // Photo media resolution endpoint
                    photoCallUrls.push(url);
                    expect(url).toContain('skipHttpRedirect=true');
                    const match = url.match(/places\/([^/]+)\/photos\/([^/]+)/);
                    const placeId = match?.[1] ?? 'unknown';
                    const photoId = match?.[2] ?? 'p1';
                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () =>
                            Promise.resolve({
                                photoUri: `https://lh3.googleusercontent.com/auto/${placeId}-${photoId}.jpg`,
                            }),
                    } as Response);
                });

            const configService = new ConfigService({
                googlePlaces: { enabled: true, apiKey },
            });
            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const googleSyncService = new PlaceGoogleSyncService(
                placeRepo as never,
                configService,
                enrichmentMapper,
                candidatePolicy,
                undefined,
                undefined,
                geographyService as never,
            );
            const service = new PlaceAutoSeedService(
                configService,
                enrichmentMapper,
                candidatePolicy,
                googleSyncService,
            );

            const result = await service.seedTopRatedPlacesForLocations({
                cities: ['Lizbon'],
                countryCodes: ['PT'],
                lang: 'tr',
            });

            // 1. Tam 6 resmi Table A kategorisi sorgulanmış olmalı (natural_feature YOK!)
            expect(searchBodies).toHaveLength(6);
            expect(searchBodies.map((b) => b.includedType)).toEqual([
                'tourist_attraction',
                'historical_landmark',
                'museum',
                'park',
                'restaurant',
                'cafe',
            ]);
            expect(
                searchBodies.some((b) => b.includedType === 'natural_feature'),
            ).toBe(false);

            for (const body of searchBodies) {
                expect(body.minRating).toBe(4.0);
                expect(body.strictTypeFiltering).toBe(true);
                expect(body.pageSize).toBe(20);
                expect(body.languageCode).toBe('tr');
                expect(body.regionCode).toBe('pt');
                expect(String(body.textQuery)).toContain('Lizbon, Portekiz');
            }

            // 2. 60 geçerli adaydan userRatingCount DESC sırayla en fazla 50 mekan kaydedilmiş olmalı
            expect(result.skippedReason).toBeUndefined();
            expect(result.seededCount).toBe(50);
            expect(result.savedPlaces).toHaveLength(50);

            // 3. Her mekan için YALNIZCA 1 fotoğraf çözülmüş olmalı (6 searchText + 50 photo = 56 fetch)
            expect(photoCallUrls).toHaveLength(50);
            expect(fetchSpy).toHaveBeenCalledTimes(56);
            for (const saved of result.savedPlaces) {
                expect(saved.photo_urls).toHaveLength(1);
                expect(saved.media_gallery).toHaveLength(1);
            }

            // 4. userRatingCount azalan sıralama: ilk kaydedilen mekan 60000 oylu ChIJ_lisbon_10, sonuncu 11000 oylu ChIJ_lisbon_41
            expect(result.savedPlaces[0].google_place_id).toBe(
                'ChIJ_lisbon_10',
            );
            expect(result.savedPlaces[49].google_place_id).toBe(
                'ChIJ_lisbon_41',
            );

            // Elenen tüm mekanlar kesinlikle dışarıda olmalı
            const savedGoogleIds = new Set(
                result.savedPlaces.map((p) => p.google_place_id),
            );
            expect(savedGoogleIds.has('ChIJ_low_rating')).toBe(false);
            expect(savedGoogleIds.has('ChIJ_closed_perm')).toBe(false);
            expect(savedGoogleIds.has('ChIJ_picnic')).toBe(false);
            expect(savedGoogleIds.has('ChIJ_hotel')).toBe(false);
            expect(savedGoogleIds.has('ChIJ_supermarket')).toBe(false);
            expect(savedGoogleIds.has('ChIJ_wrong_country')).toBe(false);
            expect(savedGoogleIds.has('ChIJ_no_photo')).toBe(false);
            expect(savedGoogleIds.has('ChIJ_ordinary_park')).toBe(false);
            expect(savedGoogleIds.has('ChIJ_near_dup_11')).toBe(false);
            // En düşük oylu 10 kafe (51..60) 50 sınırı dışında kalmış olmalı
            expect(savedGoogleIds.has('ChIJ_lisbon_51')).toBe(false);

            // 5. Kanonik şehir eşlemesi ('Lisboa' -> 'Lizbon') + ilçe ('Santa Maria Maior') + zorunlu DB alanları
            const firstSaved = result.savedPlaces[0];
            expect(firstSaved.city).toBe('Lizbon');
            expect(firstSaved.district).toBe('Santa Maria Maior');
            expect(firstSaved.country_code).toBe('PT');
            expect(firstSaved.ui_category).toBe('DESTINATION');
            expect(firstSaved.estimated_duration_minutes).toBeGreaterThan(0);
            expect(firstSaved.name_translations).toEqual({
                tr: 'Lisbon Landmark 10',
            });
            expect(firstSaved.raw_google_payload).toBeTruthy();
            expect(firstSaved.last_synced_at).toBeInstanceOf(Date);
            expect(
                geographyService.ensureGeographyFromPlace,
            ).toHaveBeenCalledTimes(50);

            // 6. Attempt Cooldown: aynı şehir için hemen ardından gelen 2. çağrı COOLDOWN dönmeli ve Google'a gitmemeli
            const secondCall = await service.seedTopRatedPlacesForLocations({
                cities: ['Lizbon'],
                countryCodes: ['PT'],
                lang: 'tr',
            });
            expect(secondCall).toEqual({
                seededCount: 0,
                savedPlaces: [],
                skippedReason: 'COOLDOWN',
            });
            expect(fetchSpy).toHaveBeenCalledTimes(56);
        });

        it.each([429, 403, 400])(
            'halts immediately without retry on HTTP %i, sets 10m cooldown, and returns RATE_LIMITED without throwing',
            async (fatalStatus) => {
                const placeRepo = createInMemoryPlaceRepo();
                const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
                    ok: false,
                    status: fatalStatus,
                    json: () => Promise.resolve({ error: 'blocked' }),
                } as Response);

                const configService = new ConfigService({
                    googlePlaces: {
                        enabled: true,
                        apiKey: 'test-rate-limit-key',
                    },
                });
                const enrichmentMapper = new PlaceEnrichmentMapper();
                const candidatePolicy = new PlaceCandidatePolicy(
                    enrichmentMapper,
                );
                const googleSyncService = new PlaceGoogleSyncService(
                    placeRepo as never,
                    configService,
                    enrichmentMapper,
                    candidatePolicy,
                );
                const service = new PlaceAutoSeedService(
                    configService,
                    enrichmentMapper,
                    candidatePolicy,
                    googleSyncService,
                );

                const firstResult =
                    await service.seedTopRatedPlacesForLocations({
                        cities: ['Porto'],
                        countryCodes: ['PT'],
                    });

                // İlk kategoride hemen durmalı, ASLA retry yapmamalı ve kalan 5 kategoriyi çağırmamalı
                expect(fetchSpy).toHaveBeenCalledTimes(1);
                expect(firstResult).toEqual({
                    seededCount: 0,
                    savedPlaces: [],
                    skippedReason: 'RATE_LIMITED',
                });

                // Cooldown aktif: 2. çağrıda Google'a tekrar gitmeden COOLDOWN dönmeli
                const secondResult =
                    await service.seedTopRatedPlacesForLocations({
                        cities: ['Porto'],
                        countryCodes: ['PT'],
                    });
                expect(fetchSpy).toHaveBeenCalledTimes(1);
                expect(secondResult).toEqual({
                    seededCount: 0,
                    savedPlaces: [],
                    skippedReason: 'COOLDOWN',
                });
            },
        );

        it('returns already-collected results without throwing when HTTP 429 occurs on a subsequent category, and stops remaining categories', async () => {
            const placeRepo = createInMemoryPlaceRepo();
            let searchCallCount = 0;

            const fetchSpy = jest
                .spyOn(global, 'fetch')
                .mockImplementation((input) => {
                    const url = toUrlString(input);
                    if (url.includes('places:searchText')) {
                        searchCallCount += 1;
                        if (searchCallCount === 1) {
                            return Promise.resolve({
                                ok: true,
                                status: 200,
                                json: () =>
                                    Promise.resolve({
                                        places: [
                                            buildGooglePlace(1, {
                                                userRatingCount: 25000,
                                            }),
                                            buildGooglePlace(2, {
                                                userRatingCount: 18000,
                                            }),
                                        ],
                                    }),
                            } as Response);
                        }
                        return Promise.resolve({
                            ok: false,
                            status: 429,
                            json: () => Promise.resolve({}),
                        } as Response);
                    }
                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () =>
                            Promise.resolve({
                                photoUri:
                                    'https://lh3.googleusercontent.com/partial-ok.jpg',
                            }),
                    } as Response);
                });

            const configService = new ConfigService({
                googlePlaces: { enabled: true, apiKey: 'test-partial-429-key' },
            });
            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const googleSyncService = new PlaceGoogleSyncService(
                placeRepo as never,
                configService,
                enrichmentMapper,
                candidatePolicy,
            );
            const service = new PlaceAutoSeedService(
                configService,
                enrichmentMapper,
                candidatePolicy,
                googleSyncService,
            );

            const result = await service.seedTopRatedPlacesForLocations({
                cities: ['Lizbon'],
                countryCodes: ['PT'],
            });

            // 2 searchText (1. OK, 2. 429 -> kalan 4 kategori çağrılmaz) + 2 photo = 4 fetch
            expect(searchCallCount).toBe(2);
            expect(fetchSpy).toHaveBeenCalledTimes(4);
            expect(result.seededCount).toBe(2);
            expect(result.savedPlaces).toHaveLength(2);
            expect(result.skippedReason).toBeUndefined();

            // Cooldown konulmuş olmalı
            const nextResult = await service.seedTopRatedPlacesForLocations({
                cities: ['Lizbon'],
                countryCodes: ['PT'],
            });
            expect(nextResult.skippedReason).toBe('COOLDOWN');
            expect(fetchSpy).toHaveBeenCalledTimes(4);
        });

        it('deduplicates concurrent requests for the same city via in-flight lock so Google API is called only once', async () => {
            const placeRepo = createInMemoryPlaceRepo();
            let searchCalls = 0;

            const fetchSpy = jest
                .spyOn(global, 'fetch')
                .mockImplementation((input) => {
                    const url = toUrlString(input);
                    if (url.includes('places:searchText')) {
                        searchCalls += 1;
                        return new Promise<Response>((resolve) => {
                            setTimeout(() => {
                                resolve({
                                    ok: true,
                                    status: 200,
                                    json: () =>
                                        Promise.resolve({
                                            places:
                                                searchCalls === 1
                                                    ? [buildGooglePlace(1)]
                                                    : [],
                                        }),
                                } as Response);
                            }, 15);
                        });
                    }
                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () =>
                            Promise.resolve({
                                photoUri:
                                    'https://lh3.googleusercontent.com/lock-cover.jpg',
                            }),
                    } as Response);
                });

            const configService = new ConfigService({
                googlePlaces: { enabled: true, apiKey: 'test-lock-key' },
            });
            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const googleSyncService = new PlaceGoogleSyncService(
                placeRepo as never,
                configService,
                enrichmentMapper,
                candidatePolicy,
            );
            const service = new PlaceAutoSeedService(
                configService,
                enrichmentMapper,
                candidatePolicy,
                googleSyncService,
            );

            const [resA, resB, resC] = await Promise.all([
                service.seedTopRatedPlacesForLocations({
                    cities: ['Lizbon'],
                    countryCodes: ['PT'],
                }),
                service.seedTopRatedPlacesForLocations({
                    cities: ['lizbon'],
                    countryCodes: ['pt'],
                }),
                service.seedTopRatedPlacesForLocations({
                    cities: ['  Lizbon  '],
                    countryCodes: ['PT'],
                }),
            ]);

            // 3 eşzamanlı çağrı yalnızca 1 tam Google turu (6 kategori + 1 fotoğraf = 7 fetch) paylaşmalı
            expect(searchCalls).toBe(6);
            expect(fetchSpy).toHaveBeenCalledTimes(7);
            expect(resA.seededCount).toBe(1);
            expect(resB.seededCount).toBe(1);
            expect(resC.seededCount).toBe(1);
            expect(resA.savedPlaces[0].google_place_id).toBe('ChIJ_lisbon_1');
            expect(resB.savedPlaces[0].google_place_id).toBe('ChIJ_lisbon_1');
            expect(resC.savedPlaces[0].google_place_id).toBe('ChIJ_lisbon_1');
        });

        it('caps multi-target seeding to at most 2 targets and supports country-only English queries', async () => {
            const placeRepo = createInMemoryPlaceRepo();
            const searchBodies: Record<string, unknown>[] = [];

            jest.spyOn(global, 'fetch').mockImplementation((input, init) => {
                const url = toUrlString(input);
                if (url.includes('places:searchText')) {
                    searchBodies.push(parseBody(init?.body));
                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () => Promise.resolve({ places: [] }),
                    } as Response);
                }
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve({}),
                } as Response);
            });

            const configService = new ConfigService({
                googlePlaces: {
                    enabled: true,
                    apiKey: 'test-multi-target-key',
                },
            });
            const enrichmentMapper = new PlaceEnrichmentMapper();
            const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
            const googleSyncService = new PlaceGoogleSyncService(
                placeRepo as never,
                configService,
                enrichmentMapper,
                candidatePolicy,
            );
            const service = new PlaceAutoSeedService(
                configService,
                enrichmentMapper,
                candidatePolicy,
                googleSyncService,
            );

            await service.seedTopRatedPlacesForLocations({
                countryCodes: ['PT', 'ES', 'IT', 'GR'],
                lang: 'en',
            });

            // 4 ülke verilmesine rağmen en fazla 2 ülke * 6 kategori = 12 sorgu atılmalı
            expect(searchBodies).toHaveLength(12);
            const regionCodes = Array.from(
                new Set(searchBodies.map((b) => b.regionCode)),
            );
            expect(regionCodes).toEqual(['pt', 'es']);
            expect(String(searchBodies[0].textQuery)).toBe(
                'Portugal top tourist attractions',
            );
            expect(String(searchBodies[6].textQuery)).toBe(
                'Spain top tourist attractions',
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
                raw_google_payload: {
                    secretInternalField: 'DO_NOT_SEND_TO_GEMINI_12345',
                },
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
            const mockQueue = {
                add: jest.fn(),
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
                .overrideProvider(getQueueToken(PLACE_REFRESH_QUEUE))
                .useValue(mockQueue)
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
            expect(moduleRef.get(PlaceRefreshProcessor)).toBeInstanceOf(
                PlaceRefreshProcessor,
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
            expect(moduleRef.get(PlaceGoogleSyncService)).toBeInstanceOf(
                PlaceGoogleSyncService,
            );
            expect(moduleRef.get(PlaceAutoSeedService)).toBeInstanceOf(
                PlaceAutoSeedService,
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
