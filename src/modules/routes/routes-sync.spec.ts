import 'reflect-metadata';
import {
    BadRequestException,
    ForbiddenException,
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
import {
    GLOBAL_RANK_LABELS,
    GlobalRank,
    PlaceStatus,
    RouteAccommodationType,
    RouteDateMode,
    RoutePlanningMode,
    RouteStatus,
    RouteTransportType,
    STAY_TYPE_LABELS_TR,
    StayType,
    SubscriptionTier,
    UiCategory,
    VerificationType,
} from '../../common/enums';
import {
    BASELINE_USD_EXCHANGE_RATES,
    resolveCountryMetadata,
} from '../../common/constants/geography.constants';
import {
    ACCOMMODATION_GOOGLE_TYPES_ARRAY,
    DISCOVERY_DECK_ALLOWED_GOOGLE_TYPES_ARRAY,
    EXCLUDED_NON_CURATED_GOOGLE_TYPES_ARRAY,
    HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES_ARRAY,
    HIGH_VALUE_LANDMARK_TYPES_ARRAY,
} from '../../common/constants/place-types.constants';
import {
    convertAmountToUsd,
    resolveAmountToUsd,
} from '../../common/utils/currency.util';
import { GeographyService } from '../geography/geography.service';
import { GamificationService } from '../gamification/gamification.service';
import { MediaService } from '../media/media.service';
import { MediaQuotaPolicy } from '../media/policies/media-quota.policy';
import { PLACE_REFRESH_QUEUE } from '../places/constants/places.constants';
import { PlaceListItem } from '../places/entities/place-list-item.entity';
import { PlaceList } from '../places/entities/place-list.entity';
import { Place } from '../places/entities/place.entity';
import { PlaceEnrichmentMapper } from '../places/mappers/place-enrichment.mapper';
import { PlacesService } from '../places/places.service';
import { PlaceAutoSeedService } from '../places/services/place-auto-seed.service';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import {
    CreateRouteDocumentDto,
    CreateRouteDto,
    CreateRouteStayInputDto,
    CreateRouteStopInputDto,
    DeckTravelersQueryDto,
    DiscoveryDeckQueryDto,
    PublishRouteDto,
    SyncRouteDayPlanDto,
    UpdateRouteDto,
    UpdateRouteStopDto,
} from './dto/routes.dto';
import { RouteDocument } from './entities/route-document.entity';
import { RouteQuestion } from './entities/route-question.entity';
import { RouteRequirements } from './entities/route-requirements.entity';
import { RouteStats } from './entities/route-stats.entity';
import { RouteStay } from './entities/route-stay.entity';
import { RouteStop } from './entities/route-stop.entity';
import { Route } from './entities/route.entity';
import { RoutePlanningMapper } from './mappers/route-planning.mapper';
import { RouteQuotaPolicy } from './policies/route-quota.policy';
import { RouteDiscoveryController } from './route-discovery.controller';
import { RouteDocumentsController } from './route-documents.controller';
import { RouteQaController } from './route-qa.controller';
import { RouteStopsController } from './route-stops.controller';
import { RoutesController } from './routes.controller';
import { RoutesModule } from './routes.module';
import { RoutesService } from './routes.service';
import { RouteDiscoveryDeckService } from './services/route-discovery-deck.service';
import { RouteDocumentsService } from './services/route-documents.service';
import { RouteEnrichmentService } from './services/route-enrichment.service';
import { RouteLifecycleService } from './services/route-lifecycle.service';
import { RouteLocationSyncService } from './services/route-location-sync.service';
import { RouteQaService } from './services/route-qa.service';
import { RouteStopsService } from './services/route-stops.service';

function createQueryBuilderMock<T>(
    items: T[],
    rawRows: unknown[] = [],
    totalCount?: number,
) {
    return {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        innerJoin: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        addGroupBy: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        setParameters: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        offset: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(items[0] ?? null),
        getMany: jest.fn().mockResolvedValue(items),
        getManyAndCount: jest
            .fn()
            .mockResolvedValue([items, totalCount ?? items.length]),
        getRawMany: jest.fn().mockResolvedValue(rawRows),
    };
}

function createRoutesServiceHarness(options?: {
    users?: User[];
    qbRoutes?: Route[];
    qbRoutesTotalCount?: number;
    routeRequirements?: RouteRequirements[];
    routeStats?: RouteStats[];
    qbPlaces?: unknown[];
    qbUserRows?: unknown[];
    qbStopRows?: unknown[];
    injectUserRepo?: boolean;
    routeFindOne?: jest.Mock;
    routeSave?: jest.Mock;
    routeDelete?: jest.Mock;
    stopFind?: jest.Mock;
    stopSave?: jest.Mock;
    stopDelete?: jest.Mock;
    stayFind?: jest.Mock;
    staySave?: jest.Mock;
    stayDelete?: jest.Mock;
    placeFind?: jest.Mock;
    questionFind?: jest.Mock;
    questionDelete?: jest.Mock;
    documentCreate?: jest.Mock;
    documentSave?: jest.Mock;
    documentFind?: jest.Mock;
    documentFindOne?: jest.Mock;
    documentDelete?: jest.Mock;
    mediaService?: {
        validateStopMediaQuota?: jest.Mock;
        createPresignedDownloadUrl: jest.Mock;
    };
    seedTopRatedPlacesForLocations?: jest.Mock;
    googlePlacesEnabled?: boolean;
    includeManager?: boolean;
    geographyService?: { getRatePerUsd: jest.Mock };
}) {
    const users = options?.users ?? [];
    const routeQbMock = createQueryBuilderMock(
        options?.qbRoutes ?? [],
        [],
        options?.qbRoutesTotalCount,
    );
    const placeQbMock = createQueryBuilderMock(options?.qbPlaces ?? []);
    const userQbMock = createQueryBuilderMock([], options?.qbUserRows ?? []);
    const stopQbMock = createQueryBuilderMock([], options?.qbStopRows ?? []);

    const userRepoMock = {
        find: jest.fn().mockResolvedValue(users),
        createQueryBuilder: jest.fn().mockReturnValue(userQbMock),
    };

    const routeRepoMock: Record<string, unknown> = {
        create: jest.fn((data: Partial<Route>) => ({
            id: 'route-1',
            created_at: new Date('2026-08-01T10:00:00Z'),
            ...data,
        })),
        save:
            options?.routeSave ??
            jest.fn((r: Partial<Route>) =>
                Promise.resolve({
                    id: r.id ?? 'route-1',
                    created_at:
                        r.created_at ?? new Date('2026-08-01T10:00:00Z'),
                    ...r,
                }),
            ),
        findOne: options?.routeFindOne ?? jest.fn().mockResolvedValue(null),
        delete: options?.routeDelete ?? jest.fn().mockResolvedValue(undefined),
        increment: jest.fn().mockResolvedValue(undefined),
        count: jest.fn().mockResolvedValue(0),
        createQueryBuilder: jest.fn().mockReturnValue(routeQbMock),
    };

    if (options?.includeManager !== false) {
        routeRepoMock.manager = {
            getRepository: jest.fn().mockReturnValue(userRepoMock),
        };
    }

    const stopRepoMock = {
        create: jest.fn((data: Record<string, unknown>) => ({
            id: 'stop-1',
            ...data,
        })),
        save:
            options?.stopSave ??
            jest.fn((s: Record<string, unknown>) => Promise.resolve(s)),
        find: options?.stopFind ?? jest.fn().mockResolvedValue([]),
        delete: options?.stopDelete ?? jest.fn().mockResolvedValue(undefined),
        createQueryBuilder: jest.fn().mockReturnValue(stopQbMock),
    };

    const stayRepoMock = {
        create: jest.fn((data: Record<string, unknown>) => ({
            id: 'stay-1',
            ...data,
        })),
        save:
            options?.staySave ??
            jest.fn((s: Record<string, unknown>) => Promise.resolve(s)),
        find: options?.stayFind ?? jest.fn().mockResolvedValue([]),
        delete: options?.stayDelete ?? jest.fn().mockResolvedValue(undefined),
    };

    const routeRequirementsStore = new Map<string, RouteRequirements>(
        (options?.routeRequirements ?? []).map((r) => [r.route_id, { ...r }]),
    );
    const routeStatsStore = new Map<string, RouteStats>(
        (options?.routeStats ?? []).map((s) => [s.route_id, { ...s }]),
    );

    const routeRequirementsRepoMock = {
        create: jest.fn(
            (data: Partial<RouteRequirements>) =>
                ({ ...data }) as RouteRequirements,
        ),
        save: jest.fn((entity: RouteRequirements) => {
            const saved = { ...entity };
            routeRequirementsStore.set(saved.route_id, saved);
            return Promise.resolve(saved);
        }),
        findOne: jest.fn((opts: { where: { route_id: string } }) =>
            Promise.resolve(
                routeRequirementsStore.get(opts.where.route_id) ?? null,
            ),
        ),
        find: jest.fn((opts?: { where?: { route_id?: unknown } }) => {
            const cond = opts?.where?.route_id;
            if (typeof cond === 'string') {
                const item = routeRequirementsStore.get(cond);
                return Promise.resolve(item ? [item] : []);
            }
            const ids =
                cond &&
                typeof cond === 'object' &&
                'value' in cond &&
                Array.isArray(cond.value)
                    ? (cond as { value: string[] }).value
                    : Array.from(routeRequirementsStore.keys());
            return Promise.resolve(
                ids
                    .map((id) => routeRequirementsStore.get(id))
                    .filter((v): v is RouteRequirements => Boolean(v)),
            );
        }),
        delete: jest.fn((criteria: { route_id: string }) => {
            routeRequirementsStore.delete(criteria.route_id);
            return Promise.resolve(undefined);
        }),
    };

    const routeStatsRepoMock = {
        create: jest.fn(
            (data: Partial<RouteStats>) => ({ ...data }) as RouteStats,
        ),
        save: jest.fn((entity: RouteStats) => {
            const saved = { ...entity };
            routeStatsStore.set(saved.route_id, saved);
            return Promise.resolve(saved);
        }),
        findOne: jest.fn((opts: { where: { route_id: string } }) =>
            Promise.resolve(routeStatsStore.get(opts.where.route_id) ?? null),
        ),
        find: jest.fn((opts?: { where?: { route_id?: unknown } }) => {
            const cond = opts?.where?.route_id;
            if (typeof cond === 'string') {
                const item = routeStatsStore.get(cond);
                return Promise.resolve(item ? [item] : []);
            }
            const ids =
                cond &&
                typeof cond === 'object' &&
                'value' in cond &&
                Array.isArray(cond.value)
                    ? (cond as { value: string[] }).value
                    : Array.from(routeStatsStore.keys());
            return Promise.resolve(
                ids
                    .map((id) => routeStatsStore.get(id))
                    .filter((v): v is RouteStats => Boolean(v)),
            );
        }),
        increment: jest.fn(
            (
                criteria: { route_id: string },
                field: 'fork_count' | 'swipe_right_count' | 'swipe_left_count',
                amount: number,
            ) => {
                const existing = routeStatsStore.get(criteria.route_id) ?? {
                    route_id: criteria.route_id,
                    fork_count: 0,
                    swipe_right_count: 0,
                    swipe_left_count: 0,
                };
                existing[field] = Number(existing[field] ?? 0) + amount;
                routeStatsStore.set(criteria.route_id, existing);
                return Promise.resolve(undefined);
            },
        ),
        delete: jest.fn((criteria: { route_id: string }) => {
            routeStatsStore.delete(criteria.route_id);
            return Promise.resolve(undefined);
        }),
    };

    const placeRepoMock = {
        find: options?.placeFind ?? jest.fn().mockResolvedValue([]),
        createQueryBuilder: jest.fn().mockReturnValue(placeQbMock),
    };

    const questionRepoMock =
        options?.questionFind || options?.questionDelete
            ? {
                  find:
                      options?.questionFind ?? jest.fn().mockResolvedValue([]),
                  delete:
                      options?.questionDelete ??
                      jest.fn().mockResolvedValue(undefined),
              }
            : undefined;

    const hasDocumentMock = Boolean(
        options?.documentCreate ||
        options?.documentSave ||
        options?.documentFind ||
        options?.documentFindOne ||
        options?.documentDelete,
    );
    const documentRepoMock = hasDocumentMock
        ? {
              create:
                  options?.documentCreate ??
                  jest.fn((data: Partial<RouteDocument>) => ({
                      id: 'doc-1',
                      created_at: new Date('2026-08-05T10:00:00Z'),
                      ...data,
                  })),
              save:
                  options?.documentSave ??
                  jest.fn((d: Partial<RouteDocument>) =>
                      Promise.resolve({
                          id: d.id ?? 'doc-1',
                          created_at:
                              d.created_at ?? new Date('2026-08-05T10:00:00Z'),
                          ...d,
                      }),
                  ),
              find: options?.documentFind ?? jest.fn().mockResolvedValue([]),
              findOne:
                  options?.documentFindOne ?? jest.fn().mockResolvedValue(null),
              delete:
                  options?.documentDelete ??
                  jest.fn().mockResolvedValue(undefined),
          }
        : undefined;

    const mediaServiceMock = options?.mediaService
        ? {
              createPresignedDownloadUrl:
                  options.mediaService.createPresignedDownloadUrl,
          }
        : undefined;

    const mediaQuotaPolicyMock = options?.mediaService
        ? {
              validateStopMediaQuota:
                  options.mediaService.validateStopMediaQuota ?? jest.fn(),
          }
        : undefined;

    const placesServiceMock: Record<string, unknown> = {
        findById: jest.fn(),
        addCommunityVibes: jest.fn().mockResolvedValue(undefined),
        addCommunityWarnings: jest.fn().mockResolvedValue(undefined),
    };

    const placeEnrichmentMapperMock = {
        buildPlaceWarnings: jest.fn().mockReturnValue({
            is_closed: false,
            status_warning: null,
            opening_hours_warning: null,
            community_warning_badges: [],
            warnings: [],
        }),
    };

    const placeAutoSeedServiceMock = options?.seedTopRatedPlacesForLocations
        ? {
              seedTopRatedPlacesForLocations:
                  options.seedTopRatedPlacesForLocations,
          }
        : undefined;

    const gamificationServiceMock = {
        addRegionalPointsForRoute: jest.fn().mockResolvedValue(undefined),
        recordPlaceVisitReward: jest.fn().mockResolvedValue(undefined),
        recalculateUserTrustScore: jest.fn().mockResolvedValue(100),
    };

    const configService = new ConfigService({
        googlePlaces: { enabled: options?.googlePlacesEnabled ?? false },
    });
    const usersService = new UsersService({} as never);
    const resolvedUserRepo =
        options?.includeManager === false || options?.injectUserRepo === false
            ? undefined
            : (userRepoMock as never);

    const planningMapper = new RoutePlanningMapper();
    const quotaPolicy = new RouteQuotaPolicy(
        routeRepoMock as never,
        usersService,
        configService,
    );
    const enrichmentService = new RouteEnrichmentService(
        routeRepoMock as never,
        stopRepoMock as never,
        stayRepoMock as never,
        placeRepoMock as never,
        planningMapper,
        questionRepoMock as never,
        resolvedUserRepo,
        documentRepoMock as never,
        mediaServiceMock as never,
        placeEnrichmentMapperMock as never,
        routeRequirementsRepoMock as never,
        routeStatsRepoMock as never,
    );
    const discoveryDeckService = new RouteDiscoveryDeckService(
        routeRepoMock as never,
        stopRepoMock as never,
        placeRepoMock as never,
        configService,
        gamificationServiceMock as never,
        planningMapper,
        enrichmentService,
        resolvedUserRepo,
        placeAutoSeedServiceMock as never,
        routeStatsRepoMock as never,
    );
    const stopsService = new RouteStopsService(
        routeRepoMock as never,
        stopRepoMock as never,
        stayRepoMock as never,
        placeRepoMock as never,
        placesServiceMock as never,
        planningMapper,
        quotaPolicy,
        enrichmentService,
        routeRequirementsRepoMock as never,
        mediaQuotaPolicyMock as never,
    );
    const lifecycleService = new RouteLifecycleService(
        routeRepoMock as never,
        stopRepoMock as never,
        stayRepoMock as never,
        configService,
        usersService,
        placesServiceMock as never,
        gamificationServiceMock as never,
        planningMapper,
        quotaPolicy,
        enrichmentService,
        routeRequirementsRepoMock as never,
        routeStatsRepoMock as never,
        options?.geographyService as never,
    );
    const documentsService = new RouteDocumentsService(
        routeRepoMock as never,
        enrichmentService,
        documentRepoMock as never,
    );
    const qaService = new RouteQaService(
        routeRepoMock as never,
        enrichmentService,
        questionRepoMock as never,
    );
    const locationSyncService = new RouteLocationSyncService(
        routeRepoMock as never,
        stopRepoMock as never,
        placeRepoMock as never,
        usersService,
        gamificationServiceMock as never,
        planningMapper,
        enrichmentService,
        routeRequirementsRepoMock as never,
        routeStatsRepoMock as never,
    );
    const service = new RoutesService(
        routeRepoMock as never,
        stopRepoMock as never,
        stayRepoMock as never,
        configService,
        usersService,
        placesServiceMock as never,
        planningMapper,
        quotaPolicy,
        enrichmentService,
        questionRepoMock as never,
        documentRepoMock as never,
        routeRequirementsRepoMock as never,
        routeStatsRepoMock as never,
        mediaQuotaPolicyMock as never,
        options?.geographyService as never,
    );

    return {
        service,
        planningMapper,
        quotaPolicy,
        enrichmentService,
        discoveryDeckService,
        stopsService,
        lifecycleService,
        documentsService,
        qaService,
        locationSyncService,
        routeRepoMock,
        routeRequirementsRepoMock,
        routeStatsRepoMock,
        routeRequirementsStore,
        routeStatsStore,
        stopRepoMock,
        stayRepoMock,
        placeRepoMock,
        placesServiceMock,
        userRepoMock,
        documentRepoMock,
        mediaServiceMock,
        routeQbMock,
        placeQbMock,
        userQbMock,
        stopQbMock,
    };
}

describe('Routes Module — Mobile Sync (Entities, DTOs, Geo/Budget/Keyword Filters & Enrichment)', () => {
    describe('DTO Validations', () => {
        it('validates new planning fields in CreateRouteDto, UpdateRouteDto, and PublishRouteDto', async () => {
            const createDto = plainToInstance(CreateRouteDto, {
                title: 'Marmaris & Datça Rotası',
                continent: 'EUROPE',
                date_mode: RouteDateMode.CUSTOM_RANGE,
                flexible_period: 'İlkbahar / Sonbahar Dönemi',
                date_range_label: '14 - 18 Temmuz 2026',
                is_budget_enabled: true,
                estimated_min_budget: 15000,
                estimated_min_budget_usd: 435,
                estimated_total_budget: 25000,
                stays: [
                    {
                        stay_type: StayType.BOUTIQUE_BUNGALOW,
                        hotel_name: 'Selimiye Begonvil Butik',
                        custom_stay_label: 'Sahil Butik Otel',
                        nights_count: 3,
                    },
                ],
            });
            expect(await validate(createDto)).toHaveLength(0);

            const updateDto = plainToInstance(UpdateRouteDto, {
                continent: 'ASIA',
                date_mode: RouteDateMode.UPCOMING_WEEKEND,
                flexible_period: 'Sonbahar / Kış Kaçamağı',
                date_range_label: 'Bu Hafta Sonu',
                is_budget_enabled: false,
                estimated_min_budget: 0,
                estimated_min_budget_usd: 0,
            });
            expect(await validate(updateDto)).toHaveLength(0);

            const publishDto = plainToInstance(PublishRouteDto, {
                continent: 'EUROPE',
                date_mode: RouteDateMode.FLEXIBLE,
                flexible_period: 'İlkbahar / Sonbahar',
                date_range_label: 'Esnek Yaz Planı',
                is_budget_enabled: true,
                estimated_min_budget: 500,
                estimated_min_budget_usd: 500,
                estimated_total_budget: 1200,
                currency: 'EUR',
            });
            expect(await validate(publishDto)).toHaveLength(0);

            const seasonsLabel =
                'Yaz ve İlkbahar • Mart - Mayıs 2027 / Haziran - Ağustos 2027';
            const createSeasonsDto = plainToInstance(CreateRouteDto, {
                title: 'Uzun Mevsim & Ay/Yıl Planı',
                date_mode: RouteDateMode.SEASONS,
                flexible_period: seasonsLabel,
                date_range_label: `${seasonsLabel} (Esnek)`,
            });
            expect(await validate(createSeasonsDto)).toHaveLength(0);

            const updateSeasonsDto = plainToInstance(UpdateRouteDto, {
                date_mode: RouteDateMode.SEASONS,
                flexible_period: 'a'.repeat(120),
                date_range_label: 'b'.repeat(140),
            });
            expect(await validate(updateSeasonsDto)).toHaveLength(0);

            const publishSeasonsDto = plainToInstance(PublishRouteDto, {
                date_mode: RouteDateMode.SEASONS,
                flexible_period: seasonsLabel,
                date_range_label: `${seasonsLabel} (Esnek)`,
            });
            expect(await validate(publishSeasonsDto)).toHaveLength(0);

            const invalidFlexible = plainToInstance(CreateRouteDto, {
                title: 'Uzun Esnek Dönem Testi',
                flexible_period: 'x'.repeat(121),
                date_range_label: 'y'.repeat(141),
                estimated_min_budget: -10,
            });
            const createErrors = await validate(invalidFlexible);
            expect(createErrors.length).toBeGreaterThanOrEqual(3);

            const invalidStay = plainToInstance(CreateRouteStayInputDto, {
                stay_type: StayType.HOTEL_3_STAR,
                hotel_name: 'h'.repeat(151),
                custom_stay_label: 'c'.repeat(101),
            });
            const stayErrors = await validate(invalidStay);
            expect(stayErrors).toHaveLength(2);
        });

        it('validates DiscoveryDeckQueryDto new filters including q, continents, regions, min_budget, ACTIVITY and STAY', async () => {
            const validStayQuery = plainToInstance(DiscoveryDeckQueryDto, {
                q: 'Roma müze',
                continents: 'EUROPE,ASIA',
                regions: 'western_europe,scandinavia',
                min_budget: '5000',
                max_budget: '35000',
                ui_category: 'STAY',
            });
            expect(validStayQuery.min_budget).toBe(5000);
            expect(await validate(validStayQuery)).toHaveLength(0);

            const validActivityQuery = plainToInstance(DiscoveryDeckQueryDto, {
                ui_category: 'ACTIVITY',
            });
            expect(await validate(validActivityQuery)).toHaveLength(0);

            const invalidQuery = plainToInstance(DiscoveryDeckQueryDto, {
                min_budget: -100,
                ui_category: 'INVALID_CATEGORY',
            });
            const errors = await validate(invalidQuery);
            expect(errors).toHaveLength(2);
        });
    });

    describe('Helper Lookups (Continent, Country Names, Date Text & Author Map)', () => {
        it('resolves route continent from explicit input or country metadata', () => {
            const { planningMapper } = createRoutesServiceHarness();

            expect(planningMapper.resolveRouteContinent(['TR'], 'ASIA')).toBe(
                'ASIA',
            );
            expect(planningMapper.resolveRouteContinent(['DE'], 'Avrupa')).toBe(
                'EUROPE',
            );
            expect(planningMapper.resolveRouteContinent(['JP'], null)).toBe(
                'ASIA',
            );
            expect(
                planningMapper.resolveRouteContinent(['İtalya'], 'GLOBAL'),
            ).toBe('EUROPE');
            expect(planningMapper.resolveRouteContinent([], null)).toBeNull();
        });

        it('translates country codes and aliases into Turkish catalog names', () => {
            const { planningMapper } = createRoutesServiceHarness();

            expect(
                planningMapper.resolveRouteCountryNames([
                    'TR',
                    'Italy',
                    'Almanya',
                    'TR',
                    'CustomLand',
                ]),
            ).toEqual(['Türkiye', 'İtalya', 'Almanya', 'CustomLand']);
        });

        it('formats date_range_text in priority order: date_range_label -> start/end dates -> flexible_period -> date_mode', () => {
            const { planningMapper } = createRoutesServiceHarness();

            expect(
                planningMapper.formatDateRangeText({
                    date_range_label: '12 - 19 Ağustos 2026',
                    start_date: new Date('2026-08-01'),
                    end_date: new Date('2026-08-05'),
                    flexible_period: 'Yaz',
                    date_mode: RouteDateMode.CUSTOM_RANGE,
                }),
            ).toBe('12 - 19 Ağustos 2026');

            expect(
                planningMapper.formatDateRangeText({
                    date_range_label: null,
                    start_date: new Date('2026-08-12'),
                    end_date: new Date('2026-08-19'),
                    flexible_period: 'Yaz',
                    date_mode: RouteDateMode.CUSTOM_RANGE,
                }),
            ).toBe('12 - 19 Ağustos 2026');

            expect(
                planningMapper.formatDateRangeText({
                    date_range_label: null,
                    start_date: new Date('2026-07-28'),
                    end_date: new Date('2026-08-03'),
                    flexible_period: null,
                    date_mode: RouteDateMode.CUSTOM_RANGE,
                }),
            ).toBe('28 Temmuz - 3 Ağustos 2026');

            expect(
                planningMapper.formatDateRangeText({
                    date_range_label: null,
                    start_date: null,
                    end_date: null,
                    flexible_period: 'İlkbahar / Sonbahar',
                    date_mode: RouteDateMode.FLEXIBLE,
                }),
            ).toBe('İlkbahar / Sonbahar');

            expect(
                planningMapper.formatDateRangeText({
                    date_range_label: null,
                    start_date: null,
                    end_date: null,
                    flexible_period: null,
                    date_mode: RouteDateMode.UPCOMING_WEEKEND,
                }),
            ).toBe('Bu Hafta Sonu');

            expect(
                planningMapper.formatDateRangeText({
                    date_range_label: null,
                    start_date: null,
                    end_date: null,
                    flexible_period:
                        'Yaz ve İlkbahar • Mart - Mayıs 2027 / Haziran - Ağustos 2027',
                    date_mode: RouteDateMode.SEASONS,
                }),
            ).toBe(
                'Yaz ve İlkbahar • Mart - Mayıs 2027 / Haziran - Ağustos 2027',
            );

            expect(
                planningMapper.formatDateRangeText({
                    date_range_label: null,
                    start_date: null,
                    end_date: null,
                    flexible_period: null,
                    date_mode: RouteDateMode.SEASONS,
                }),
            ).toBe('Mevsimler Esnek');
        });

        it('returns empty Map safely when routeRepo.manager is unavailable and resolves rank_label when present', async () => {
            const withoutManager = createRoutesServiceHarness({
                includeManager: false,
            });
            const emptyMap =
                await withoutManager.enrichmentService.resolveAuthorMap(['u1']);
            expect(emptyMap.size).toBe(0);

            const authorUser = {
                id: 'u1',
                username: 'furkan_yolda',
                display_name: 'Furkan Güner',
                avatar_url: 'https://cdn.example.com/a.jpg',
                global_rank: GlobalRank.MASTER_OF_ROUTES,
            } as User;

            const withManager = createRoutesServiceHarness({
                users: [authorUser],
            });
            const authorMap =
                await withManager.enrichmentService.resolveAuthorMap([
                    'u1',
                    'u1',
                ]);
            expect(authorMap.get('u1')).toEqual({
                id: 'u1',
                username: 'furkan_yolda',
                display_name: 'Furkan Güner',
                avatar_url: 'https://cdn.example.com/a.jpg',
                global_rank: GlobalRank.MASTER_OF_ROUTES,
                rank_label: GLOBAL_RANK_LABELS[GlobalRank.MASTER_OF_ROUTES],
            });
        });
    });

    describe('Route Persistence (createDraftRoute, updateRoute, addStayToRoute, publishRoute)', () => {
        const user = {
            id: 'user-1',
            username: 'furkan_yolda',
            display_name: 'Furkan Güner',
            avatar_url: 'https://cdn.example.com/avatar.png',
            global_rank: GlobalRank.ELITE_TRAVELER,
            subscription_tier: SubscriptionTier.PREMIUM,
            subscription_expires_at: null,
        } as User;

        it('persists continent, date_mode, date_range_label, budget flags/min, and stay hotel_name/custom_stay_label on createDraftRoute', async () => {
            let storedRoute: Route | null = null;
            const storedStays: Record<string, unknown>[] = [];

            const { service, routeRequirementsStore, routeStatsStore } =
                createRoutesServiceHarness({
                    users: [user],
                    routeSave: jest.fn((r: Route) => {
                        storedRoute = {
                            ...r,
                            id: 'route-created-1',
                            created_at: new Date('2026-08-01T10:00:00Z'),
                        };
                        return Promise.resolve(storedRoute);
                    }),
                    routeFindOne: jest.fn(() => Promise.resolve(storedRoute)),
                    staySave: jest.fn((st: Record<string, unknown>) => {
                        storedStays.push(st);
                        return Promise.resolve(st);
                    }),
                    stayFind: jest.fn(() => Promise.resolve(storedStays)),
                });

            const details = await service.createDraftRoute(user, {
                title: 'İtalya & Fransa Turu',
                countries: ['IT', 'FR'],
                cities: ['Roma', 'Nice'],
                date_mode: RouteDateMode.FLEXIBLE,
                flexible_period: 'İlkbahar / Sonbahar',
                date_range_label: 'Esnek 7 Günlük Plan',
                is_budget_enabled: true,
                currency: 'EUR',
                estimated_min_budget: 1000,
                estimated_total_budget: 2000,
                stays: [
                    {
                        stay_type: StayType.BOUTIQUE_BUNGALOW,
                        hotel_name: 'Villa Bellagio',
                        custom_stay_label: 'Sahil Butik Otel',
                        nights_count: 3,
                    },
                ],
            });

            expect(storedRoute).not.toBeNull();
            expect(storedRoute!.continent).toBe('EUROPE');
            expect(storedRoute!.date_mode).toBe(RouteDateMode.FLEXIBLE);
            expect(storedRoute!.flexible_period).toBe('İlkbahar / Sonbahar');
            expect(storedRoute!.date_range_label).toBe('Esnek 7 Günlük Plan');
            const storedReq = routeRequirementsStore.get(storedRoute!.id);
            expect(storedReq?.is_budget_enabled).toBe(true);
            expect(storedReq?.estimated_min_budget).toBe(1000);
            expect(storedReq?.estimated_min_budget_usd).toBe(1086.96);
            expect(routeStatsStore.get(storedRoute!.id)).toEqual({
                route_id: storedRoute!.id,
                fork_count: 0,
                swipe_right_count: 0,
                swipe_left_count: 0,
            });

            expect(details.continent).toBe('EUROPE');
            expect(details.country_names).toEqual(['İtalya', 'Fransa']);
            expect(details.local_currency_symbol).toBe('€');
            expect(details.stays[0].stay_type_label).toBe('Sahil Butik Otel');
            expect(details.stays[0].region_or_hotel_name).toBe(
                'Villa Bellagio',
            );
        });

        it('updates continent, date_mode, date_range_label, budget range in updateRoute and saves stay labels in addStayToRoute', async () => {
            const existingRoute = {
                id: 'route-upd-1',
                user_id: user.id,
                title: 'Taslak Rota',
                status: RouteStatus.DRAFT,
                was_published: false,
                continent: 'EUROPE',
                countries: ['TR'],
                cities: ['İzmir'],
                date_mode: RouteDateMode.FLEXIBLE,
                start_date: null,
                end_date: null,
                flexible_period: null,
                date_range_label: null,
                is_budget_enabled: true,
                currency: 'TRY',
                estimated_min_budget: null,
                estimated_min_budget_usd: null,
                estimated_total_budget: null,
                estimated_total_budget_usd: null,
                budget_breakdown: {},
                created_at: new Date('2026-08-01T10:00:00Z'),
            } as unknown as Route;

            const { service, stopsService, stayRepoMock } =
                createRoutesServiceHarness({
                    users: [user],
                    routeFindOne: jest.fn().mockResolvedValue(existingRoute),
                    routeSave: jest.fn((r: Route) => Promise.resolve(r)),
                });

            const updated = await service.updateRoute(user, existingRoute.id, {
                countries: ['JP'],
                date_mode: RouteDateMode.CUSTOM_RANGE,
                date_range_label: '10 - 20 Ekim 2026',
                is_budget_enabled: false,
                currency: 'USD',
                estimated_min_budget: 2500,
                estimated_total_budget: 4500,
            });

            expect(updated.continent).toBe('ASIA');
            expect(updated.date_mode).toBe(RouteDateMode.CUSTOM_RANGE);
            expect(updated.date_range_label).toBe('10 - 20 Ekim 2026');
            expect(updated.is_budget_enabled).toBe(false);
            expect(updated.estimated_min_budget).toBe(2500);
            expect(updated.estimated_min_budget_usd).toBe(2500);
            expect(updated.local_currency_symbol).toBe('$');

            const stay = await stopsService.addStayToRoute(
                user,
                existingRoute.id,
                {
                    stay_type: StayType.HOTEL_5_STAR,
                    hotel_name: 'Park Hyatt Tokyo',
                    custom_stay_label: 'Şehir Oteli',
                    nights_count: 4,
                },
            );
            expect(stayRepoMock.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    hotel_name: 'Park Hyatt Tokyo',
                    custom_stay_label: 'Şehir Oteli',
                }),
            );
            expect(stay.hotel_name).toBe('Park Hyatt Tokyo');
            expect(stay.custom_stay_label).toBe('Şehir Oteli');
        });

        it('persists new planning fields and stays on publishRoute', async () => {
            const draftRoute = {
                id: 'route-pub-1',
                user_id: user.id,
                title: 'Yunanistan Adaları',
                status: RouteStatus.DRAFT,
                was_published: false,
                continent: null,
                countries: ['GR'],
                cities: ['Atina'],
                date_mode: RouteDateMode.FLEXIBLE,
                start_date: null,
                end_date: null,
                flexible_period: null,
                date_range_label: null,
                is_budget_enabled: true,
                currency: 'EUR',
                estimated_min_budget: null,
                estimated_min_budget_usd: null,
                estimated_total_budget: null,
                estimated_total_budget_usd: null,
                budget_breakdown: {},
                featured_media_urls: [],
                created_at: new Date('2026-08-01T10:00:00Z'),
            } as unknown as Route;

            const savedStays: Record<string, unknown>[] = [];
            const { lifecycleService } = createRoutesServiceHarness({
                users: [user],
                routeFindOne: jest.fn().mockResolvedValue(draftRoute),
                routeSave: jest.fn((r: Route) => Promise.resolve(r)),
                stopFind: jest.fn().mockResolvedValue([
                    {
                        id: 'stop-pub-1',
                        route_id: draftRoute.id,
                        place_id: 'place-1',
                        order_index: 0,
                        rating: 5,
                        verification_type: VerificationType.GEO_VERIFIED,
                        media_urls: ['https://cdn.example.com/1.jpg'],
                    },
                ]),
                placeFind: jest.fn().mockResolvedValue([
                    {
                        id: 'place-1',
                        default_name: 'Akropolis',
                        city: 'Atina',
                        ui_category: UiCategory.DESTINATION,
                        status: PlaceStatus.ACTIVE,
                        community_warnings: {},
                    },
                ]),
                staySave: jest.fn((s: Record<string, unknown>) => {
                    savedStays.push(s);
                    return Promise.resolve(s);
                }),
                stayFind: jest.fn(() => Promise.resolve(savedStays)),
            });

            const published = await lifecycleService.publishRoute(
                user,
                draftRoute.id,
                {
                    date_mode: RouteDateMode.UPCOMING_WEEKEND,
                    flexible_period: 'Sonbahar Hafta Sonu',
                    date_range_label: '16 - 18 Ekim 2026',
                    is_budget_enabled: true,
                    estimated_min_budget: 400,
                    estimated_total_budget: 750,
                    currency: 'EUR',
                    stays: [
                        {
                            stay_type: StayType.HOSTEL_PENSION,
                            hotel_name: 'Acropolis View Pansiyon',
                            custom_stay_label: 'Manzaralı Pansiyon',
                            nights_count: 2,
                        },
                    ],
                },
            );

            expect(published.continent).toBe('EUROPE');
            expect(published.date_mode).toBe(RouteDateMode.UPCOMING_WEEKEND);
            expect(published.flexible_period).toBe('Sonbahar Hafta Sonu');
            expect(published.date_range_label).toBe('16 - 18 Ekim 2026');
            expect(published.estimated_min_budget).toBe(400);
            expect(published.estimated_min_budget_usd).toBe(434.78);
            expect(published.stays[0].stay_type_label).toBe(
                'Manzaralı Pansiyon',
            );
            expect(published.stays[0].region_or_hotel_name).toBe(
                'Acropolis View Pansiyon',
            );
        });

        it('persists RouteDateMode.SEASONS with long flexible_period and date_range_label in createDraftRoute and updateRoute', async () => {
            let storedRoute: Route | null = null;
            const seasonsLabel =
                'Yaz ve İlkbahar • Mart - Mayıs 2027 / Haziran - Ağustos 2027';

            const { service } = createRoutesServiceHarness({
                users: [user],
                routeSave: jest.fn((r: Route) => {
                    storedRoute = {
                        ...r,
                        id: r.id ?? 'route-seasons-1',
                        created_at:
                            r.created_at ?? new Date('2026-08-01T10:00:00Z'),
                    };
                    return Promise.resolve(storedRoute);
                }),
                routeFindOne: jest.fn(() => Promise.resolve(storedRoute)),
            });

            const created = await service.createDraftRoute(user, {
                title: 'Balkanlar Mevsim Rotası',
                countries: ['GR'],
                date_mode: RouteDateMode.SEASONS,
                flexible_period: seasonsLabel,
                date_range_label: `${seasonsLabel} • Plan`,
            });

            expect(created.date_mode).toBe(RouteDateMode.SEASONS);
            expect(created.flexible_period).toBe(seasonsLabel);
            expect(created.date_range_label).toBe(`${seasonsLabel} • Plan`);
            expect(created.date_range_text).toBe(`${seasonsLabel} • Plan`);

            const updated = await service.updateRoute(user, 'route-seasons-1', {
                date_mode: RouteDateMode.SEASONS,
                flexible_period: 'Kış • Aralık - Şubat 2027',
                date_range_label: null as unknown as string,
            });

            expect(updated.date_mode).toBe(RouteDateMode.SEASONS);
            expect(updated.date_range_text).toBe('Kış • Aralık - Şubat 2027');
        });

        it('validates CURRENT_OR_PAST_TRIP (today in range when dates provided) and CUSTOM_RANGE date order', async () => {
            const isoDayOffset = (offsetDays: number) => {
                const now = new Date();
                const d = new Date(
                    Date.UTC(
                        now.getUTCFullYear(),
                        now.getUTCMonth(),
                        now.getUTCDate() + offsetDays,
                    ),
                );
                return d.toISOString().slice(0, 10);
            };

            const yesterday = isoDayOffset(-1);
            const tomorrow = isoDayOffset(1);
            const pastStart = isoDayOffset(-10);
            const pastEnd = isoDayOffset(-3);
            const futureStart = isoDayOffset(3);
            const futureEnd = isoDayOffset(10);

            let storedRoute: Route | null = null;
            const { service, lifecycleService } = createRoutesServiceHarness({
                users: [user],
                routeSave: jest.fn((r: Route) => {
                    storedRoute = {
                        ...r,
                        id: r.id ?? 'route-date-val-1',
                        created_at:
                            r.created_at ?? new Date('2026-08-01T10:00:00Z'),
                    };
                    return Promise.resolve(storedRoute);
                }),
                routeFindOne: jest.fn(() => Promise.resolve(storedRoute)),
                stopFind: jest.fn().mockResolvedValue([
                    {
                        id: 'stop-date-1',
                        route_id: 'route-date-val-1',
                        place_id: 'place-1',
                        order_index: 0,
                        rating: 5,
                        verification_type: VerificationType.GEO_VERIFIED,
                        media_urls: [],
                    },
                ]),
                placeFind: jest.fn().mockResolvedValue([
                    {
                        id: 'place-1',
                        default_name: 'Kapadokya',
                        city: 'Nevşehir',
                        ui_category: UiCategory.DESTINATION,
                        status: PlaceStatus.ACTIVE,
                        community_warnings: {},
                    },
                ]),
            });

            // 1. CURRENT_OR_PAST_TRIP tarih verilmeden oluşturulabilmeli
            const noDatesCurrentTrip = await service.createDraftRoute(user, {
                title: 'Tarihsiz Anlık Gezi',
                date_mode: RouteDateMode.CURRENT_OR_PAST_TRIP,
            });
            expect(noDatesCurrentTrip.date_mode).toBe(
                RouteDateMode.CURRENT_OR_PAST_TRIP,
            );

            // 2. CURRENT_OR_PAST_TRIP bugünü kapsayan aralıkta geçmeli
            const validCurrentTrip = await service.createDraftRoute(user, {
                title: 'Bugünü Kapsayan Anlık Gezi',
                date_mode: RouteDateMode.CURRENT_OR_PAST_TRIP,
                start_date: yesterday,
                end_date: tomorrow,
            });
            expect(validCurrentTrip.date_mode).toBe(
                RouteDateMode.CURRENT_OR_PAST_TRIP,
            );

            // 3. CURRENT_OR_PAST_TRIP bugünü kapsamayan geçmiş veya gelecek aralıkta hata vermeli
            await expect(
                service.createDraftRoute(user, {
                    title: 'Geçmiş Anlık Gezi',
                    date_mode: RouteDateMode.CURRENT_OR_PAST_TRIP,
                    start_date: pastStart,
                    end_date: pastEnd,
                }),
            ).rejects.toThrow(BadRequestException);

            await expect(
                service.updateRoute(user, validCurrentTrip.id, {
                    date_mode: RouteDateMode.CURRENT_OR_PAST_TRIP,
                    start_date: futureStart,
                    end_date: futureEnd,
                }),
            ).rejects.toThrow(BadRequestException);

            // 4. CUSTOM_RANGE başlangıç > bitiş durumunda createDraftRoute, updateRoute ve publishRoute hata vermeli
            await expect(
                service.createDraftRoute(user, {
                    title: 'Ters Tarihli Özel Aralık',
                    date_mode: RouteDateMode.CUSTOM_RANGE,
                    start_date: futureEnd,
                    end_date: futureStart,
                }),
            ).rejects.toThrow(BadRequestException);

            const validCustom = await service.createDraftRoute(user, {
                title: 'Geçerli Özel Aralık',
                date_mode: RouteDateMode.CUSTOM_RANGE,
                start_date: futureStart,
                end_date: futureEnd,
            });
            expect(validCustom.date_mode).toBe(RouteDateMode.CUSTOM_RANGE);

            await expect(
                service.updateRoute(user, validCustom.id, {
                    date_mode: RouteDateMode.CUSTOM_RANGE,
                    start_date: futureEnd,
                    end_date: futureStart,
                }),
            ).rejects.toThrow(BadRequestException);

            // Mevcut bir rotada tarihler geçmişte kalmışsa publish sırasında CURRENT_OR_PAST_TRIP'e çevrilirse hata vermeli
            storedRoute = {
                ...(storedRoute as Route),
                date_mode: RouteDateMode.CUSTOM_RANGE,
                start_date: new Date(pastStart),
                end_date: new Date(pastEnd),
                estimated_total_budget: 1000,
            };

            await expect(
                lifecycleService.publishRoute(user, validCustom.id, {
                    date_mode: RouteDateMode.CURRENT_OR_PAST_TRIP,
                }),
            ).rejects.toThrow(BadRequestException);
        });
    });

    describe('Discovery Deck Filtering & Feed Card Enrichment', () => {
        it('applies continents, regions, countries, cities, q, min_budget, max_budget, and normalized ui_category in ROUTES mode and enriches items', async () => {
            const authorUser = {
                id: 'author-1',
                username: 'furkan_yolda',
                display_name: 'Furkan Güner',
                avatar_url: 'https://cdn.example.com/furkan.jpg',
                global_rank: GlobalRank.MASTER_OF_ROUTES,
            } as User;

            const route = {
                id: 'route-feed-1',
                user_id: authorUser.id,
                title: 'Marmaris Turu',
                description: 'Ege koyları ve doğa yürüyüşü',
                status: RouteStatus.PUBLISHED,
                continent: null,
                countries: ['TR'],
                cities: ['Marmaris', 'Fethiye'],
                date_mode: RouteDateMode.CUSTOM_RANGE,
                start_date: new Date('2026-07-14'),
                end_date: new Date('2026-07-18'),
                flexible_period: null,
                date_range_label: null,
                currency: 'TRY',
                estimated_min_budget: 15000,
                estimated_total_budget: 23460,
                created_at: new Date('2026-07-01T10:00:00Z'),
            } as unknown as Route;

            const { discoveryDeckService, routeQbMock } =
                createRoutesServiceHarness({
                    users: [authorUser],
                    qbRoutes: [route],
                    stopFind: jest.fn().mockResolvedValue([
                        {
                            id: 's1',
                            route_id: route.id,
                            place_id: 'p1',
                            order_index: 0,
                        },
                    ]),
                    placeFind: jest.fn().mockResolvedValue([
                        {
                            id: 'p1',
                            default_name: 'Yuvarlakçay',
                            city: 'Köyceğiz',
                            ui_category: UiCategory.ACTIVITY,
                        },
                    ]),
                });

            const result = await discoveryDeckService.getDiscoveryDeck({
                mode: 'ROUTES',
                continents: 'EUROPE,ASIA',
                regions: 'turkey_aegean,southern_europe_med',
                countries: 'TR,IT',
                cities: 'Marmaris,Roma',
                q: 'Türkiye',
                min_budget: 10000,
                max_budget: 30000,
                ui_category: 'STAY',
            });

            const whereCalls = routeQbMock.andWhere.mock.calls.map(
                (call: [string, Record<string, unknown>?]) => ({
                    sql: call[0],
                    params: call[1],
                }),
            );

            expect(
                whereCalls.some(
                    (c) =>
                        c.sql.includes(
                            'estimated_total_budget_usd >= :minBudgetUsd',
                        ) && c.params?.minBudgetUsd === 10000,
                ),
            ).toBe(true);
            expect(
                whereCalls.some(
                    (c) =>
                        c.sql.includes(
                            'estimated_total_budget_usd <= :maxBudgetUsd',
                        ) && c.params?.maxBudgetUsd === 30000,
                ),
            ).toBe(true);
            expect(
                whereCalls.some(
                    (c) =>
                        c.sql.includes('selectedContinents') &&
                        Array.isArray(c.params?.selectedContinents) &&
                        (c.params?.selectedContinents as string[]).includes(
                            'EUROPE',
                        ) &&
                        (c.params?.selectedContinents as string[]).includes(
                            'ASIA',
                        ),
                ),
            ).toBe(true);
            expect(
                whereCalls.some(
                    (c) =>
                        c.sql.includes('regionCountryCodes') &&
                        (c.params?.regionCountryCodes as string[]).includes(
                            'TR',
                        ) &&
                        (c.params?.regionCountryCodes as string[]).includes(
                            'IT',
                        ),
                ),
            ).toBe(true);
            expect(
                whereCalls.some(
                    (c) =>
                        c.sql.includes('route.title ILIKE :qPattern') &&
                        c.sql.includes('place.default_name ILIKE :qPattern') &&
                        c.sql.includes('place.city ILIKE :qPattern') &&
                        (c.params?.qCountryCodes as string[]).includes('TR'),
                ),
            ).toBe(true);
            expect(
                whereCalls.some(
                    (c) =>
                        c.sql.includes('place.ui_category = :uiCategory') &&
                        c.params?.uiCategory === UiCategory.ACCOMMODATION,
                ),
            ).toBe(true);

            expect(result.count).toBe(1);
            const item = result.items[0] as Record<string, unknown>;
            expect(item.author).toEqual({
                id: 'author-1',
                username: 'furkan_yolda',
                display_name: 'Furkan Güner',
                avatar_url: 'https://cdn.example.com/furkan.jpg',
                global_rank: GlobalRank.MASTER_OF_ROUTES,
                rank_label: 'Master of Routes',
            });
            expect(item.continent).toBe('EUROPE');
            expect(item.country_names).toEqual(['Türkiye']);
            expect(item.date_range_text).toBe('14 - 18 Temmuz 2026');
            expect(item.local_currency_symbol).toBe('₺');
            expect(item.preview_place_names).toEqual(['Yuvarlakçay']);
        });

        it('supports ACTIVITY, STAY normalization, regions, and q in PLACES mode and handles unknown regions safely', async () => {
            const { discoveryDeckService, placeQbMock, routeQbMock } =
                createRoutesServiceHarness();

            await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                regions: 'western_europe',
                q: 'Paris',
                ui_category: 'ACTIVITY',
            });

            const placeCalls = placeQbMock.andWhere.mock.calls.map(
                (call: [string, Record<string, unknown>?]) => ({
                    sql: call[0],
                    params: call[1],
                }),
            );
            expect(
                placeCalls.some(
                    (c) =>
                        c.sql.includes('place.ui_category = :uiCategory') &&
                        c.params?.uiCategory === UiCategory.ACTIVITY,
                ),
            ).toBe(true);
            expect(
                placeCalls.some(
                    (c) =>
                        c.sql.includes('regionCountryCodes') &&
                        (c.params?.regionCountryCodes as string[]).includes(
                            'FR',
                        ),
                ),
            ).toBe(true);
            expect(
                placeCalls.some((c) =>
                    c.sql.includes('place.default_name ILIKE :qPattern'),
                ),
            ).toBe(true);

            await discoveryDeckService.getDiscoveryDeck({
                mode: 'ROUTES',
                regions: 'non_existent_region_xyz',
            });
            expect(routeQbMock.andWhere).toHaveBeenCalledWith('1 = 0');
        });

        it('filters PLACES deck by multi-select deck_categories (google types, OR) and ignores unknown tokens', async () => {
            const { discoveryDeckService, placeQbMock } =
                createRoutesServiceHarness();

            await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                deck_categories: 'museum_art, RESTAURANT,BOGUS,RESTAURANT',
            });

            const deckCategoryCall = placeQbMock.andWhere.mock.calls.find(
                (call: [string, Record<string, unknown>?]) =>
                    call[0].includes('deckCategoryTypes'),
            ) as [string, { deckCategoryTypes?: string[] }] | undefined;

            expect(deckCategoryCall).toBeDefined();
            expect(deckCategoryCall?.[1]?.deckCategoryTypes).toEqual(
                expect.arrayContaining(['museum', 'art_gallery', 'restaurant']),
            );
            expect(deckCategoryCall?.[1]?.deckCategoryTypes).not.toContain(
                'cafe',
            );
            expect(deckCategoryCall?.[0]).toContain(
                "LOWER(dc) LIKE '%\\_museum' ESCAPE '\\'",
            );
            expect(deckCategoryCall?.[0]).toContain(
                "LOWER(dc) LIKE '%\\_restaurant' ESCAPE '\\'",
            );

            placeQbMock.andWhere.mockClear();
            await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                deck_categories: 'BOGUS',
            });
            expect(
                placeQbMock.andWhere.mock.calls.some(
                    (call: [string, Record<string, unknown>?]) =>
                        call[0].includes('deckCategoryTypes'),
                ),
            ).toBe(false);
        });

        it('expands city/cities filters with bilingual TR/EN variants (Roma<->Rome, İstanbul<->Istanbul, Atina<->Athens) in ROUTES and PLACES modes', async () => {
            const { discoveryDeckService, routeQbMock, placeQbMock } =
                createRoutesServiceHarness();

            await discoveryDeckService.getDiscoveryDeck({
                mode: 'ROUTES',
                cities: 'Roma,İstanbul',
            });

            const routeCityCall = routeQbMock.andWhere.mock.calls.find(
                (call: [string, Record<string, unknown>?]) =>
                    call[0].includes(
                        'LOWER(place.city) IN (:...requestedCities)',
                    ),
            ) as [string, { requestedCities?: string[] }] | undefined;

            expect(routeCityCall).toBeDefined();
            expect(routeCityCall?.[0]).toContain('route.cities');
            expect(routeCityCall?.[1]?.requestedCities).toEqual(
                expect.arrayContaining(['roma', 'rome', 'istanbul']),
            );

            await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                city: 'Atina',
            });

            const placeCityCall = placeQbMock.andWhere.mock.calls.find(
                (call: [string, Record<string, unknown>?]) =>
                    call[0].includes(
                        'LOWER(place.city) IN (:...requestedCities)',
                    ),
            ) as [string, { requestedCities?: string[] }] | undefined;

            expect(placeCityCall).toBeDefined();
            expect(placeCityCall?.[1]?.requestedCities).toEqual(
                expect.arrayContaining(['atina', 'athens']),
            );
        });

        it('validates offset, min_budget_usd, max_budget_usd in DiscoveryDeckQueryDto and applies USD budget & offset pagination in ROUTES mode', async () => {
            const validDto = plainToInstance(DiscoveryDeckQueryDto, {
                mode: 'ROUTES',
                offset: '10',
                limit: '10',
                min_budget_usd: '250',
                max_budget_usd: '1200',
            });
            expect(validDto.offset).toBe(10);
            expect(validDto.limit).toBe(10);
            expect(validDto.min_budget_usd).toBe(250);
            expect(validDto.max_budget_usd).toBe(1200);
            expect(await validate(validDto)).toHaveLength(0);

            const invalidDto = plainToInstance(DiscoveryDeckQueryDto, {
                offset: '-5',
                min_budget_usd: '-10',
                max_budget_usd: '-1',
            });
            expect(await validate(invalidDto)).toHaveLength(3);

            const pageRoutes = Array.from({ length: 10 }, (_, idx) => ({
                id: `route-page-${idx + 11}`,
                user_id: 'author-1',
                title: `Rota ${idx + 11}`,
                status: RouteStatus.PUBLISHED,
                countries: ['IT'],
                cities: ['Roma'],
                currency: 'EUR',
                estimated_total_budget: 700,
                estimated_total_budget_usd: 760,
                created_at: new Date('2026-07-01T10:00:00Z'),
            })) as unknown as Route[];

            const { discoveryDeckService, routeQbMock } =
                createRoutesServiceHarness({
                    qbRoutes: pageRoutes,
                    qbRoutesTotalCount: 25,
                });

            const page2 = await discoveryDeckService.getDiscoveryDeck({
                mode: 'ROUTES',
                offset: 10,
                limit: 10,
                min_budget: 99999, // overridden by min_budget_usd
                min_budget_usd: 250,
                max_budget_usd: 1200,
            });

            expect(routeQbMock.skip).toHaveBeenCalledWith(10);
            expect(routeQbMock.take).toHaveBeenCalledWith(10);
            expect(routeQbMock.getManyAndCount).toHaveBeenCalledTimes(1);

            const whereCalls = routeQbMock.andWhere.mock.calls.map(
                (call: [string, Record<string, unknown>?]) => ({
                    sql: call[0],
                    params: call[1],
                }),
            );
            expect(
                whereCalls.some(
                    (c) =>
                        c.sql.includes(
                            'route_req.estimated_total_budget_usd >= :minBudgetUsd',
                        ) && c.params?.minBudgetUsd === 250,
                ),
            ).toBe(true);
            expect(
                whereCalls.some(
                    (c) =>
                        c.sql.includes(
                            'route_req.estimated_total_budget_usd <= :maxBudgetUsd',
                        ) && c.params?.maxBudgetUsd === 1200,
                ),
            ).toBe(true);

            expect(page2.count).toBe(10);
            expect(page2.total_count).toBe(25);
            expect(page2.offset).toBe(10);
            expect(page2.limit).toBe(10);
            expect(page2.has_more).toBe(true);
            expect(page2.next_offset).toBe(20);

            // Final page (offset: 20, limit: 10, 5 remaining out of 25 -> has_more: false, next_offset: null)
            const { discoveryDeckService: lastPageDeckService } =
                createRoutesServiceHarness({
                    qbRoutes: pageRoutes.slice(0, 5),
                    qbRoutesTotalCount: 25,
                });
            const lastPage = await lastPageDeckService.getDiscoveryDeck({
                mode: 'ROUTES',
                offset: 20,
                limit: 10,
            });
            expect(lastPage.count).toBe(5);
            expect(lastPage.total_count).toBe(25);
            expect(lastPage.offset).toBe(20);
            expect(lastPage.limit).toBe(10);
            expect(lastPage.has_more).toBe(false);
            expect(lastPage.next_offset).toBeNull();
        });

        it('selects joined route_stats sort columns in ROUTES mode to prevent TypeORM distinctAlias pagination errors', async () => {
            const { discoveryDeckService, routeQbMock } =
                createRoutesServiceHarness({
                    qbRoutes: [],
                    qbRoutesTotalCount: 0,
                });

            await discoveryDeckService.getDiscoveryDeck({
                mode: 'ROUTES',
                offset: 0,
                limit: 10,
            });

            expect(routeQbMock.addSelect).toHaveBeenCalledWith([
                'route_stats.fork_count',
                'route_stats.swipe_right_count',
            ]);
            expect(routeQbMock.skip).toHaveBeenCalledWith(0);
            expect(routeQbMock.take).toHaveBeenCalledWith(10);
        });
    });

    describe('Route Details & Q&A Enrichment', () => {
        it('enriches getRouteDetails with author, stops top-level fields, stays labels/names, and Q&A asker usernames', async () => {
            const owner = {
                id: 'owner-1',
                username: 'kaan_geziyor',
                display_name: 'Kaan Demir',
                avatar_url: 'https://cdn.example.com/kaan.jpg',
                global_rank: GlobalRank.ELITE_TRAVELER,
            } as User;

            const asker = {
                id: 'asker-1',
                username: 'burak_rota',
                display_name: 'Burak Yılmaz',
                avatar_url: null,
                global_rank: GlobalRank.WANDERER,
            } as User;

            const route = {
                id: 'route-det-1',
                user_id: owner.id,
                title: 'Berlin & Brüksel',
                status: RouteStatus.PUBLISHED,
                continent: null,
                countries: ['DE', 'BE'],
                cities: ['Berlin', 'Brüksel'],
                date_mode: RouteDateMode.FLEXIBLE,
                start_date: null,
                end_date: null,
                flexible_period: 'İlkbahar / Sonbahar',
                date_range_label: null,
                currency: 'EUR',
                is_qa_enabled: true,
                created_at: new Date('2026-08-01T10:00:00Z'),
            } as unknown as Route;

            const { enrichmentService } = createRoutesServiceHarness({
                users: [owner, asker],
                routeFindOne: jest.fn().mockResolvedValue(route),
                routeRequirements: [
                    {
                        route_id: route.id,
                        departure_country_code: null,
                        departure_city: null,
                        adults_count: 1,
                        children_count: 0,
                        travelers_count: 1,
                        accommodation_types: [],
                        transport_types: [],
                        is_budget_enabled: true,
                        currency: 'EUR',
                        estimated_min_budget: null,
                        estimated_min_budget_usd: null,
                        estimated_total_budget: null,
                        estimated_total_budget_usd: null,
                        budget_breakdown: {},
                    },
                ],
                stopFind: jest.fn().mockResolvedValue([
                    {
                        id: 'stop-1',
                        route_id: route.id,
                        place_id: 'place-stop-1',
                        order_index: 0,
                        media_urls: ['https://cdn.example.com/s1.jpg'],
                    },
                ]),
                stayFind: jest.fn().mockResolvedValue([
                    {
                        id: 'stay-custom',
                        route_id: route.id,
                        stay_type: StayType.BOUTIQUE_BUNGALOW,
                        place_id: null,
                        region_name: 'Mitte',
                        hotel_name: 'Circus Boutique Hotel',
                        custom_stay_label: 'Tasarım Butik Otel',
                        nights_count: 3,
                    },
                    {
                        id: 'stay-pinned',
                        route_id: route.id,
                        stay_type: StayType.PINNED_PLACE,
                        place_id: 'place-stay-1',
                        region_name: null,
                        hotel_name: null,
                        custom_stay_label: null,
                        nights_count: 2,
                    },
                ]),
                placeFind: jest.fn().mockResolvedValue([
                    {
                        id: 'place-stop-1',
                        default_name: 'Brandenburg Kapısı',
                        city: 'Berlin',
                        ui_category: UiCategory.DESTINATION,
                        status: PlaceStatus.ACTIVE,
                        community_warnings: {},
                    },
                    {
                        id: 'place-stay-1',
                        default_name: 'Grand Place Loft',
                        city: 'Brüksel',
                        ui_category: UiCategory.ACCOMMODATION,
                        status: PlaceStatus.ACTIVE,
                        community_warnings: {},
                    },
                ]),
                questionFind: jest.fn().mockResolvedValue([
                    {
                        id: 'q-1',
                        route_id: route.id,
                        route_owner_id: owner.id,
                        asker_user_id: asker.id,
                        question_text: 'Tren biletlerini önceden mi aldınız?',
                        answer_text: 'Evet, 2 hafta önceden.',
                        created_at: new Date('2026-08-02T12:00:00Z'),
                    },
                ]),
            });

            const details = await enrichmentService.getRouteDetails(route.id);

            expect(details.author).toEqual({
                id: owner.id,
                username: 'kaan_geziyor',
                display_name: 'Kaan Demir',
                avatar_url: 'https://cdn.example.com/kaan.jpg',
                global_rank: GlobalRank.ELITE_TRAVELER,
                rank_label: 'Elite Traveler',
            });
            expect(details.continent).toBe('EUROPE');
            expect(details.country_names).toEqual(['Almanya', 'Belçika']);
            expect(details.date_range_text).toBe('İlkbahar / Sonbahar');
            expect(details.local_currency_symbol).toBe('€');

            expect(details.stops[0].place_name).toBe('Brandenburg Kapısı');
            expect(details.stops[0].city).toBe('Berlin');
            expect(details.stops[0].ui_category).toBe(UiCategory.DESTINATION);

            expect(details.stays[0].stay_type_label).toBe('Tasarım Butik Otel');
            expect(details.stays[0].region_or_hotel_name).toBe(
                'Circus Boutique Hotel',
            );
            expect(details.stays[1].stay_type_label).toBe(
                STAY_TYPE_LABELS_TR[StayType.PINNED_PLACE],
            );
            expect(details.stays[1].region_or_hotel_name).toBe(
                'Grand Place Loft',
            );

            expect(details.questions).toHaveLength(1);
            expect(details.questions[0].asker_username).toBe('burak_rota');
            expect(details.questions[0].asker_display_name).toBe(
                'Burak Yılmaz',
            );
        });

        it('enriches getRouteQuestions and getMyReceivedQuestions with asker_username and asker_display_name', async () => {
            const owner = {
                id: 'owner-qa',
                username: 'elif_rota',
                display_name: 'Elif Kaya',
                global_rank: GlobalRank.PATHFINDER,
            } as User;

            const asker = {
                id: 'asker-qa',
                username: 'mert_gezgin',
                display_name: 'Mert Arslan',
                global_rank: GlobalRank.EXPLORER,
            } as User;

            const questions = [
                {
                    id: 'q-qa-1',
                    route_id: 'route-qa-1',
                    route_owner_id: owner.id,
                    asker_user_id: asker.id,
                    question_text: 'Müze girişi ne kadar?',
                    answer_text: null,
                    created_at: new Date('2026-08-02T12:00:00Z'),
                },
            ];

            const { qaService } = createRoutesServiceHarness({
                users: [owner, asker],
                routeFindOne: jest.fn().mockResolvedValue({
                    id: 'route-qa-1',
                    user_id: owner.id,
                    is_qa_enabled: true,
                }),
                questionFind: jest.fn().mockResolvedValue(questions),
            });

            const routeQuestions =
                await qaService.getRouteQuestions('route-qa-1');
            expect(routeQuestions.items[0].asker_username).toBe('mert_gezgin');
            expect(routeQuestions.items[0].asker_display_name).toBe(
                'Mert Arslan',
            );

            const myQuestions = await qaService.getMyReceivedQuestions(owner, {
                status: 'UNANSWERED',
            });
            expect(myQuestions.count).toBe(1);
            expect(myQuestions.items[0].asker_username).toBe('mert_gezgin');
            expect(myQuestions.items[0].asker_display_name).toBe('Mert Arslan');
        });
    });

    describe('Budget Currency Conversion & Symbol Resolution (GeographyService + Baseline Fallback)', () => {
        const user = {
            id: 'user-fx-1',
            username: 'gezgin_fx',
            display_name: 'Gezgin FX',
            global_rank: GlobalRank.PATHFINDER,
            subscription_tier: SubscriptionTier.FREE,
            subscription_expires_at: null,
        } as User;

        it('resolves budget USD via GeographyService DB rates, falls back to BASELINE_USD_EXCHANGE_RATES, and honors explicitUsd', async () => {
            const getRatePerUsd = jest.fn((code: string) => {
                if (code === 'THB') return Promise.resolve(35.0);
                if (code === 'GBP') return Promise.resolve(0.8);
                return Promise.resolve(null);
            });
            const geoServiceMock = { getRatePerUsd };

            // Pure synchronous convertAmountToUsd coverage
            expect(convertAmountToUsd(10000, 'THB', { explicitUsd: 333 })).toBe(
                333,
            );
            expect(convertAmountToUsd(null, 'THB')).toBeNull();
            expect(convertAmountToUsd(3500, 'THB', { ratePerUsd: 35.0 })).toBe(
                100,
            );
            expect(convertAmountToUsd(800, 'GBP', { ratePerUsd: 0.8 })).toBe(
                1000,
            );
            expect(convertAmountToUsd(250, 'USD')).toBe(250);

            // Explicit USD bypasses conversion
            expect(
                await resolveAmountToUsd(10000, 'THB', {
                    explicitUsd: 333,
                    rateProvider: geoServiceMock,
                }),
            ).toBe(333);
            expect(
                await resolveAmountToUsd(null, 'THB', {
                    rateProvider: geoServiceMock,
                }),
            ).toBeNull();

            // Uses GeographyService DB rate when available
            expect(
                await resolveAmountToUsd(3500, 'THB', {
                    rateProvider: geoServiceMock,
                }),
            ).toBe(100);
            expect(getRatePerUsd).toHaveBeenCalledWith('THB');

            expect(
                await resolveAmountToUsd(800, 'GBP', {
                    rateProvider: geoServiceMock,
                }),
            ).toBe(1000);
            expect(getRatePerUsd).toHaveBeenCalledWith('GBP');

            // Falls back to BASELINE_USD_EXCHANGE_RATES when GeographyService returns null
            const expectedJpy = Number(
                (15400 / BASELINE_USD_EXCHANGE_RATES.JPY.rate_per_usd).toFixed(
                    2,
                ),
            );
            expect(
                await resolveAmountToUsd(15400, 'JPY', {
                    rateProvider: geoServiceMock,
                }),
            ).toBe(expectedJpy);

            // Works without GeographyService injected (unit test baseline fallback)
            const expectedThbBaseline = Number(
                (3480 / BASELINE_USD_EXCHANGE_RATES.THB.rate_per_usd).toFixed(
                    2,
                ),
            );
            expect(await resolveAmountToUsd(3480, 'THB')).toBe(
                expectedThbBaseline,
            );
            expect(await resolveAmountToUsd(3450, 'TRY')).toBe(100);
            expect(await resolveAmountToUsd(250, 'USD')).toBe(250);
        });

        it('creates and updates routes in THB and GBP with accurate USD totals and resolves local_currency_symbol (฿, £, ¥, د.إ)', async () => {
            let storedRoute: Route | null = null;
            const getRatePerUsd = jest.fn((code: string) => {
                if (code === 'THB') return Promise.resolve(35.0);
                if (code === 'GBP') return Promise.resolve(0.8);
                return Promise.resolve(null);
            });

            const { service } = createRoutesServiceHarness({
                users: [user],
                geographyService: { getRatePerUsd },
                routeSave: jest.fn((r: Route) => {
                    storedRoute = {
                        ...r,
                        id: r.id ?? 'route-fx-1',
                        created_at:
                            r.created_at ?? new Date('2026-08-01T10:00:00Z'),
                    };
                    return Promise.resolve(storedRoute);
                }),
                routeFindOne: jest.fn(() => Promise.resolve(storedRoute)),
            });

            const createdThb = await service.createDraftRoute(user, {
                title: 'Bangkok & Phuket Rotası',
                countries: ['TH'],
                cities: ['Bangkok'],
                currency: 'THB',
                estimated_min_budget: 17500,
                estimated_total_budget: 35000,
            });

            expect(createdThb.currency).toBe('THB');
            expect(createdThb.estimated_min_budget_usd).toBe(500);
            expect(createdThb.estimated_total_budget_usd).toBe(1000);
            expect(createdThb.local_currency_symbol).toBe('฿');

            const updatedGbp = await service.updateRoute(user, createdThb.id, {
                countries: ['GB'],
                cities: ['Londra'],
                currency: 'GBP',
                estimated_min_budget: 400,
                estimated_total_budget: 800,
            });

            expect(updatedGbp.currency).toBe('GBP');
            expect(updatedGbp.estimated_min_budget_usd).toBe(500);
            expect(updatedGbp.estimated_total_budget_usd).toBe(1000);
            expect(updatedGbp.local_currency_symbol).toBe('£');

            // Verify JPY and AED symbols in Discovery Deck feed cards as well
            const { discoveryDeckService: deckService } =
                createRoutesServiceHarness({
                    users: [user],
                    qbRoutes: [
                        {
                            id: 'r-jpy',
                            user_id: user.id,
                            title: 'Tokyo Turu',
                            status: RouteStatus.PUBLISHED,
                            countries: ['JP'],
                            cities: ['Tokyo'],
                            created_at: new Date('2026-08-01T10:00:00Z'),
                        } as unknown as Route,
                        {
                            id: 'r-aed',
                            user_id: user.id,
                            title: 'Dubai Turu',
                            status: RouteStatus.PUBLISHED,
                            countries: ['AE'],
                            cities: ['Dubai'],
                            created_at: new Date('2026-08-01T10:00:00Z'),
                        } as unknown as Route,
                    ],
                    routeRequirements: [
                        {
                            route_id: 'r-jpy',
                            departure_country_code: null,
                            departure_city: null,
                            adults_count: 1,
                            children_count: 0,
                            travelers_count: 1,
                            accommodation_types: [],
                            transport_types: [],
                            is_budget_enabled: true,
                            currency: 'JPY',
                            estimated_min_budget: null,
                            estimated_min_budget_usd: null,
                            estimated_total_budget: 154000,
                            estimated_total_budget_usd: 1000,
                            budget_breakdown: {},
                        },
                        {
                            route_id: 'r-aed',
                            departure_country_code: null,
                            departure_city: null,
                            adults_count: 1,
                            children_count: 0,
                            travelers_count: 1,
                            accommodation_types: [],
                            transport_types: [],
                            is_budget_enabled: true,
                            currency: 'AED',
                            estimated_min_budget: null,
                            estimated_min_budget_usd: null,
                            estimated_total_budget: 3672.5,
                            estimated_total_budget_usd: 1000,
                            budget_breakdown: {},
                        },
                    ],
                });

            const deck = await deckService.getDiscoveryDeck({ mode: 'ROUTES' });
            expect(deck.items[0].local_currency_symbol).toBe('¥');
            expect(deck.items[1].local_currency_symbol).toBe('د.إ');
        });
    });

    describe('Swipe & Pick Place Deck & Deck Travelers (2.1, 2.3, 2.5)', () => {
        it('validates DeckTravelersQueryDto and new DiscoveryDeckQueryDto fields (lang, source_modes, traveler_ids, sort)', async () => {
            const validTravelersQuery = plainToInstance(DeckTravelersQueryDto, {
                countries: 'GB,ES,TR',
                scope: 'LOCAL',
                limit: '40',
            });
            expect(validTravelersQuery.limit).toBe(40);
            expect(await validate(validTravelersQuery)).toHaveLength(0);

            const validGlobalTravelersQuery = plainToInstance(
                DeckTravelersQueryDto,
                {
                    scope: 'GLOBAL',
                    limit: '100',
                },
            );
            expect(await validate(validGlobalTravelersQuery)).toHaveLength(0);

            const invalidTravelersQuery = plainToInstance(
                DeckTravelersQueryDto,
                {
                    scope: 'REGIONAL',
                    limit: '150',
                },
            );
            expect(await validate(invalidTravelersQuery)).toHaveLength(2);

            const validPlaceDeckQuery = plainToInstance(DiscoveryDeckQueryDto, {
                mode: 'PLACES',
                lang: 'en',
                source_modes: 'ORIGINAL_ROUTE,TRAVELER_ROUTES',
                traveler_ids: 'u-1,elif_yolda',
                sort: 'RANDOM',
            });
            expect(await validate(validPlaceDeckQuery)).toHaveLength(0);

            const validHypePlaceDeckQuery = plainToInstance(
                DiscoveryDeckQueryDto,
                {
                    mode: 'PLACES',
                    sort: 'HYPE',
                },
            );
            expect(await validate(validHypePlaceDeckQuery)).toHaveLength(0);

            const invalidSortQuery = plainToInstance(DiscoveryDeckQueryDto, {
                mode: 'PLACES',
                sort: 'POPULAR',
            });
            expect(await validate(invalidSortQuery)).toHaveLength(1);
        });

        it('getDeckTravelers filters LOCAL travelers by countries, resolves country metadata/flag/routes_count, and excludes shadowbanned users', async () => {
            const gbMeta = resolveCountryMetadata('GB');
            const trMeta = resolveCountryMetadata('TR');

            const { discoveryDeckService, userQbMock } =
                createRoutesServiceHarness({
                    qbUserRows: [
                        {
                            id: 'u-gb',
                            username: 'oliver_london',
                            display_name: 'Oliver Smith',
                            avatar_url: 'https://cdn.example.com/oliver.jpg',
                            home_country_code: 'gb',
                            home_city: 'Londra',
                            global_rank: GlobalRank.PATHFINDER,
                            global_points: 3200,
                            trust_score: 92,
                            routes_count: '4',
                        },
                        {
                            id: 'u-tr',
                            username: 'zeynep_gezi',
                            display_name: null,
                            avatar_url: null,
                            home_country_code: 'TR',
                            home_city: 'İzmir',
                            global_rank: GlobalRank.ELITE_TRAVELER,
                            global_points: 14500,
                            trust_score: 100,
                            routes_count: '7',
                        },
                        {
                            id: 'u-shadow',
                            username: 'spam_user',
                            display_name: 'Spam',
                            avatar_url: null,
                            home_country_code: 'GB',
                            home_city: 'Manchester',
                            global_rank: GlobalRank.MASTER_OF_ROUTES,
                            global_points: 99999,
                            trust_score: 35,
                            routes_count: '12',
                        },
                        {
                            id: 'u-fr',
                            username: 'claire_paris',
                            display_name: 'Claire',
                            avatar_url: null,
                            home_country_code: 'FR',
                            home_city: 'Paris',
                            global_rank: GlobalRank.EXPLORER,
                            global_points: 900,
                            trust_score: 88,
                            routes_count: '3',
                        },
                    ],
                });

            const res = await discoveryDeckService.getDeckTravelers({
                scope: 'LOCAL',
                countries: 'GB,ES,Türkiye',
                limit: 20,
            });

            expect(userQbMock.where).toHaveBeenCalledWith(
                'user.trust_score >= :shadowbanThreshold',
                { shadowbanThreshold: 50 },
            );
            expect(userQbMock.leftJoin).toHaveBeenCalledWith(
                Route,
                'route',
                'route.user_id = user.id AND route.status = :publishedStatus',
                { publishedStatus: RouteStatus.PUBLISHED },
            );

            const countryWhereCall = userQbMock.andWhere.mock.calls.find(
                (call: [string, Record<string, unknown>?]) =>
                    call[0].includes('user.home_country_code'),
            ) as [string, { countryCodes?: string[] }] | undefined;

            expect(countryWhereCall).toBeDefined();
            expect(countryWhereCall?.[1]?.countryCodes).toEqual(
                expect.arrayContaining(['GB', 'ES', 'TR']),
            );

            expect(res.scope).toBe('LOCAL');
            expect(res.count).toBe(2);
            expect(res.items.map((item) => item.id)).toEqual(['u-tr', 'u-gb']);

            expect(res.items[0]).toEqual({
                id: 'u-tr',
                username: 'zeynep_gezi',
                display_name: 'zeynep_gezi',
                avatar_url: '',
                home_country_code: 'TR',
                home_country_name: trMeta?.name_tr ?? 'TR',
                home_city: 'İzmir',
                flag_emoji: trMeta?.flag_emoji ?? '',
                global_rank: GlobalRank.ELITE_TRAVELER,
                rank_label: GLOBAL_RANK_LABELS[GlobalRank.ELITE_TRAVELER],
                routes_count: 7,
                is_global_explorer: true,
            });

            expect(res.items[1]).toEqual({
                id: 'u-gb',
                username: 'oliver_london',
                display_name: 'Oliver Smith',
                avatar_url: 'https://cdn.example.com/oliver.jpg',
                home_country_code: 'GB',
                home_country_name: gbMeta?.name_tr ?? 'GB',
                home_city: 'Londra',
                flag_emoji: gbMeta?.flag_emoji ?? '',
                global_rank: GlobalRank.PATHFINDER,
                rank_label: GLOBAL_RANK_LABELS[GlobalRank.PATHFINDER],
                routes_count: 4,
                is_global_explorer: false,
            });
        });

        it('getDeckTravelers orders GLOBAL explorers first by routes_count DESC, global_points DESC and skips country filter', async () => {
            const { discoveryDeckService, userQbMock } =
                createRoutesServiceHarness({
                    qbUserRows: [
                        {
                            id: 'u-regular',
                            username: 'regular_traveler',
                            display_name: 'Regular Traveler',
                            avatar_url: '',
                            home_country_code: 'DE',
                            home_city: 'Berlin',
                            global_rank: GlobalRank.EXPLORER,
                            global_points: 9500,
                            trust_score: 90,
                            routes_count: '4',
                        },
                        {
                            id: 'u-five-routes',
                            username: 'prolific_local',
                            display_name: 'Prolific Local',
                            avatar_url: '',
                            home_country_code: 'ES',
                            home_city: 'Madrid',
                            global_rank: GlobalRank.PATHFINDER,
                            global_points: 3000,
                            trust_score: 85,
                            routes_count: '5',
                        },
                        {
                            id: 'u-elite',
                            username: 'elite_marco',
                            display_name: 'Marco Rossi',
                            avatar_url: 'https://cdn.example.com/marco.jpg',
                            home_country_code: 'IT',
                            home_city: 'Roma',
                            global_rank: GlobalRank.ELITE_TRAVELER,
                            global_points: 12000,
                            trust_score: 96,
                            routes_count: '3',
                        },
                        {
                            id: 'u-master',
                            username: 'master_aria',
                            display_name: 'Aria Chen',
                            avatar_url: 'https://cdn.example.com/aria.jpg',
                            home_country_code: 'JP',
                            home_city: 'Tokyo',
                            global_rank: GlobalRank.MASTER_OF_ROUTES,
                            global_points: 60000,
                            trust_score: 100,
                            routes_count: '8',
                        },
                        {
                            id: 'u-banned',
                            username: 'banned_master',
                            display_name: 'Banned',
                            avatar_url: '',
                            home_country_code: 'US',
                            home_city: 'New York',
                            global_rank: GlobalRank.MASTER_OF_ROUTES,
                            global_points: 80000,
                            trust_score: 49,
                            routes_count: '20',
                        },
                    ],
                });

            const res = await discoveryDeckService.getDeckTravelers({
                scope: 'GLOBAL',
                countries: 'TR',
                limit: 50,
            });

            // GLOBAL scope must NOT apply LOCAL country filter
            expect(userQbMock.andWhere).not.toHaveBeenCalled();
            expect(userQbMock.orderBy).toHaveBeenCalledWith(
                'is_global_explorer_sort',
                'DESC',
            );
            expect(userQbMock.addOrderBy).toHaveBeenCalledWith(
                'COUNT(route.id)',
                'DESC',
            );
            expect(userQbMock.addOrderBy).toHaveBeenCalledWith(
                'user.global_points',
                'DESC',
            );

            expect(res.scope).toBe('GLOBAL');
            expect(res.count).toBe(4);
            // Global explorers (master=8 routes, prolific=5 routes, elite=3 routes) come before regular (4 routes, not global explorer)
            expect(res.items.map((item) => item.id)).toEqual([
                'u-master',
                'u-five-routes',
                'u-elite',
                'u-regular',
            ]);
            expect(res.items[0].is_global_explorer).toBe(true);
            expect(res.items[1].is_global_explorer).toBe(true);
            expect(res.items[2].is_global_explorer).toBe(true);
            expect(res.items[3].is_global_explorer).toBe(false);
        });

        it('getDiscoveryDeck(mode=PLACES) supports RANDOM sort, TRAVELER_ROUTES & traveler_ids filtering, and batch enrichment without N+1', async () => {
            const itMeta = resolveCountryMetadata('IT');
            const gbMeta = resolveCountryMetadata('GB');

            const placeWithRoute = {
                id: 'place-colosseum',
                default_name: 'Colosseum',
                name_translations: {
                    tr: 'Kolezyum',
                    en: 'The Colosseum',
                },
                country_code: 'IT',
                city: 'Roma',
                ui_category: UiCategory.DESTINATION,
                estimated_duration_minutes: 120,
                verified_hype_score: 95,
                status: PlaceStatus.ACTIVE,
            };

            const placeOriginalOnly = {
                id: 'place-soho',
                default_name: 'Soho Coffee Roasters',
                name_translations: {},
                country_code: 'GB',
                city: 'Londra',
                ui_category: UiCategory.FOOD,
                estimated_duration_minutes: null,
                verified_hype_score: 40,
                status: PlaceStatus.ACTIVE,
            };

            const {
                discoveryDeckService,
                placeQbMock,
                stopRepoMock,
                stopQbMock,
            } = createRoutesServiceHarness({
                qbPlaces: [placeWithRoute, placeOriginalOnly],
                qbStopRows: [
                    {
                        place_id: 'place-colosseum',
                        author_id: 'author-boosted',
                        author_username: 'marco_top',
                        author_display_name: 'Marco Top',
                    },
                    {
                        place_id: 'place-colosseum',
                        author_id: 'author-selected',
                        author_username: 'elif_yolda',
                        author_display_name: 'Elif Kaya',
                    },
                ],
            });

            const res = await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                lang: 'tr',
                source_modes: 'TRAVELER_ROUTES',
                traveler_ids: 'author-selected,elif_yolda',
                sort: 'RANDOM',
                limit: 15,
            });

            // 1. RANDOM() ordering called
            expect(placeQbMock.orderBy).toHaveBeenCalledWith('RANDOM()');
            expect(placeQbMock.limit).toHaveBeenCalledWith(15);

            // 2. EXISTS filter applied for PUBLISHED routes & trusted traveler_ids
            const existsCall = placeQbMock.andWhere.mock.calls.find(
                (call: [string, Record<string, unknown>?]) =>
                    call[0].includes('EXISTS (SELECT 1 FROM route_stops rs'),
            ) as [string, Record<string, unknown>] | undefined;

            expect(existsCall).toBeDefined();
            expect(existsCall?.[0]).toContain(
                'r.status = :publishedRouteStatus',
            );
            expect(existsCall?.[0]).toContain(
                'u.trust_score >= :shadowbanThreshold',
            );
            expect(existsCall?.[0]).toContain(
                'u.id::text IN (:...travelerTokens)',
            );
            expect(existsCall?.[0]).toContain(
                'LOWER(u.username) IN (:...travelerTokensLower)',
            );
            expect(existsCall?.[0]).toContain(
                "LOWER(COALESCE(u.display_name, '')) IN (:...travelerTokensLower)",
            );
            expect(existsCall?.[1]?.publishedRouteStatus).toBe(
                RouteStatus.PUBLISHED,
            );
            expect(existsCall?.[1]?.shadowbanThreshold).toBe(50);
            expect(existsCall?.[1]?.travelerTokens).toEqual([
                'author-selected',
                'elif_yolda',
            ]);

            // 3. Single batch query for author enrichment (no N+1)
            expect(stopRepoMock.createQueryBuilder).toHaveBeenCalledTimes(1);
            expect(stopQbMock.where).toHaveBeenCalledWith(
                'stop.place_id IN (:...placeIds)',
                { placeIds: ['place-colosseum', 'place-soho'] },
            );

            // 4. Enriched place items verification
            expect(res.mode).toBe('PLACES');
            expect(res.count).toBe(2);

            const item0 = res.items[0] as Record<string, unknown>;
            expect(item0.id).toBe('place-colosseum');
            expect(item0.default_name).toBe('Colosseum');
            expect(item0.name).toBe('Kolezyum');
            expect(item0.country_name).toBe(itMeta?.name_tr ?? 'IT');
            expect(item0.estimated_duration_minutes).toBe(120);
            expect(item0.supported_modes).toEqual([
                'ORIGINAL_ROUTE',
                'TRAVELER_ROUTES',
            ]);
            // Selected traveler is prioritized over first boosted candidate
            expect(item0.traveler_author).toBe('Elif Kaya');
            expect(item0.traveler_author_id).toBe('author-selected');
            expect(item0.traveler_author_username).toBe('elif_yolda');
            expect(item0.is_hero_showcase).toBeUndefined();

            const item1 = res.items[1] as Record<string, unknown>;
            expect(item1.id).toBe('place-soho');
            expect(item1.name).toBe('Soho Coffee Roasters');
            expect(item1.country_name).toBe(gbMeta?.name_tr ?? 'GB');
            expect(item1.estimated_duration_minutes).toBe(90);
            expect(item1.supported_modes).toEqual(['ORIGINAL_ROUTE']);
            expect(item1.traveler_author).toBeNull();
            expect(item1.traveler_author_id).toBeNull();
            expect(item1.traveler_author_username).toBeNull();
        });

        it('getDiscoveryDeck(mode=PLACES) preserves default HYPE sort, skips EXISTS when both source_modes are active without traveler_ids, and applies lang translation', async () => {
            const { discoveryDeckService, placeQbMock } =
                createRoutesServiceHarness({
                    qbPlaces: [
                        {
                            id: 'place-colosseum',
                            default_name: 'Colosseum',
                            name_translations: {
                                tr: 'Kolezyum',
                                en: 'The Colosseum',
                            },
                            country_code: 'IT',
                            city: 'Roma',
                            ui_category: UiCategory.DESTINATION,
                            estimated_duration_minutes: 90,
                            verified_hype_score: 95,
                            status: PlaceStatus.ACTIVE,
                        },
                    ],
                    qbStopRows: [
                        {
                            place_id: 'place-colosseum',
                            author_id: 'author-boosted',
                            author_username: 'marco_top',
                            author_display_name: 'Marco Top',
                        },
                    ],
                });

            const res = await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                lang: 'en',
                source_modes: 'ORIGINAL_ROUTE,TRAVELER_ROUTES',
            });

            expect(placeQbMock.orderBy).toHaveBeenCalledWith(
                'place.verified_hype_score',
                'DESC',
            );
            const hasTravelerRouteExists = placeQbMock.andWhere.mock.calls.some(
                (call: [string]) =>
                    call[0].includes('EXISTS (SELECT 1 FROM route_stops rs'),
            );
            expect(hasTravelerRouteExists).toBe(false);

            const item = res.items[0] as Record<string, unknown>;
            expect(item.name).toBe('The Colosseum');
            expect(item.traveler_author).toBe('Marco Top');
            expect(item.traveler_author_id).toBe('author-boosted');
            expect(item.traveler_author_username).toBe('marco_top');
        });

        it('getDiscoveryDeck(mode=PLACES) excludes exclude_ids (valid UUIDs only)', async () => {
            const { discoveryDeckService, placeQbMock } =
                createRoutesServiceHarness({ qbPlaces: [] });
            const a = '11111111-1111-4111-8111-111111111111';
            const b = '22222222-2222-4222-8222-222222222222';

            await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                q: 'Kule',
                sort: 'HYPE',
                exclude_ids: `${a}, ${b},not-a-uuid,${a}`,
            });

            const call = placeQbMock.andWhere.mock.calls.find(
                (c: [string]) => c[0] === 'place.id NOT IN (:...excludeIds)',
            ) as [string, { excludeIds: string[] }] | undefined;
            expect(call?.[1].excludeIds).toEqual([a, b]);

            placeQbMock.andWhere.mockClear();
            await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                exclude_ids: 'x,y',
            });
            expect(
                placeQbMock.andWhere.mock.calls.some(
                    (c: [string]) =>
                        c[0] === 'place.id NOT IN (:...excludeIds)',
                ),
            ).toBe(false);
        });

        it('getDiscoveryDeck(mode=PLACES) pages HYPE search results with offset and reports has_more / next_offset', async () => {
            const makeRow = (id: string) => ({
                id,
                default_name: id,
                name_translations: {},
                country_code: 'TR',
                city: 'İstanbul',
                ui_category: UiCategory.DESTINATION,
                estimated_duration_minutes: 60,
                verified_hype_score: 10,
                status: PlaceStatus.ACTIVE,
            });
            const { discoveryDeckService, placeQbMock } =
                createRoutesServiceHarness({
                    qbPlaces: [makeRow('p-1'), makeRow('p-2'), makeRow('p-3')],
                });

            const first = await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                q: 'Kule',
                sort: 'HYPE',
                countries: 'TR',
                cities: 'İstanbul',
                offset: 4,
                limit: 2,
            });
            expect(placeQbMock.offset).toHaveBeenCalledWith(4);
            expect(placeQbMock.limit).toHaveBeenCalledWith(3);
            expect(placeQbMock.addOrderBy).toHaveBeenCalledWith(
                'place.id',
                'ASC',
            );
            expect(first.items.map((i) => (i as { id: string }).id)).toEqual([
                'p-1',
                'p-2',
            ]);
            expect(first).toMatchObject({
                offset: 4,
                has_more: true,
                next_offset: 6,
            });

            const last = await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                q: 'Kule',
                sort: 'HYPE',
                offset: 6,
                limit: 5,
            });
            expect(last).toMatchObject({ has_more: false, next_offset: null });

            placeQbMock.offset.mockClear();
            const random = await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                sort: 'RANDOM',
                offset: 10,
                limit: 2,
            });
            expect(placeQbMock.offset).toHaveBeenCalledWith(0);
            expect(random).toMatchObject({ offset: 0, has_more: false });
        });

        it('getDiscoveryDeck(mode=PLACES) enforces accommodation exclusion, hard/non-curated primaryType exclusions, landmark exception, and strict Discovery Deck allowlist', async () => {
            const { discoveryDeckService, placeQbMock } =
                createRoutesServiceHarness({
                    qbPlaces: [],
                });

            await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                ui_category: 'STAY',
            });

            const andWhereCalls = placeQbMock.andWhere.mock.calls.map(
                (call: [string, Record<string, unknown>?]) => ({
                    sql: call[0],
                    params: call[1],
                }),
            );

            // 1. ui_category konaklama dışlaması
            const excludedCategoryCall = andWhereCalls.find((c) =>
                c.sql.includes(
                    "UPPER(COALESCE(place.ui_category, '')) NOT IN (:...excludedCategories)",
                ),
            );
            expect(excludedCategoryCall).toBeDefined();
            expect(excludedCategoryCall?.params?.excludedCategories).toEqual([
                UiCategory.ACCOMMODATION,
                'STAY',
            ]);

            // 2. google_types konaklama dışlaması (Single Source of Truth)
            const accommodationTypesCall = andWhereCalls.find((c) =>
                c.sql.includes(
                    "NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(place.google_types, '[]'::jsonb)) AS gt WHERE LOWER(gt) IN (:...accommodationGoogleTypes))",
                ),
            );
            expect(accommodationTypesCall).toBeDefined();
            expect(
                accommodationTypesCall?.params?.accommodationGoogleTypes,
            ).toEqual(ACCOMMODATION_GOOGLE_TYPES_ARRAY);
            expect(
                accommodationTypesCall?.params?.accommodationGoogleTypes,
            ).toEqual(
                expect.arrayContaining([
                    'lodging',
                    'hotel',
                    'resort_hotel',
                    'boutique_hotel',
                    'motel',
                    'hostel',
                    'campground',
                    'glamping_site',
                ]),
            );

            // 3. HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES_ARRAY dışlaması
            const hardExcludedCall = andWhereCalls.find((c) =>
                c.sql.includes(
                    "LOWER(COALESCE(place.raw_google_payload->>'primaryType', '')) NOT IN (:...hardExcludedPrimaryTypes)",
                ),
            );
            expect(hardExcludedCall).toBeDefined();
            expect(hardExcludedCall?.params?.hardExcludedPrimaryTypes).toEqual(
                HARD_EXCLUDED_PRIMARY_GOOGLE_TYPES_ARRAY,
            );
            expect(hardExcludedCall?.params?.hardExcludedPrimaryTypes).toEqual(
                expect.arrayContaining([
                    'picnic_ground',
                    'fast_food_restaurant',
                    'bowling_alley',
                    'tour_agency',
                ]),
            );

            // 4. EXCLUDED_NON_CURATED_GOOGLE_TYPES_ARRAY (HIGH_VALUE_LANDMARK_TYPES_ARRAY istisnalı) dışlaması
            const nonCuratedCall = andWhereCalls.find(
                (c) =>
                    c.sql.includes('NOT IN (:...excludedNonCuratedTypes)') &&
                    c.sql.includes('IN (:...highValueLandmarkTypes)'),
            );
            expect(nonCuratedCall).toBeDefined();
            expect(nonCuratedCall?.params?.excludedNonCuratedTypes).toEqual(
                EXCLUDED_NON_CURATED_GOOGLE_TYPES_ARRAY,
            );
            expect(nonCuratedCall?.params?.highValueLandmarkTypes).toEqual(
                HIGH_VALUE_LANDMARK_TYPES_ARRAY,
            );

            // 5. Kesin Allowlist kuralı (boş google_types korumalı + ESCAPE '\\' pattern'ları)
            const allowlistCall = andWhereCalls.find(
                (c) =>
                    c.sql.includes(
                        "jsonb_typeof(COALESCE(place.google_types, '[]'::jsonb)) <> 'array'",
                    ) &&
                    c.sql.includes('IN (:...discoveryDeckAllowedTypes)') &&
                    c.sql.includes("LIKE '%\\_restaurant' ESCAPE '\\'"),
            );
            expect(allowlistCall).toBeDefined();
            expect(allowlistCall?.params?.discoveryDeckAllowedTypes).toEqual(
                DISCOVERY_DECK_ALLOWED_GOOGLE_TYPES_ARRAY,
            );
            expect(
                allowlistCall?.params?.discoveryDeckAllowedTypes as string[],
            ).not.toContain('picnic_ground');
            expect(
                allowlistCall?.params?.discoveryDeckAllowedTypes as string[],
            ).not.toContain('hotel');
            expect(
                allowlistCall?.params?.discoveryDeckAllowedTypes as string[],
            ).toEqual(
                expect.arrayContaining([
                    'tourist_attraction',
                    'museum',
                    'restaurant',
                    'hiking_area',
                ]),
            );
        });
    });

    describe('Route Planning: Daily / Flexible Plan Sync, Delete, Pool & EXIF Matching (3.1, 3.2, 3.3, 3.4)', () => {
        const ownerUser = {
            id: 'user-plan-1',
            username: 'furkan_plan',
            display_name: 'Furkan Plan',
            global_rank: GlobalRank.PATHFINDER,
            subscription_tier: SubscriptionTier.FREE,
            subscription_expires_at: null,
        } as User;

        const otherUser = {
            id: 'user-other-2',
            username: 'other_user',
            display_name: 'Other User',
            global_rank: GlobalRank.WANDERER,
            subscription_tier: SubscriptionTier.FREE,
            subscription_expires_at: null,
        } as User;

        it('validates planning_mode DTO and allows day_number: null in CreateRouteStopInputDto / UpdateRouteStopDto', async () => {
            const createDto = plainToInstance(CreateRouteDto, {
                title: 'Avustralya Yaz Rotası',
                planning_mode: RoutePlanningMode.FLEXIBLE,
            });
            expect(await validate(createDto)).toHaveLength(0);

            const updateStopNullDay = plainToInstance(UpdateRouteStopDto, {
                day_number: null,
                order_index: 0,
            });
            expect(await validate(updateStopNullDay)).toHaveLength(0);

            const createStopNullDay = plainToInstance(CreateRouteStopInputDto, {
                place_id: '11111111-1111-4111-8111-111111111111',
                day_number: null,
            });
            expect(await validate(createStopNullDay)).toHaveLength(0);

            const invalidUpdateStopDay = plainToInstance(UpdateRouteStopDto, {
                day_number: 0,
            });
            expect(await validate(invalidUpdateStopDay)).toHaveLength(1);

            const validSyncDto = plainToInstance(SyncRouteDayPlanDto, {
                planning_mode: RoutePlanningMode.DAILY,
                duration_days: 3,
                start_date: null,
                end_date: null,
                days: [
                    {
                        day_number: 1,
                        stops: [
                            {
                                place_id:
                                    '11111111-1111-4111-8111-111111111111',
                                order_index: 0,
                            },
                        ],
                    },
                ],
                unassigned_stops: [
                    {
                        place_id: '22222222-2222-4222-8222-222222222222',
                    },
                ],
            });
            expect(await validate(validSyncDto)).toHaveLength(0);
        });

        it('persists planning_mode in createDraftRoute and updateRoute', async () => {
            let storedRoute: Route | null = null;

            const { service } = createRoutesServiceHarness({
                users: [ownerUser],
                routeSave: jest.fn((r: Route) => {
                    storedRoute = {
                        ...r,
                        id: r.id ?? 'route-plan-meta-1',
                        created_at:
                            r.created_at ?? new Date('2026-08-01T10:00:00Z'),
                    };
                    return Promise.resolve(storedRoute);
                }),
                routeFindOne: jest.fn(() => Promise.resolve(storedRoute)),
            });

            const created = await service.createDraftRoute(ownerUser, {
                title: 'Güney Yarım Küre Keşfi',
                countries: ['AU'],
                cities: ['Sidney'],
                planning_mode: RoutePlanningMode.FLEXIBLE,
            });

            expect(created.planning_mode).toBe(RoutePlanningMode.FLEXIBLE);

            const updated = await service.updateRoute(ownerUser, created.id, {
                planning_mode: RoutePlanningMode.DAILY,
            });

            expect(updated.planning_mode).toBe(RoutePlanningMode.DAILY);
        });

        it('syncRouteDayPlan supports multi-day reuse of same place_id, preserves pool stops & metadata, enforces unique place_id 20-stop quota, and flattens FLEXIBLE mode', async () => {
            const p1 = '11111111-1111-4111-8111-111111111111';
            const p2 = '22222222-2222-4222-8222-222222222222';
            const p3 = '33333333-3333-4333-8333-333333333333';

            let storedRoute: Route = {
                id: 'route-day-sync-1',
                user_id: ownerUser.id,
                title: 'Roma Günlük Plan',
                status: RouteStatus.DRAFT,
                was_published: false,
                date_mode: RouteDateMode.FLEXIBLE,
                planning_mode: RoutePlanningMode.DAILY,
                countries: ['IT'],
                cities: ['Roma'],
                duration_days: 1,
                created_at: new Date('2026-08-01T10:00:00Z'),
            } as unknown as Route;

            let storedStops: Array<Record<string, unknown>> = [
                {
                    id: 'stop-old-1',
                    route_id: storedRoute.id,
                    place_id: p1,
                    day_number: 1,
                    order_index: 0,
                    rating: 5,
                    comment: 'Gün batımında muhteşem!',
                    selected_vibes: ['Gün Batımı'],
                    selected_warnings: ['Kalabalık'],
                    media_urls: ['https://cdn.example.com/p1.webp'],
                    verification_type: VerificationType.PHOTO_VERIFIED,
                    forked_from_route_id: 'src-route-99',
                },
            ];

            let stopIdCounter = 1;
            const { stopsService } = createRoutesServiceHarness({
                users: [ownerUser],
                routeFindOne: jest.fn(() => Promise.resolve(storedRoute)),
                routeSave: jest.fn((r: Route) => {
                    storedRoute = { ...r };
                    return Promise.resolve(storedRoute);
                }),
                stopFind: jest.fn(() => Promise.resolve([...storedStops])),
                stopDelete: jest.fn(() => {
                    storedStops = [];
                    return Promise.resolve(undefined);
                }),
                stopSave: jest.fn((s: Record<string, unknown>) => {
                    const saved = {
                        ...s,
                        id: `stop-saved-${stopIdCounter++}`,
                    };
                    storedStops.push(saved);
                    return Promise.resolve(saved);
                }),
                placeFind: jest.fn().mockResolvedValue([
                    {
                        id: p1,
                        default_name: 'Kolezyum',
                        city: 'Roma',
                        ui_category: UiCategory.DESTINATION,
                        status: PlaceStatus.ACTIVE,
                        community_warnings: {},
                    },
                    {
                        id: p2,
                        default_name: 'Trevi Çeşmesi',
                        city: 'Roma',
                        ui_category: UiCategory.DESTINATION,
                        status: PlaceStatus.ACTIVE,
                        community_warnings: {},
                    },
                    {
                        id: p3,
                        default_name: 'Trastevere',
                        city: 'Roma',
                        ui_category: UiCategory.FOOD,
                        status: PlaceStatus.ACTIVE,
                        community_warnings: {},
                    },
                ]),
            });

            // 1. DAILY mode: p1 assigned to BOTH Day 1 and Day 2 (deduplicated within same day), p3 stays in unassigned pool
            const dailyResult = await stopsService.syncRouteDayPlan(
                ownerUser,
                storedRoute.id,
                {
                    planning_mode: RoutePlanningMode.DAILY,
                    days: [
                        {
                            day_number: 1,
                            stops: [
                                { place_id: p1, order_index: 0 },
                                { place_id: p1, order_index: 1 }, // duplicate in same day -> ignored
                                { place_id: p2, order_index: 1 },
                            ],
                        },
                        {
                            day_number: 2,
                            stops: [{ place_id: p1, order_index: 0 }],
                        },
                    ],
                    unassigned_stops: [
                        { place_id: p2 }, // already assigned to day 1 -> skipped from pool
                        { place_id: p3 }, // unassigned -> kept with day_number = null
                    ],
                },
            );

            expect(dailyResult.planning_mode).toBe(RoutePlanningMode.DAILY);
            expect(dailyResult.duration_days).toBe(2);
            expect(dailyResult.stops).toHaveLength(4);
            expect(
                dailyResult.stops.filter((s) => s.place_id === p1),
            ).toHaveLength(2);
            expect(dailyResult.unassigned_stops).toHaveLength(1);
            expect(dailyResult.unassigned_stops[0].place_id).toBe(p3);
            expect(dailyResult.unassigned_stops[0].day_number).toBeNull();

            // Preserved metadata on p1 (both exact Day 1 match and fallback Day 2)
            const day1P1 = dailyResult.stops.find(
                (s) => s.place_id === p1 && s.day_number === 1,
            );
            const day2P1 = dailyResult.stops.find(
                (s) => s.place_id === p1 && s.day_number === 2,
            );
            expect(day1P1?.rating).toBe(5);
            expect(day1P1?.comment).toBe('Gün batımında muhteşem!');
            expect(day1P1?.media_urls).toEqual([
                'https://cdn.example.com/p1.webp',
            ]);
            expect(day1P1?.verification_type).toBe(
                VerificationType.PHOTO_VERIFIED,
            );
            expect(day2P1?.comment).toBe('Gün batımında muhteşem!');

            // 2. Unique place_id quota: 20 unique places across 22 stop rows succeeds; 21 unique places throws ForbiddenException
            const twentyUniqueIds = Array.from(
                { length: 20 },
                (_, i) =>
                    `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
            );
            await expect(
                stopsService.syncRouteDayPlan(ownerUser, storedRoute.id, {
                    planning_mode: RoutePlanningMode.DAILY,
                    days: [
                        {
                            day_number: 1,
                            stops: twentyUniqueIds.map((pid, idx) => ({
                                place_id: pid,
                                order_index: idx,
                            })),
                        },
                        {
                            day_number: 2,
                            stops: [
                                {
                                    place_id: twentyUniqueIds[0],
                                    order_index: 0,
                                },
                                {
                                    place_id: twentyUniqueIds[1],
                                    order_index: 1,
                                },
                            ],
                        },
                    ],
                }),
            ).resolves.toBeDefined();

            await expect(
                stopsService.syncRouteDayPlan(ownerUser, storedRoute.id, {
                    planning_mode: RoutePlanningMode.DAILY,
                    days: [
                        {
                            day_number: 1,
                            stops: twentyUniqueIds.map((pid) => ({
                                place_id: pid,
                            })),
                        },
                    ],
                    unassigned_stops: [
                        {
                            place_id: '00000000-0000-4000-8000-000000000021',
                        },
                    ],
                }),
            ).rejects.toThrow(ForbiddenException);

            // 3. FLEXIBLE mode flattens and deduplicates into day_number: null, order_index: 0..k
            const flexibleResult = await stopsService.syncRouteDayPlan(
                ownerUser,
                storedRoute.id,
                {
                    planning_mode: RoutePlanningMode.FLEXIBLE,
                    days: [
                        {
                            day_number: 1,
                            stops: [{ place_id: p1 }, { place_id: p2 }],
                        },
                        {
                            day_number: 2,
                            stops: [{ place_id: p1 }, { place_id: p3 }],
                        },
                    ],
                },
            );

            expect(flexibleResult.planning_mode).toBe(
                RoutePlanningMode.FLEXIBLE,
            );
            expect(flexibleResult.stops).toHaveLength(3);
            expect(
                flexibleResult.stops.every((s) => s.day_number === null),
            ).toBe(true);
            expect(flexibleResult.stops.map((s) => s.order_index)).toEqual([
                0, 1, 2,
            ]);
            expect(flexibleResult.unassigned_stops).toHaveLength(3);
        });

        it('removeRouteStop enforces ownership, deletes stop, re-indexes order_index; deleteRoute cascades deletes', async () => {
            const route = {
                id: 'route-del-1',
                user_id: ownerUser.id,
                title: 'Silinecek Rota',
                status: RouteStatus.DRAFT,
                was_published: false,
                countries: ['TR'],
                cities: ['İzmir'],
                currency: 'TRY',
                created_at: new Date('2026-08-01T10:00:00Z'),
            } as unknown as Route;

            let stopsState = [
                {
                    id: 'st-0',
                    route_id: route.id,
                    place_id: 'p-0',
                    day_number: 1,
                    order_index: 0,
                    media_urls: [],
                },
                {
                    id: 'st-1',
                    route_id: route.id,
                    place_id: 'p-1',
                    day_number: 1,
                    order_index: 1,
                    media_urls: [],
                },
                {
                    id: 'st-2',
                    route_id: route.id,
                    place_id: 'p-2',
                    day_number: 1,
                    order_index: 2,
                    media_urls: [],
                },
            ];

            const stopDeleteMock = jest.fn(
                (criteria: { id?: string; route_id?: string }) => {
                    if (criteria.id) {
                        stopsState = stopsState.filter(
                            (s) => s.id !== criteria.id,
                        );
                    } else if (criteria.route_id) {
                        stopsState = [];
                    }
                    return Promise.resolve(undefined);
                },
            );
            const stayDeleteMock = jest.fn().mockResolvedValue(undefined);
            const questionDeleteMock = jest.fn().mockResolvedValue(undefined);
            const routeDeleteMock = jest.fn().mockResolvedValue(undefined);

            const { service, stopsService } = createRoutesServiceHarness({
                users: [ownerUser],
                routeFindOne: jest.fn((opts: { where: { id: string } }) =>
                    Promise.resolve(opts.where.id === route.id ? route : null),
                ),
                stopFind: jest.fn(() => Promise.resolve([...stopsState])),
                stopSave: jest.fn((s: Record<string, unknown>) =>
                    Promise.resolve(s),
                ),
                stopDelete: stopDeleteMock,
                stayDelete: stayDeleteMock,
                questionDelete: questionDeleteMock,
                routeDelete: routeDeleteMock,
            });

            // Non-owner forbidden
            await expect(
                stopsService.removeRouteStop(otherUser, route.id, 'st-1'),
            ).rejects.toThrow(ForbiddenException);
            await expect(
                service.deleteRoute(otherUser, route.id),
            ).rejects.toThrow(ForbiddenException);

            // Missing stop -> NotFoundException
            await expect(
                stopsService.removeRouteStop(
                    ownerUser,
                    route.id,
                    'non-existent',
                ),
            ).rejects.toThrow(NotFoundException);

            // Delete middle stop and re-index remaining stops 0..1
            const afterRemove = await stopsService.removeRouteStop(
                ownerUser,
                route.id,
                'st-1',
            );
            expect(stopDeleteMock).toHaveBeenCalledWith({ id: 'st-1' });
            expect(afterRemove.stops.map((s) => s.id)).toEqual([
                'st-0',
                'st-2',
            ]);
            expect(afterRemove.stops.map((s) => s.order_index)).toEqual([0, 1]);

            // Delete route cascades stops, stays, questions, and route
            const deleteRes = await service.deleteRoute(ownerUser, route.id);
            expect(deleteRes).toEqual({ deleted: true, id: route.id });
            expect(stopDeleteMock).toHaveBeenCalledWith({ route_id: route.id });
            expect(stayDeleteMock).toHaveBeenCalledWith({ route_id: route.id });
            expect(questionDeleteMock).toHaveBeenCalledWith({
                route_id: route.id,
            });
            expect(routeDeleteMock).toHaveBeenCalledWith({ id: route.id });
        });

        it('matchExifCoordinates groups by (place.id, YYYY-MM-DD), auto-assigns pool stops across multiple days, expands duration_days, and protects existing different-day stops with DAY_CONFLICT', async () => {
            const placePool = {
                id: 'place-pool-1',
                default_name: 'Galata Kulesi',
            };
            const placeConflict = {
                id: 'place-conflict-2',
                default_name: 'Topkapı Sarayı',
            };
            const placeSameDay = {
                id: 'place-same-3',
                default_name: 'Ayasofya',
            };
            const placeNew = {
                id: 'place-new-4',
                default_name: 'Yerebatan Sarnıcı',
            };

            const activeRoute = {
                id: 'route-exif-1',
                user_id: ownerUser.id,
                title: 'İstanbul Gezisi',
                status: RouteStatus.DRAFT,
                start_date: new Date('2026-07-10'),
                duration_days: 2,
            } as unknown as Route;

            const existingStops = [
                {
                    id: 'stop-pool-1',
                    route_id: activeRoute.id,
                    place_id: placePool.id,
                    day_number: null,
                    order_index: 0,
                    verification_type: VerificationType.MANUAL,
                    forked_from_route_id: null,
                },
                {
                    id: 'stop-conflict-2',
                    route_id: activeRoute.id,
                    place_id: placeConflict.id,
                    day_number: 1, // Already planned on Day 1, photo taken on Day 2 -> DAY_CONFLICT!
                    order_index: 1,
                    verification_type: VerificationType.MANUAL,
                },
                {
                    id: 'stop-same-3',
                    route_id: activeRoute.id,
                    place_id: placeSameDay.id,
                    day_number: 2, // Planned on Day 2, photo taken on Day 2 -> ALREADY_ASSIGNED_SAME_DAY
                    order_index: 2,
                    verification_type: VerificationType.MANUAL,
                },
            ];

            const savedStops: Array<Record<string, unknown>> = [];
            const routeSaveMock = jest.fn((r: Route) => Promise.resolve(r));
            let createdIdx = 1;

            const { locationSyncService, placeQbMock, stopRepoMock } =
                createRoutesServiceHarness({
                    users: [ownerUser],
                    routeFindOne: jest.fn().mockResolvedValue(activeRoute),
                    routeSave: routeSaveMock,
                    stopFind: jest.fn().mockResolvedValue(existingStops),
                    stopSave: jest.fn((s: Record<string, unknown>) => {
                        const saved = {
                            ...s,
                            id: s.id ?? `stop-new-${createdIdx++}`,
                        };
                        savedStops.push(saved);
                        return Promise.resolve(saved);
                    }),
                    placeFind: jest
                        .fn()
                        .mockResolvedValue([
                            placePool,
                            placeConflict,
                            placeSameDay,
                        ]),
                });

            // Configure placeQbMock.getOne sequentially for the 5 GPS photos
            placeQbMock.getOne
                .mockResolvedValueOnce(placePool) // Day 1 (2026-07-10)
                .mockResolvedValueOnce(placeConflict) // Day 2 (2026-07-11) -> conflicts with planned Day 1
                .mockResolvedValueOnce(placeSameDay) // Day 2 (2026-07-11) -> matches planned Day 2
                .mockResolvedValueOnce(placePool) // Day 4 (2026-07-13) -> 2nd visit to same pool place!
                .mockResolvedValueOnce(placeNew); // Day 4 (2026-07-13) -> new place not in route

            const res = await locationSyncService.matchExifCoordinates(
                ownerUser,
                {
                    active_route_id: activeRoute.id,
                    auto_assign_pool_stops: true,
                    photos: [
                        {
                            photo_local_id: 'ph-1',
                            timestamp: '2026-07-10T10:00:00Z',
                            lat: 41.0256,
                            lng: 28.9741,
                        },
                        {
                            photo_local_id: 'ph-2',
                            timestamp: '2026-07-11T11:00:00Z',
                            lat: 41.0115,
                            lng: 28.9833,
                        },
                        {
                            photo_local_id: 'ph-3',
                            timestamp: '2026-07-11T14:00:00Z',
                            lat: 41.0086,
                            lng: 28.9802,
                        },
                        {
                            photo_local_id: 'ph-4',
                            timestamp: '2026-07-13T18:30:00Z',
                            lat: 41.0256,
                            lng: 28.9741,
                        },
                        {
                            photo_local_id: 'ph-5',
                            timestamp: '2026-07-13T19:00:00Z',
                            lat: 41.0084,
                            lng: 28.9779,
                        },
                    ],
                },
            );

            expect(res.matched_groups).toHaveLength(5);

            // Pool stop visited on Day 1 and Day 4 -> two separate groups
            const poolGroups = res.matched_groups.filter(
                (g) => g.place.id === placePool.id,
            );
            expect(poolGroups).toHaveLength(2);
            expect(poolGroups[0]).toMatchObject({
                visit_date: '2026-07-10',
                suggested_day_number: 1,
                matched_pool_stop_id: 'stop-pool-1',
                pool_match_status: 'POOL_UNASSIGNED_MATCH',
                day_conflict: false,
            });
            expect(poolGroups[1]).toMatchObject({
                visit_date: '2026-07-13',
                suggested_day_number: 4,
                matched_pool_stop_id: 'stop-pool-1',
                pool_match_status: 'POOL_UNASSIGNED_MATCH',
                day_conflict: false,
            });

            // Auto-assigned stops: Day 1 upgraded pool stop + Day 4 newly created PHOTO_VERIFIED stop
            expect(res.auto_assigned_stops).toHaveLength(2);
            expect(res.auto_assigned_stops[0]).toMatchObject({
                id: 'stop-pool-1',
                day_number: 1,
                verification_type: VerificationType.PHOTO_VERIFIED,
            });
            expect(res.auto_assigned_stops[1]).toMatchObject({
                place_id: placePool.id,
                day_number: 4,
                verification_type: VerificationType.PHOTO_VERIFIED,
            });
            expect(stopRepoMock.create).toHaveBeenCalledTimes(1);

            // duration_days expanded from 2 -> 4
            expect(activeRoute.duration_days).toBe(4);
            expect(routeSaveMock).toHaveBeenCalledWith(activeRoute);

            // Conflict stop NOT overwritten!
            const conflictGroup = res.matched_groups.find(
                (g) => g.place.id === placeConflict.id,
            );
            expect(conflictGroup).toMatchObject({
                visit_date: '2026-07-11',
                suggested_day_number: 2,
                pool_match_status: 'DAY_CONFLICT',
                existing_day_number: 1,
                day_conflict: true,
            });
            expect(existingStops[1].day_number).toBe(1);
            expect(savedStops.some((s) => s.id === 'stop-conflict-2')).toBe(
                false,
            );

            // Same-day stop recognized cleanly
            const sameDayGroup = res.matched_groups.find(
                (g) => g.place.id === placeSameDay.id,
            );
            expect(sameDayGroup).toMatchObject({
                visit_date: '2026-07-11',
                suggested_day_number: 2,
                pool_match_status: 'ALREADY_ASSIGNED_SAME_DAY',
                existing_day_number: 2,
                day_conflict: false,
            });

            // Unplanned place -> NEW_PLACE
            const newGroup = res.matched_groups.find(
                (g) => g.place.id === placeNew.id,
            );
            expect(newGroup).toMatchObject({
                visit_date: '2026-07-13',
                suggested_day_number: 4,
                pool_match_status: 'NEW_PLACE',
                day_conflict: false,
            });
        });
    });

    describe('3-Stage Route Fields (Departure, Accommodation & Transport Types) & Private RouteDocuments', () => {
        const ownerUser = {
            id: 'owner-doc-1',
            username: 'selin_yolda',
            display_name: 'Selin Kaya',
            avatar_url: 'https://cdn.example.com/selin.jpg',
            global_rank: GlobalRank.ELITE_TRAVELER,
            subscription_tier: SubscriptionTier.PREMIUM,
            subscription_expires_at: null,
        } as User;

        const otherUser = {
            id: 'other-doc-2',
            username: 'mert_gezer',
            display_name: 'Mert Arslan',
            avatar_url: null,
            global_rank: GlobalRank.EXPLORER,
            subscription_tier: SubscriptionTier.PREMIUM,
            subscription_expires_at: null,
        } as User;

        it('validates departure, accommodation_types, transport_types in CreateRouteDto, UpdateRouteDto, SyncRouteDayPlanDto and CreateRouteDocumentDto', async () => {
            const validCreate = plainToInstance(CreateRouteDto, {
                title: '3 Aşamalı Roma Planı',
                departure_country_code: 'TR',
                departure_city: 'İstanbul',
                accommodation_types: [
                    RouteAccommodationType.BOUTIQUE_HOTEL,
                    RouteAccommodationType.APARTMENT_VILLA,
                ],
                transport_types: [
                    RouteTransportType.FLIGHT,
                    RouteTransportType.TRAIN_BUS,
                    RouteTransportType.WALKING_BIKE,
                ],
            });
            expect(await validate(validCreate)).toHaveLength(0);

            const validUpdateWithNullClear = plainToInstance(UpdateRouteDto, {
                departure_country_code: null,
                departure_city: null,
                accommodation_types: [RouteAccommodationType.HOTEL],
                transport_types: [RouteTransportType.RENTAL_CAR],
            });
            expect(await validate(validUpdateWithNullClear)).toHaveLength(0);

            const validSyncDayPlan = plainToInstance(SyncRouteDayPlanDto, {
                planning_mode: RoutePlanningMode.DAILY,
                departure_country_code: 'DE',
                departure_city: 'Berlin',
                accommodation_types: [RouteAccommodationType.HOSTEL],
                transport_types: [RouteTransportType.PUBLIC_TRANSIT],
                days: [],
            });
            expect(await validate(validSyncDayPlan)).toHaveLength(0);

            const invalidCreate = plainToInstance(CreateRouteDto, {
                title: 'Geçersiz Alanlar',
                departure_country_code: 'A'.repeat(11),
                departure_city: 'B'.repeat(121),
                accommodation_types: ['INVALID_ACCOMMODATION'],
                transport_types: ['SPACESHIP'],
            });
            const createErrors = await validate(invalidCreate);
            expect(createErrors).toHaveLength(4);

            const validDocDto = plainToInstance(CreateRouteDocumentDto, {
                title: 'THY Uçuş Bileti (IST -> FCO)',
                file_name: 'thy-boarding-pass.pdf',
                mime_type: 'application/pdf',
                storage_key: `private/users/${ownerUser.id}/routes/r1/documents/abc.pdf`,
                file_size_bytes: '204800',
            });
            expect(validDocDto.file_size_bytes).toBe(204800);
            expect(await validate(validDocDto)).toHaveLength(0);

            const invalidDocDto = plainToInstance(CreateRouteDocumentDto, {
                title: '',
                file_name: '',
                mime_type: 'video/mp4',
                storage_key: 'x'.repeat(501),
                file_size_bytes: 25 * 1024 * 1024 + 1,
            });
            const docErrors = await validate(invalidDocDto);
            expect(docErrors).toHaveLength(5);
        });

        it('transforms and normalizes departure_country_code, departure_city, accommodation_types, and transport_types via DTO decorators while preserving undefined for PATCH safety', async () => {
            const createDto = plainToInstance(CreateRouteDto, {
                title: 'Ege Planı',
                departure_country_code: '  tr  ',
                departure_city: '  İzmir  ',
                accommodation_types: [
                    RouteAccommodationType.BOUTIQUE_HOTEL,
                    RouteAccommodationType.BUNGALOW,
                    RouteAccommodationType.BOUTIQUE_HOTEL,
                ],
                transport_types: [
                    RouteTransportType.FLIGHT,
                    RouteTransportType.RENTAL_CAR,
                    RouteTransportType.FLIGHT,
                ],
            });
            expect(createDto.departure_country_code).toBe('TR');
            expect(createDto.departure_city).toBe('İzmir');
            expect(createDto.accommodation_types).toEqual([
                RouteAccommodationType.BOUTIQUE_HOTEL,
                RouteAccommodationType.BUNGALOW,
            ]);
            expect(createDto.transport_types).toEqual([
                RouteTransportType.FLIGHT,
                RouteTransportType.RENTAL_CAR,
            ]);
            expect(await validate(createDto)).toHaveLength(0);

            const createWhitespaceCityDto = plainToInstance(CreateRouteDto, {
                title: 'Boşluk Şehir',
                departure_country_code: '   ',
                departure_city: '   ',
            });
            expect(createWhitespaceCityDto.departure_country_code).toBeNull();
            expect(createWhitespaceCityDto.departure_city).toBeNull();
            expect(await validate(createWhitespaceCityDto)).toHaveLength(0);

            const updateNormalizedDto = plainToInstance(UpdateRouteDto, {
                departure_country_code: '  tr  ',
                departure_city: '   ',
                accommodation_types: [
                    RouteAccommodationType.HOTEL,
                    RouteAccommodationType.HOTEL,
                ],
                transport_types: [
                    RouteTransportType.TRAIN_BUS,
                    RouteTransportType.TRAIN_BUS,
                ],
            });
            expect(updateNormalizedDto.departure_country_code).toBe('TR');
            expect(updateNormalizedDto.departure_city).toBeNull();
            expect(updateNormalizedDto.accommodation_types).toEqual([
                RouteAccommodationType.HOTEL,
            ]);
            expect(updateNormalizedDto.transport_types).toEqual([
                RouteTransportType.TRAIN_BUS,
            ]);
            expect(await validate(updateNormalizedDto)).toHaveLength(0);

            const partialUpdateDto = plainToInstance(UpdateRouteDto, {
                title: 'Sadece Başlık Güncelle',
            });
            expect(partialUpdateDto.departure_country_code).toBeUndefined();
            expect(partialUpdateDto.departure_city).toBeUndefined();
            expect(partialUpdateDto.accommodation_types).toBeUndefined();
            expect(partialUpdateDto.transport_types).toBeUndefined();
            expect(await validate(partialUpdateDto)).toHaveLength(0);

            const syncDayPlanDto = plainToInstance(SyncRouteDayPlanDto, {
                planning_mode: RoutePlanningMode.DAILY,
                departure_country_code: '  tr  ',
                departure_city: '  İzmir  ',
                accommodation_types: [
                    RouteAccommodationType.HOSTEL,
                    RouteAccommodationType.HOSTEL,
                ],
                transport_types: [
                    RouteTransportType.PUBLIC_TRANSIT,
                    RouteTransportType.WALKING_BIKE,
                    RouteTransportType.PUBLIC_TRANSIT,
                ],
                days: [],
            });
            expect(syncDayPlanDto.departure_country_code).toBe('TR');
            expect(syncDayPlanDto.departure_city).toBe('İzmir');
            expect(syncDayPlanDto.accommodation_types).toEqual([
                RouteAccommodationType.HOSTEL,
            ]);
            expect(syncDayPlanDto.transport_types).toEqual([
                RouteTransportType.PUBLIC_TRANSIT,
                RouteTransportType.WALKING_BIKE,
            ]);
            expect(await validate(syncDayPlanDto)).toHaveLength(0);

            const syncWhitespaceCityDto = plainToInstance(SyncRouteDayPlanDto, {
                planning_mode: RoutePlanningMode.DAILY,
                departure_city: '   ',
                days: [],
            });
            expect(syncWhitespaceCityDto.departure_city).toBeNull();
            expect(await validate(syncWhitespaceCityDto)).toHaveLength(0);
        });

        it('persists and updates normalized departure_country_code, departure_city, deduplicated accommodation_types and transport_types in createDraftRoute, updateRoute and syncRouteDayPlan', async () => {
            let storedRoute: Route | null = null;
            let storedStops: Array<Record<string, unknown>> = [];

            const { service, stopsService } = createRoutesServiceHarness({
                users: [ownerUser],
                routeSave: jest.fn((r: Route) => {
                    storedRoute = {
                        ...r,
                        id: r.id ?? 'route-3stage-1',
                        created_at:
                            r.created_at ?? new Date('2026-08-01T10:00:00Z'),
                    };
                    return Promise.resolve(storedRoute);
                }),
                routeFindOne: jest.fn(() => Promise.resolve(storedRoute)),
                stopFind: jest.fn(() => Promise.resolve([...storedStops])),
                stopDelete: jest.fn(() => {
                    storedStops = [];
                    return Promise.resolve(undefined);
                }),
                stopSave: jest.fn((s: Record<string, unknown>) => {
                    storedStops.push(s);
                    return Promise.resolve(s);
                }),
            });

            // 1. createDraftRoute normalizes and deduplicates
            const created = await service.createDraftRoute(ownerUser, {
                title: 'Ege & İtalya Rota Akışı',
                countries: ['IT'],
                departure_country_code: '  tr ',
                departure_city: '  İzmir  ',
                accommodation_types: [
                    RouteAccommodationType.BOUTIQUE_HOTEL,
                    RouteAccommodationType.BUNGALOW,
                    RouteAccommodationType.BOUTIQUE_HOTEL,
                ],
                transport_types: [
                    RouteTransportType.FLIGHT,
                    RouteTransportType.RENTAL_CAR,
                    RouteTransportType.FLIGHT,
                ],
            });

            expect(created.departure_country_code).toBe('TR');
            expect(created.departure_city).toBe('İzmir');
            expect(created.accommodation_types).toEqual([
                RouteAccommodationType.BOUTIQUE_HOTEL,
                RouteAccommodationType.BUNGALOW,
            ]);
            expect(created.transport_types).toEqual([
                RouteTransportType.FLIGHT,
                RouteTransportType.RENTAL_CAR,
            ]);

            // 2. updateRoute updates and allows clearing departure fields
            const updated = await service.updateRoute(ownerUser, created.id, {
                departure_country_code: '  de ',
                departure_city: '   ',
                accommodation_types: [
                    RouteAccommodationType.CAMPING_CARAVAN,
                    RouteAccommodationType.CAMPING_CARAVAN,
                ],
                transport_types: [
                    RouteTransportType.PERSONAL_VEHICLE,
                    RouteTransportType.WALKING_BIKE,
                ],
            });

            expect(updated.departure_country_code).toBe('DE');
            expect(updated.departure_city).toBeNull();
            expect(updated.accommodation_types).toEqual([
                RouteAccommodationType.CAMPING_CARAVAN,
            ]);
            expect(updated.transport_types).toEqual([
                RouteTransportType.PERSONAL_VEHICLE,
                RouteTransportType.WALKING_BIKE,
            ]);

            // 3. syncRouteDayPlan persists departure + accommodation/transport updates atomically
            const synced = await stopsService.syncRouteDayPlan(
                ownerUser,
                created.id,
                {
                    planning_mode: RoutePlanningMode.DAILY,
                    duration_days: 2,
                    departure_country_code: 'gb',
                    departure_city: ' Londra ',
                    accommodation_types: [
                        RouteAccommodationType.HOTEL,
                        RouteAccommodationType.HOSTEL,
                        RouteAccommodationType.HOTEL,
                    ],
                    transport_types: [
                        RouteTransportType.TRAIN_BUS,
                        RouteTransportType.TAXI_TRANSFER,
                        RouteTransportType.TRAIN_BUS,
                    ],
                    days: [
                        {
                            day_number: 1,
                            stops: [
                                {
                                    place_id:
                                        '11111111-1111-4111-8111-111111111111',
                                },
                            ],
                        },
                    ],
                },
            );

            expect(synced.departure_country_code).toBe('GB');
            expect(synced.departure_city).toBe('Londra');
            expect(synced.accommodation_types).toEqual([
                RouteAccommodationType.HOTEL,
                RouteAccommodationType.HOSTEL,
            ]);
            expect(synced.transport_types).toEqual([
                RouteTransportType.TRAIN_BUS,
                RouteTransportType.TAXI_TRANSFER,
            ]);
        });

        it('enforces owner-only CRUD on RouteDocuments, validates storage_key prefix, signs download_url, and blocks non-owners with 403 Forbidden', async () => {
            const route = {
                id: 'route-docs-1',
                user_id: ownerUser.id,
                title: 'Tokyo Seyahati',
                status: RouteStatus.PUBLISHED,
                countries: ['JP'],
                cities: ['Tokyo'],
                currency: 'JPY',
                created_at: new Date('2026-08-01T10:00:00Z'),
            } as unknown as Route;

            let docsState: RouteDocument[] = [];
            let docSeq = 1;
            const presignDownloadMock = jest.fn((key: string) =>
                Promise.resolve(
                    `https://signed-private.beenhere.app/${key}?sig=short`,
                ),
            );

            const { documentsService, documentRepoMock } =
                createRoutesServiceHarness({
                    users: [ownerUser, otherUser],
                    routeFindOne: jest.fn((opts: { where: { id: string } }) =>
                        Promise.resolve(
                            opts.where.id === route.id ? route : null,
                        ),
                    ),
                    documentCreate: jest.fn((data: Partial<RouteDocument>) => ({
                        id: `doc-${docSeq++}`,
                        created_at: new Date('2026-08-05T12:00:00Z'),
                        ...data,
                    })),
                    documentSave: jest.fn((doc: RouteDocument) => {
                        docsState.push(doc);
                        return Promise.resolve(doc);
                    }),
                    documentFind: jest.fn(() =>
                        Promise.resolve([...docsState]),
                    ),
                    documentFindOne: jest.fn(
                        (opts: {
                            where: {
                                id: string;
                                route_id: string;
                                user_id: string;
                            };
                        }) =>
                            Promise.resolve(
                                docsState.find(
                                    (d) =>
                                        d.id === opts.where.id &&
                                        d.route_id === opts.where.route_id &&
                                        d.user_id === opts.where.user_id,
                                ) ?? null,
                            ),
                    ),
                    documentDelete: jest.fn(
                        (criteria: {
                            id?: string;
                            route_id?: string;
                            user_id?: string;
                        }) => {
                            if (criteria.id) {
                                docsState = docsState.filter(
                                    (d) => d.id !== criteria.id,
                                );
                            } else if (criteria.route_id) {
                                docsState = [];
                            }
                            return Promise.resolve(undefined);
                        },
                    ),
                    mediaService: {
                        createPresignedDownloadUrl: presignDownloadMock,
                    },
                });

            // Non-owner blocked with 403 Forbidden on all 3 endpoints
            await expect(
                documentsService.getRouteDocuments(otherUser, route.id),
            ).rejects.toThrow(
                new ForbiddenException(
                    'Seyahat evrakları yalnızca rota sahibine özeldir.',
                ),
            );
            await expect(
                documentsService.addRouteDocument(otherUser, route.id, {
                    title: 'Yabancı Evrak',
                    file_name: 'a.pdf',
                    mime_type: 'application/pdf',
                    storage_key: `private/users/${otherUser.id}/routes/${route.id}/documents/a.pdf`,
                }),
            ).rejects.toThrow(ForbiddenException);
            await expect(
                documentsService.removeRouteDocument(
                    otherUser,
                    route.id,
                    'doc-1',
                ),
            ).rejects.toThrow(ForbiddenException);

            // Missing route -> 404 NotFoundException
            await expect(
                documentsService.getRouteDocuments(ownerUser, 'missing-route'),
            ).rejects.toThrow(NotFoundException);

            // Wrong storage_key prefixes rejected with 400 BadRequestException
            await expect(
                documentsService.addRouteDocument(ownerUser, route.id, {
                    title: 'Yanlış Prefix',
                    file_name: 'ticket.pdf',
                    mime_type: 'application/pdf',
                    storage_key: `routes/${route.id}/covers/public.jpg`,
                }),
            ).rejects.toThrow(BadRequestException);

            await expect(
                documentsService.addRouteDocument(ownerUser, route.id, {
                    title: 'Başkasının Alanı',
                    file_name: 'ticket.pdf',
                    mime_type: 'application/pdf',
                    storage_key: `private/users/${otherUser.id}/routes/${route.id}/documents/ticket.pdf`,
                }),
            ).rejects.toThrow(BadRequestException);

            await expect(
                documentsService.addRouteDocument(ownerUser, route.id, {
                    title: 'Path Traversal',
                    file_name: 'ticket.pdf',
                    mime_type: 'application/pdf',
                    storage_key: `private/users/${ownerUser.id}/../other/ticket.pdf`,
                }),
            ).rejects.toThrow(BadRequestException);

            // Owner adds private document
            const added = await documentsService.addRouteDocument(
                ownerUser,
                route.id,
                {
                    title: '  Uçak Bileti  ',
                    file_name: 'tokyo-flight.pdf',
                    mime_type: 'application/pdf',
                    storage_key: `private/users/${ownerUser.id}/routes/${route.id}/documents/flight.pdf`,
                    file_size_bytes: 512000,
                },
            );

            expect(added.id).toBe('doc-1');
            expect(added.title).toBe('Uçak Bileti');
            expect(added.is_private).toBe(true);
            expect(added.user_id).toBe(ownerUser.id);
            expect(added.download_url).toBe(
                `https://signed-private.beenhere.app/private/users/${ownerUser.id}/routes/${route.id}/documents/flight.pdf?sig=short`,
            );

            // Owner lists documents
            const listed = await documentsService.getRouteDocuments(
                ownerUser,
                route.id,
            );
            expect(listed.route_id).toBe(route.id);
            expect(listed.total).toBe(1);
            expect(listed.documents).toHaveLength(1);
            expect(listed.documents[0].download_url).toContain('sig=short');

            // Deleting missing doc -> 404
            await expect(
                documentsService.removeRouteDocument(
                    ownerUser,
                    route.id,
                    'doc-999',
                ),
            ).rejects.toThrow(NotFoundException);

            // Owner deletes document
            const removed = await documentsService.removeRouteDocument(
                ownerUser,
                route.id,
                added.id,
            );
            expect(removed).toEqual({
                deleted: true,
                document_id: added.id,
            });
            expect(documentRepoMock!.delete).toHaveBeenCalledWith({
                id: added.id,
                route_id: route.id,
                user_id: ownerUser.id,
            });

            const listedAfterDelete = await documentsService.getRouteDocuments(
                ownerUser,
                route.id,
            );
            expect(listedAfterDelete.total).toBe(0);
            expect(listedAfterDelete.documents).toEqual([]);
        });

        it('CRITICAL PRIVACY INVARIANT: getRouteDetails returns documents ONLY to owner, omits documents completely (no DB query) for anonymous/other users and public Discovery Deck', async () => {
            const route = {
                id: 'route-priv-1',
                user_id: ownerUser.id,
                title: 'Paris & Lyon',
                status: RouteStatus.PUBLISHED,
                countries: ['FR'],
                cities: ['Paris'],
                currency: 'EUR',
                is_qa_enabled: true,
                created_at: new Date('2026-08-01T10:00:00Z'),
            } as unknown as Route;

            const ownerDoc: RouteDocument = {
                id: 'doc-secret-1',
                route_id: route.id,
                user_id: ownerUser.id,
                title: 'Pasaport & Schengen Vize PDF',
                file_name: 'schengen-visa.pdf',
                mime_type: 'application/pdf',
                file_size_bytes: 340000,
                storage_key: `private/users/${ownerUser.id}/routes/${route.id}/documents/visa.pdf`,
                is_private: true,
                created_at: new Date('2026-08-02T09:00:00Z'),
            };

            const documentFindMock = jest.fn().mockResolvedValue([ownerDoc]);
            const presignDownloadMock = jest.fn((key: string) =>
                Promise.resolve(`https://signed.beenhere.app/${key}`),
            );

            const { enrichmentService, discoveryDeckService } =
                createRoutesServiceHarness({
                    users: [ownerUser, otherUser],
                    qbRoutes: [route],
                    routeFindOne: jest.fn().mockResolvedValue(route),
                    documentFind: documentFindMock,
                    mediaService: {
                        createPresignedDownloadUrl: presignDownloadMock,
                    },
                });

            // 1. Anonymous caller -> NO documents field and NO DB query
            const anonDetails = await enrichmentService.getRouteDetails(
                route.id,
            );
            expect('documents' in anonDetails).toBe(false);
            expect(anonDetails.documents).toBeUndefined();
            expect(documentFindMock).not.toHaveBeenCalled();
            expect(presignDownloadMock).not.toHaveBeenCalled();

            // 2. Different authenticated user -> NO documents field and NO DB query
            const otherDetails = await enrichmentService.getRouteDetails(
                route.id,
                otherUser,
            );
            expect('documents' in otherDetails).toBe(false);
            expect(otherDetails.documents).toBeUndefined();
            expect(documentFindMock).not.toHaveBeenCalled();
            expect(presignDownloadMock).not.toHaveBeenCalled();

            // 3. Public Discovery Deck -> NEVER returns documents and NEVER queries documentRepo
            const deck = await discoveryDeckService.getDiscoveryDeck(
                { mode: 'ROUTES' },
                otherUser,
            );
            expect(deck.items).toHaveLength(1);
            expect('documents' in deck.items[0]).toBe(false);
            expect(documentFindMock).not.toHaveBeenCalled();

            // 4. Route owner -> receives documents with signed download_url
            const ownerDetails = await enrichmentService.getRouteDetails(
                route.id,
                ownerUser,
            );
            expect(documentFindMock).toHaveBeenCalledTimes(1);
            expect(documentFindMock).toHaveBeenCalledWith({
                where: { route_id: route.id, user_id: ownerUser.id },
                order: { created_at: 'DESC' },
            });
            expect(ownerDetails.documents).toHaveLength(1);
            expect(ownerDetails.documents![0]).toMatchObject({
                id: ownerDoc.id,
                title: ownerDoc.title,
                is_private: true,
                download_url: `https://signed.beenhere.app/${ownerDoc.storage_key}`,
            });
        });

        it('CRITICAL PRIVACY INVARIANT: forkRoute NEVER copies source route_documents and deleteRoute cascades route_documents deletion', async () => {
            const sourceRoute = {
                id: 'source-route-priv',
                user_id: ownerUser.id,
                title: 'Kaynak Yayınlanmış Rota',
                status: RouteStatus.PUBLISHED,
                countries: ['IT'],
                cities: ['Roma'],
                currency: 'EUR',
                created_at: new Date('2026-08-01T10:00:00Z'),
            } as unknown as Route;

            const targetRoute = {
                id: 'target-route-fork',
                user_id: otherUser.id,
                title: 'Hedef Taslak Rota',
                status: RouteStatus.DRAFT,
                was_published: false,
                countries: ['IT'],
                cities: ['Roma'],
                created_at: new Date('2026-08-02T10:00:00Z'),
            } as unknown as Route;

            const sourceOwnerDoc: RouteDocument = {
                id: 'doc-owner-secret',
                route_id: sourceRoute.id,
                user_id: ownerUser.id,
                title: 'Gizli Otel Voucher',
                file_name: 'hotel-voucher.pdf',
                mime_type: 'application/pdf',
                file_size_bytes: 120000,
                storage_key: `private/users/${ownerUser.id}/routes/${sourceRoute.id}/documents/voucher.pdf`,
                is_private: true,
                created_at: new Date('2026-08-01T12:00:00Z'),
            };

            const documentCreateMock = jest.fn();
            const documentSaveMock = jest.fn();
            const documentDeleteMock = jest.fn().mockResolvedValue(undefined);
            const documentFindMock = jest.fn(
                (opts: { where: { route_id: string; user_id: string } }) => {
                    if (
                        opts.where.route_id === sourceRoute.id &&
                        opts.where.user_id === ownerUser.id
                    ) {
                        return Promise.resolve([sourceOwnerDoc]);
                    }
                    return Promise.resolve([]);
                },
            );

            const { service, lifecycleService } = createRoutesServiceHarness({
                users: [ownerUser, otherUser],
                routeFindOne: jest.fn((opts: { where: { id: string } }) => {
                    if (opts.where.id === sourceRoute.id) {
                        return Promise.resolve(sourceRoute);
                    }
                    if (opts.where.id === targetRoute.id) {
                        return Promise.resolve(targetRoute);
                    }
                    return Promise.resolve(null);
                }),
                stopFind: jest
                    .fn()
                    .mockResolvedValueOnce([
                        {
                            id: 'src-stop-1',
                            route_id: sourceRoute.id,
                            place_id: 'place-colosseum',
                            day_number: 1,
                            order_index: 0,
                        },
                    ])
                    .mockResolvedValueOnce([])
                    .mockResolvedValue([
                        {
                            id: 'forked-stop-1',
                            route_id: targetRoute.id,
                            place_id: 'place-colosseum',
                            forked_from_route_id: sourceRoute.id,
                            day_number: 1,
                            order_index: 0,
                            media_urls: [],
                        },
                    ]),
                documentCreate: documentCreateMock,
                documentSave: documentSaveMock,
                documentFind: documentFindMock,
                documentDelete: documentDeleteMock,
                mediaService: {
                    createPresignedDownloadUrl: jest.fn((key: string) =>
                        Promise.resolve(`https://signed.beenhere.app/${key}`),
                    ),
                },
            });

            // 1. Fork source stops into otherUser's targetRoute
            const forked = await lifecycleService.forkRoute(
                otherUser,
                sourceRoute.id,
                {
                    target_route_id: targetRoute.id,
                    selected_stop_ids: ['src-stop-1'],
                },
            );

            expect(documentCreateMock).not.toHaveBeenCalled();
            expect(documentSaveMock).not.toHaveBeenCalled();
            expect(
                documentFindMock.mock.calls.some(
                    ([arg]: [
                        { where?: { route_id?: string; user_id?: string } },
                    ]) => arg?.where?.route_id === sourceRoute.id,
                ),
            ).toBe(false);
            expect(forked.documents).toEqual([]);

            // 2. deleteRoute cleans up linked route_documents
            const deleted = await service.deleteRoute(
                ownerUser,
                sourceRoute.id,
            );
            expect(deleted).toEqual({ deleted: true, id: sourceRoute.id });
            expect(documentDeleteMock).toHaveBeenCalledWith({
                route_id: sourceRoute.id,
            });
        });
    });

    describe('Discovery Deck (mode=PLACES) — Auto-Seed Top-Rated Google Places Fallback', () => {
        const makePlace = (id: string, name: string, city = 'Lizbon') => ({
            id,
            default_name: name,
            name_translations: {},
            country_code: 'PT',
            city,
            ui_category: UiCategory.DESTINATION,
            estimated_duration_minutes: 90,
            verified_hype_score: 50,
            status: PlaceStatus.ACTIVE,
        });

        it('triggers seedTopRatedPlacesForLocations with original-case city & countryCodes when DB has < 5 places, refreshes DB query, and returns seeded_from_google_count', async () => {
            const initialPlaces = [makePlace('p-init-1', 'Alfama')];
            const refreshedPlaces = [
                makePlace('p-init-1', 'Alfama'),
                makePlace('p-seed-1', 'Belém Tower'),
                makePlace('p-seed-2', 'Jerónimos Monastery'),
                makePlace('p-seed-3', 'São Jorge Castle'),
                makePlace('p-seed-4', 'LX Factory'),
                makePlace('p-seed-5', 'Time Out Market'),
            ];

            const seedMock = jest.fn().mockResolvedValue({
                seededCount: 5,
                savedPlaces: refreshedPlaces.slice(1),
            });

            const { discoveryDeckService, placeQbMock } =
                createRoutesServiceHarness({
                    seedTopRatedPlacesForLocations: seedMock,
                });

            placeQbMock.getMany
                .mockResolvedValueOnce(initialPlaces)
                .mockResolvedValueOnce(refreshedPlaces);

            const res = await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                cities: 'Lizbon, lizbon',
                countries: 'PT',
                source_modes: 'ORIGINAL_ROUTE',
                lang: 'tr',
                limit: 20,
            });

            expect(seedMock).toHaveBeenCalledTimes(1);
            expect(seedMock).toHaveBeenCalledWith({
                cities: ['Lizbon'],
                countryCodes: ['PT'],
                lang: 'tr',
                targetCount: 50,
                minRating: 4.0,
                maxPhotosPerPlace: 1,
            });
            expect(placeQbMock.getMany).toHaveBeenCalledTimes(2);
            expect(res.mode).toBe('PLACES');
            expect(res.count).toBe(6);
            expect(res.items).toHaveLength(6);
            expect(
                (res as { seeded_from_google_count: number })
                    .seeded_from_google_count,
            ).toBe(5);
            expect(
                (res as { can_fetch_from_google: boolean })
                    .can_fetch_from_google,
            ).toBe(false);
        });

        it('does NOT call seedTopRatedPlacesForLocations when DB already has >= 5 places', async () => {
            const fivePlaces = [
                makePlace('p-1', 'Place 1'),
                makePlace('p-2', 'Place 2'),
                makePlace('p-3', 'Place 3'),
                makePlace('p-4', 'Place 4'),
                makePlace('p-5', 'Place 5'),
            ];
            const seedMock = jest.fn();

            const { discoveryDeckService, placeQbMock } =
                createRoutesServiceHarness({
                    qbPlaces: fivePlaces,
                    seedTopRatedPlacesForLocations: seedMock,
                });

            const res = await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                cities: 'Lizbon',
                countries: 'PT',
                source_modes: 'ORIGINAL_ROUTE',
            });

            expect(seedMock).not.toHaveBeenCalled();
            expect(placeQbMock.getMany).toHaveBeenCalledTimes(1);
            expect(res.count).toBe(5);
            expect(
                (res as { seeded_from_google_count: number })
                    .seeded_from_google_count,
            ).toBe(0);
            expect(
                (res as { can_fetch_from_google: boolean })
                    .can_fetch_from_google,
            ).toBe(false);
        });

        it('does NOT call seedTopRatedPlacesForLocations when source_modes is TRAVELER_ROUTES only', async () => {
            const seedMock = jest.fn();
            const { discoveryDeckService } = createRoutesServiceHarness({
                qbPlaces: [makePlace('p-1', 'Alfama')],
                seedTopRatedPlacesForLocations: seedMock,
            });

            const res = await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                cities: 'Lizbon',
                countries: 'PT',
                source_modes: 'TRAVELER_ROUTES',
            });

            expect(seedMock).not.toHaveBeenCalled();
            expect(
                (res as { seeded_from_google_count: number })
                    .seeded_from_google_count,
            ).toBe(0);
        });

        it('does NOT call seedTopRatedPlacesForLocations when q, vibe, traveler_ids is set, or when no city/country is selected', async () => {
            const seedMock = jest.fn();
            const { discoveryDeckService } = createRoutesServiceHarness({
                qbPlaces: [makePlace('p-1', 'Alfama')],
                seedTopRatedPlacesForLocations: seedMock,
            });

            await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                cities: 'Lizbon',
                countries: 'PT',
                q: 'kale',
            });
            await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                cities: 'Lizbon',
                countries: 'PT',
                vibe: 'Romantik',
            });
            await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                cities: 'Lizbon',
                countries: 'PT',
                traveler_ids: 'user-1',
            });
            await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                source_modes: 'ORIGINAL_ROUTE',
            });

            expect(seedMock).not.toHaveBeenCalled();
        });

        it('degrades gracefully and returns existing DB places without throwing when seedTopRatedPlacesForLocations throws an error', async () => {
            const existingPlaces = [
                makePlace('p-db-1', 'Alfama'),
                makePlace('p-db-2', 'Bairro Alto'),
            ];
            const seedMock = jest
                .fn()
                .mockRejectedValue(new Error('Google API 503 unavailable'));

            const { discoveryDeckService, placeQbMock } =
                createRoutesServiceHarness({
                    qbPlaces: existingPlaces,
                    seedTopRatedPlacesForLocations: seedMock,
                    googlePlacesEnabled: true,
                });

            const res = await discoveryDeckService.getDiscoveryDeck({
                mode: 'PLACES',
                city: 'Lizbon',
                countries: 'PT',
                source_modes: 'ORIGINAL_ROUTE',
            });

            expect(seedMock).toHaveBeenCalledTimes(1);
            expect(placeQbMock.getMany).toHaveBeenCalledTimes(1);
            expect(res.mode).toBe('PLACES');
            expect(res.count).toBe(2);
            expect(res.items).toHaveLength(2);
            expect(
                (res as { seeded_from_google_count: number })
                    .seeded_from_google_count,
            ).toBe(0);
            expect(
                (res as { can_fetch_from_google: boolean })
                    .can_fetch_from_google,
            ).toBe(true);
        });
    });

    describe('Relational Schema Split (RouteRequirements & RouteStats) & Flat JSON Contracts', () => {
        const testUser = {
            id: 'user-split-1',
            username: 'split_traveler',
            display_name: 'Split Traveler',
            global_rank: GlobalRank.PATHFINDER,
            subscription_tier: SubscriptionTier.FREE,
            subscription_expires_at: null,
        } as User;

        it('createDraftRoute, updateRoute, syncRouteDayPlan, and publishRoute persist requirements/budget to route_requirements, initialize route_stats, and return flat response payloads', async () => {
            let storedRoute: Route | null = null;
            let storedStops: Array<Record<string, unknown>> = [];

            const {
                service,
                stopsService,
                lifecycleService,
                routeRequirementsStore,
                routeStatsStore,
                routeRequirementsRepoMock,
                routeStatsRepoMock,
            } = createRoutesServiceHarness({
                users: [testUser],
                routeSave: jest.fn((r: Route) => {
                    storedRoute = {
                        ...r,
                        id: r.id ?? 'route-split-1',
                        created_at:
                            r.created_at ?? new Date('2026-08-01T10:00:00Z'),
                    };
                    return Promise.resolve(storedRoute);
                }),
                routeFindOne: jest.fn(() => Promise.resolve(storedRoute)),
                stopSave: jest.fn((s: Record<string, unknown>) => {
                    const saved = {
                        ...s,
                        id: (s.id as string) ?? 'stop-split-1',
                    };
                    storedStops.push(saved);
                    return Promise.resolve(saved);
                }),
                stopFind: jest.fn(() => Promise.resolve([...storedStops])),
                stopDelete: jest.fn(() => {
                    storedStops = [];
                    return Promise.resolve(undefined);
                }),
            });

            // 1. createDraftRoute creates route_requirements + route_stats and returns flat JSON
            const created = await service.createDraftRoute(testUser, {
                title: 'Split Şema Turu',
                countries: ['IT'],
                cities: ['Roma'],
                departure_country_code: 'tr',
                departure_city: 'İstanbul',
                adults_count: 2,
                children_count: 1,
                accommodation_types: [RouteAccommodationType.HOTEL],
                transport_types: [RouteTransportType.FLIGHT],
                is_budget_enabled: true,
                currency: 'EUR',
                estimated_min_budget: 500,
                estimated_total_budget: 1000,
                budget_breakdown: { stay: 600, food: 400 },
                stops: [
                    {
                        place_id: '11111111-1111-4111-8111-111111111111',
                        rating: 5,
                    },
                ],
            });

            expect(routeRequirementsRepoMock.save).toHaveBeenCalled();
            expect(routeStatsRepoMock.save).toHaveBeenCalled();
            expect(routeRequirementsStore.get(created.id)).toMatchObject({
                route_id: created.id,
                departure_country_code: 'TR',
                departure_city: 'İstanbul',
                adults_count: 2,
                children_count: 1,
                travelers_count: 3,
                currency: 'EUR',
                estimated_min_budget: 500,
                estimated_total_budget: 1000,
            });
            expect(routeStatsStore.get(created.id)).toEqual({
                route_id: created.id,
                fork_count: 0,
                swipe_right_count: 0,
                swipe_left_count: 0,
            });
            expect('requirements' in (created as Record<string, unknown>)).toBe(
                false,
            );
            expect('stats' in (created as Record<string, unknown>)).toBe(false);
            expect(created.departure_country_code).toBe('TR');
            expect(created.currency).toBe('EUR');
            expect(created.fork_count).toBe(0);

            // 2. updateRoute updates route_requirements and returns flat JSON
            const updated = await service.updateRoute(testUser, created.id, {
                currency: 'USD',
                estimated_total_budget: 1400,
            });
            expect(routeRequirementsStore.get(created.id)).toMatchObject({
                currency: 'USD',
                estimated_total_budget: 1400,
                estimated_total_budget_usd: 1400,
            });
            expect('requirements' in (updated as Record<string, unknown>)).toBe(
                false,
            );
            expect(updated.currency).toBe('USD');
            expect(updated.estimated_total_budget).toBe(1400);

            // 3. syncRouteDayPlan persists departure/accommodation/transport into route_requirements
            const synced = await stopsService.syncRouteDayPlan(
                testUser,
                created.id,
                {
                    planning_mode: RoutePlanningMode.DAILY,
                    duration_days: 2,
                    departure_country_code: 'de',
                    departure_city: 'Berlin',
                    accommodation_types: [
                        RouteAccommodationType.BOUTIQUE_HOTEL,
                    ],
                    transport_types: [RouteTransportType.TRAIN_BUS],
                    days: [
                        {
                            day_number: 1,
                            stops: [
                                {
                                    place_id:
                                        '11111111-1111-4111-8111-111111111111',
                                },
                            ],
                        },
                    ],
                },
            );
            expect(routeRequirementsStore.get(created.id)).toMatchObject({
                departure_country_code: 'DE',
                departure_city: 'Berlin',
                accommodation_types: [RouteAccommodationType.BOUTIQUE_HOTEL],
                transport_types: [RouteTransportType.TRAIN_BUS],
            });
            expect('requirements' in (synced as Record<string, unknown>)).toBe(
                false,
            );
            expect(synced.departure_country_code).toBe('DE');
            expect(synced.departure_city).toBe('Berlin');

            // 4. publishRoute updates budget in route_requirements and returns flat JSON
            const published = await lifecycleService.publishRoute(
                testUser,
                created.id,
                {
                    currency: 'EUR',
                    estimated_min_budget: 800,
                    estimated_total_budget: 1600,
                    budget_breakdown: { stay: 1000, food: 600 },
                },
            );
            expect(routeRequirementsStore.get(created.id)).toMatchObject({
                currency: 'EUR',
                estimated_min_budget: 800,
                estimated_total_budget: 1600,
            });
            expect(
                'requirements' in (published as Record<string, unknown>),
            ).toBe(false);
            expect('stats' in (published as Record<string, unknown>)).toBe(
                false,
            );
            expect(published.status).toBe(RouteStatus.PUBLISHED);
            expect(published.estimated_total_budget).toBe(1600);
        });

        it('recordSwipe updates route_stats without writing to routes table', async () => {
            const route = {
                id: 'route-swipe-split-1',
                user_id: testUser.id,
                title: 'Swipe Hedef Rota',
                status: RouteStatus.PUBLISHED,
                created_at: new Date('2026-08-01T10:00:00Z'),
            } as unknown as Route;

            const {
                discoveryDeckService,
                routeRepoMock,
                routeStatsRepoMock,
                routeStatsStore,
            } = createRoutesServiceHarness({
                users: [testUser],
                routeFindOne: jest.fn().mockResolvedValue(route),
            });

            // First RIGHT swipe creates route_stats row with swipe_right_count = 1
            const res1 = await discoveryDeckService.recordSwipe(route.id, {
                direction: 'RIGHT',
            });
            expect(res1).toEqual({
                route_id: route.id,
                direction: 'RIGHT',
                creator_trust_score: 100,
            });
            expect(routeStatsStore.get(route.id)).toEqual({
                route_id: route.id,
                fork_count: 0,
                swipe_right_count: 1,
                swipe_left_count: 0,
            });

            // Second LEFT swipe increments existing route_stats row
            const res2 = await discoveryDeckService.recordSwipe(route.id, {
                direction: 'LEFT',
            });
            expect(res2.direction).toBe('LEFT');
            expect(routeStatsStore.get(route.id)).toEqual({
                route_id: route.id,
                fork_count: 0,
                swipe_right_count: 1,
                swipe_left_count: 1,
            });

            // Zero writes to routes table
            expect(routeStatsRepoMock.save).toHaveBeenCalledTimes(1);
            expect(routeStatsRepoMock.increment).toHaveBeenCalledTimes(1);
            expect(routeRepoMock.increment).not.toHaveBeenCalled();
            expect(routeRepoMock.save).not.toHaveBeenCalled();
        });
    });

    describe('RoutesModule — NestJS DI & Acyclic Module Wiring', () => {
        it('compiles RoutesModule with zero circular/missing dependencies and registers static controllers before RoutesController', async () => {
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
                    RoutesModule,
                ],
            })
                .overrideProvider(getRepositoryToken(Route))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(RouteRequirements))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(RouteStats))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(RouteStop))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(RouteStay))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(RouteQuestion))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(RouteDocument))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(Place))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(User))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(PlaceList))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(PlaceListItem))
                .useValue(mockRepo)
                .overrideProvider(getQueueToken(PLACE_REFRESH_QUEUE))
                .useValue(mockQueue)
                .overrideProvider(UsersService)
                .useValue({ isPremiumActive: jest.fn(() => false) })
                .overrideProvider(GeographyService)
                .useValue({
                    getRatePerUsd: jest.fn(() => Promise.resolve(null)),
                })
                .overrideProvider(GamificationService)
                .useValue({
                    addRegionalPointsForRoute: jest.fn(),
                    recordPlaceVisitReward: jest.fn(),
                    recalculateUserTrustScore: jest.fn(),
                })
                .overrideProvider(MediaService)
                .useValue({
                    validateStopMediaQuota: jest.fn(),
                    createPresignedDownloadUrl: jest.fn(),
                })
                .overrideProvider(MediaQuotaPolicy)
                .useValue({
                    validateStopMediaQuota: jest.fn(),
                })
                .overrideProvider(PlacesService)
                .useValue({
                    findById: jest.fn(),
                    addCommunityVibes: jest.fn(),
                    addCommunityWarnings: jest.fn(),
                })
                .overrideProvider(PlaceAutoSeedService)
                .useValue({
                    seedTopRatedPlacesForLocations: jest.fn(),
                })
                .overrideProvider(PlaceEnrichmentMapper)
                .useValue(new PlaceEnrichmentMapper())
                .overrideProvider(ConfigService)
                .useValue(new ConfigService())
                .compile();

            expect(moduleRef.get(RouteDiscoveryController)).toBeInstanceOf(
                RouteDiscoveryController,
            );
            expect(moduleRef.get(RouteQaController)).toBeInstanceOf(
                RouteQaController,
            );
            expect(moduleRef.get(RouteDocumentsController)).toBeInstanceOf(
                RouteDocumentsController,
            );
            expect(moduleRef.get(RouteStopsController)).toBeInstanceOf(
                RouteStopsController,
            );
            expect(moduleRef.get(RoutesController)).toBeInstanceOf(
                RoutesController,
            );

            expect(moduleRef.get(RoutePlanningMapper)).toBeInstanceOf(
                RoutePlanningMapper,
            );
            expect(moduleRef.get(RouteQuotaPolicy)).toBeInstanceOf(
                RouteQuotaPolicy,
            );
            expect(moduleRef.get(RouteEnrichmentService)).toBeInstanceOf(
                RouteEnrichmentService,
            );
            expect(moduleRef.get(RouteDiscoveryDeckService)).toBeInstanceOf(
                RouteDiscoveryDeckService,
            );
            expect(moduleRef.get(RouteStopsService)).toBeInstanceOf(
                RouteStopsService,
            );
            expect(moduleRef.get(RouteLifecycleService)).toBeInstanceOf(
                RouteLifecycleService,
            );
            expect(moduleRef.get(RouteDocumentsService)).toBeInstanceOf(
                RouteDocumentsService,
            );
            expect(moduleRef.get(RouteQaService)).toBeInstanceOf(
                RouteQaService,
            );
            expect(moduleRef.get(RouteLocationSyncService)).toBeInstanceOf(
                RouteLocationSyncService,
            );
            expect(moduleRef.get(RoutesService)).toBeInstanceOf(RoutesService);

            // RouteDiscoveryController & RouteQaController must precede RoutesController so /routes/discovery-deck, /routes/deck-travelers, /routes/qa/me beat /routes/:id
            const registeredControllers = Reflect.getMetadata(
                'controllers',
                RoutesModule,
            ) as Array<unknown>;
            expect(registeredControllers).toEqual([
                RouteDiscoveryController,
                RouteQaController,
                RouteDocumentsController,
                RouteStopsController,
                RoutesController,
            ]);
            for (const ctrl of registeredControllers) {
                expect(Reflect.getMetadata(PATH_METADATA, ctrl as object)).toBe(
                    'routes',
                );
            }

            await moduleRef.close();
        });
    });
});
