import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
    GLOBAL_RANK_LABELS,
    GlobalRank,
    PlaceStatus,
    RouteDateMode,
    RouteStatus,
    STAY_TYPE_LABELS_TR,
    StayType,
    SubscriptionTier,
    UiCategory,
    VerificationType,
} from '../../common/enums';
import { BASELINE_USD_EXCHANGE_RATES } from '../../common/constants/geography.constants';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import {
    CreateRouteDto,
    CreateRouteStayInputDto,
    DiscoveryDeckQueryDto,
    PublishRouteDto,
    UpdateRouteDto,
} from './dto/routes.dto';
import { Route } from './entities/route.entity';
import { RoutesService } from './routes.service';

function createQueryBuilderMock<T>(items: T[]) {
    return {
        innerJoin: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue(items),
    };
}

function createRoutesServiceHarness(options?: {
    users?: User[];
    qbRoutes?: Route[];
    qbPlaces?: unknown[];
    routeFindOne?: jest.Mock;
    routeSave?: jest.Mock;
    stopFind?: jest.Mock;
    stopSave?: jest.Mock;
    stayFind?: jest.Mock;
    staySave?: jest.Mock;
    stayDelete?: jest.Mock;
    placeFind?: jest.Mock;
    questionFind?: jest.Mock;
    includeManager?: boolean;
    geographyService?: { getRatePerUsd: jest.Mock };
}) {
    const users = options?.users ?? [];
    const routeQbMock = createQueryBuilderMock(options?.qbRoutes ?? []);
    const placeQbMock = createQueryBuilderMock(options?.qbPlaces ?? []);

    const userRepoMock = {
        find: jest.fn().mockResolvedValue(users),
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

    const placeRepoMock = {
        find: options?.placeFind ?? jest.fn().mockResolvedValue([]),
        createQueryBuilder: jest.fn().mockReturnValue(placeQbMock),
    };

    const questionRepoMock = options?.questionFind
        ? { find: options.questionFind }
        : undefined;

    const placesServiceMock = {
        findById: jest.fn(),
        addCommunityVibes: jest.fn().mockResolvedValue(undefined),
        addCommunityWarnings: jest.fn().mockResolvedValue(undefined),
        buildPlaceWarnings: jest.fn().mockReturnValue({
            is_closed: false,
            status_warning: null,
            opening_hours_warning: null,
            community_warning_badges: [],
            warnings: [],
        }),
    };

    const gamificationServiceMock = {
        addRegionalPointsForRoute: jest.fn().mockResolvedValue(undefined),
        recordPlaceVisitReward: jest.fn().mockResolvedValue(undefined),
        recalculateUserTrustScore: jest.fn().mockResolvedValue(100),
    };

    const usersService = new UsersService({} as never);

    const service = new RoutesService(
        routeRepoMock as never,
        stopRepoMock as never,
        stayRepoMock as never,
        placeRepoMock as never,
        new ConfigService(),
        usersService,
        placesServiceMock as never,
        gamificationServiceMock as never,
        undefined,
        questionRepoMock as never,
        options?.geographyService as never,
    );

    return {
        service,
        routeRepoMock,
        stopRepoMock,
        stayRepoMock,
        placeRepoMock,
        userRepoMock,
        routeQbMock,
        placeQbMock,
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
            const { service } = createRoutesServiceHarness();

            expect(service.resolveRouteContinent(['TR'], 'ASIA')).toBe('ASIA');
            expect(service.resolveRouteContinent(['DE'], 'Avrupa')).toBe(
                'EUROPE',
            );
            expect(service.resolveRouteContinent(['JP'], null)).toBe('ASIA');
            expect(service.resolveRouteContinent(['İtalya'], 'GLOBAL')).toBe(
                'EUROPE',
            );
            expect(service.resolveRouteContinent([], null)).toBeNull();
        });

        it('translates country codes and aliases into Turkish catalog names', () => {
            const { service } = createRoutesServiceHarness();

            expect(
                service.resolveRouteCountryNames([
                    'TR',
                    'Italy',
                    'Almanya',
                    'TR',
                    'CustomLand',
                ]),
            ).toEqual(['Türkiye', 'İtalya', 'Almanya', 'CustomLand']);
        });

        it('formats date_range_text in priority order: date_range_label -> start/end dates -> flexible_period -> date_mode', () => {
            const { service } = createRoutesServiceHarness();

            expect(
                service.formatDateRangeText({
                    date_range_label: '12 - 19 Ağustos 2026',
                    start_date: new Date('2026-08-01'),
                    end_date: new Date('2026-08-05'),
                    flexible_period: 'Yaz',
                    date_mode: RouteDateMode.CUSTOM_RANGE,
                }),
            ).toBe('12 - 19 Ağustos 2026');

            expect(
                service.formatDateRangeText({
                    date_range_label: null,
                    start_date: new Date('2026-08-12'),
                    end_date: new Date('2026-08-19'),
                    flexible_period: 'Yaz',
                    date_mode: RouteDateMode.CUSTOM_RANGE,
                }),
            ).toBe('12 - 19 Ağustos 2026');

            expect(
                service.formatDateRangeText({
                    date_range_label: null,
                    start_date: new Date('2026-07-28'),
                    end_date: new Date('2026-08-03'),
                    flexible_period: null,
                    date_mode: RouteDateMode.CUSTOM_RANGE,
                }),
            ).toBe('28 Temmuz - 3 Ağustos 2026');

            expect(
                service.formatDateRangeText({
                    date_range_label: null,
                    start_date: null,
                    end_date: null,
                    flexible_period: 'İlkbahar / Sonbahar',
                    date_mode: RouteDateMode.FLEXIBLE,
                }),
            ).toBe('İlkbahar / Sonbahar');

            expect(
                service.formatDateRangeText({
                    date_range_label: null,
                    start_date: null,
                    end_date: null,
                    flexible_period: null,
                    date_mode: RouteDateMode.UPCOMING_WEEKEND,
                }),
            ).toBe('Bu Hafta Sonu');

            expect(
                service.formatDateRangeText({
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
                service.formatDateRangeText({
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
            const emptyMap = await withoutManager.service.resolveAuthorMap([
                'u1',
            ]);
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
            const authorMap = await withManager.service.resolveAuthorMap([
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

            const { service } = createRoutesServiceHarness({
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
            expect(storedRoute!.is_budget_enabled).toBe(true);
            expect(storedRoute!.estimated_min_budget).toBe(1000);
            expect(storedRoute!.estimated_min_budget_usd).toBe(1086.96);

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

            const { service, stayRepoMock } = createRoutesServiceHarness({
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

            const stay = await service.addStayToRoute(user, existingRoute.id, {
                stay_type: StayType.HOTEL_5_STAR,
                hotel_name: 'Park Hyatt Tokyo',
                custom_stay_label: 'Şehir Oteli',
                nights_count: 4,
            });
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
            const { service } = createRoutesServiceHarness({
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

            const published = await service.publishRoute(user, draftRoute.id, {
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
            });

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

            const updated = await service.updateRoute(
                user,
                'route-seasons-1',
                {
                    date_mode: RouteDateMode.SEASONS,
                    flexible_period: 'Kış • Aralık - Şubat 2027',
                    date_range_label: null as unknown as string,
                },
            );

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
            const { service } = createRoutesServiceHarness({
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
            } as Route;

            await expect(
                service.publishRoute(user, validCustom.id, {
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

            const { service, routeQbMock } = createRoutesServiceHarness({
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

            const result = await service.getDiscoveryDeck({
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
                            'estimated_total_budget >= :minBudget',
                        ) && c.params?.minBudget === 10000,
                ),
            ).toBe(true);
            expect(
                whereCalls.some(
                    (c) =>
                        c.sql.includes(
                            'estimated_total_budget <= :maxBudget',
                        ) && c.params?.maxBudget === 30000,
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
            const { service, placeQbMock, routeQbMock } =
                createRoutesServiceHarness();

            await service.getDiscoveryDeck({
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

            await service.getDiscoveryDeck({
                mode: 'ROUTES',
                regions: 'non_existent_region_xyz',
            });
            expect(routeQbMock.andWhere).toHaveBeenCalledWith('1 = 0');
        });

        it('expands city/cities filters with bilingual TR/EN variants (Roma<->Rome, İstanbul<->Istanbul, Atina<->Athens) in ROUTES and PLACES modes', async () => {
            const { service, routeQbMock, placeQbMock } =
                createRoutesServiceHarness();

            await service.getDiscoveryDeck({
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

            await service.getDiscoveryDeck({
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

            const { service } = createRoutesServiceHarness({
                users: [owner, asker],
                routeFindOne: jest.fn().mockResolvedValue(route),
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

            const details = await service.getRouteDetails(route.id);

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

            const { service } = createRoutesServiceHarness({
                users: [owner, asker],
                routeFindOne: jest.fn().mockResolvedValue({
                    id: 'route-qa-1',
                    user_id: owner.id,
                    is_qa_enabled: true,
                }),
                questionFind: jest.fn().mockResolvedValue(questions),
            });

            const routeQuestions =
                await service.getRouteQuestions('route-qa-1');
            expect(routeQuestions.items[0].asker_username).toBe('mert_gezgin');
            expect(routeQuestions.items[0].asker_display_name).toBe(
                'Mert Arslan',
            );

            const myQuestions = await service.getMyReceivedQuestions(owner, {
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
            const getRatePerUsd = jest.fn(async (code: string) => {
                if (code === 'THB') return 35.0;
                if (code === 'GBP') return 0.8;
                return null;
            });

            const { service: serviceWithGeo } = createRoutesServiceHarness({
                geographyService: { getRatePerUsd },
            });

            // Explicit USD bypasses conversion
            expect(
                await serviceWithGeo.resolveBudgetUsd(10000, 'THB', 333),
            ).toBe(333);
            expect(await serviceWithGeo.resolveBudgetUsd(null, 'THB')).toBeNull();

            // Uses GeographyService DB rate when available
            expect(
                await serviceWithGeo.resolveBudgetUsd(3500, 'THB'),
            ).toBe(100);
            expect(getRatePerUsd).toHaveBeenCalledWith('THB');

            expect(await serviceWithGeo.resolveBudgetUsd(800, 'GBP')).toBe(
                1000,
            );
            expect(getRatePerUsd).toHaveBeenCalledWith('GBP');

            // Falls back to BASELINE_USD_EXCHANGE_RATES when GeographyService returns null
            const expectedJpy = Number(
                (15400 / BASELINE_USD_EXCHANGE_RATES.JPY.rate_per_usd).toFixed(
                    2,
                ),
            );
            expect(
                await serviceWithGeo.resolveBudgetUsd(15400, 'JPY'),
            ).toBe(expectedJpy);

            // Works without GeographyService injected (unit test baseline fallback)
            const { service: serviceWithoutGeo } = createRoutesServiceHarness();
            const expectedThbBaseline = Number(
                (3480 / BASELINE_USD_EXCHANGE_RATES.THB.rate_per_usd).toFixed(
                    2,
                ),
            );
            expect(
                await serviceWithoutGeo.resolveBudgetUsd(3480, 'THB'),
            ).toBe(expectedThbBaseline);
            expect(
                await serviceWithoutGeo.resolveBudgetUsd(3450, 'TRY'),
            ).toBe(100);
            expect(
                await serviceWithoutGeo.resolveBudgetUsd(250, 'USD'),
            ).toBe(250);
        });

        it('creates and updates routes in THB and GBP with accurate USD totals and resolves local_currency_symbol (฿, £, ¥, د.إ)', async () => {
            let storedRoute: Route | null = null;
            const getRatePerUsd = jest.fn(async (code: string) => {
                if (code === 'THB') return 35.0;
                if (code === 'GBP') return 0.8;
                return null;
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
            const { service: deckService } = createRoutesServiceHarness({
                users: [user],
                qbRoutes: [
                    {
                        id: 'r-jpy',
                        user_id: user.id,
                        title: 'Tokyo Turu',
                        status: RouteStatus.PUBLISHED,
                        countries: ['JP'],
                        cities: ['Tokyo'],
                        currency: 'JPY',
                        estimated_total_budget: 154000,
                        estimated_total_budget_usd: 1000,
                        created_at: new Date('2026-08-01T10:00:00Z'),
                    } as unknown as Route,
                    {
                        id: 'r-aed',
                        user_id: user.id,
                        title: 'Dubai Turu',
                        status: RouteStatus.PUBLISHED,
                        countries: ['AE'],
                        cities: ['Dubai'],
                        currency: 'AED',
                        estimated_total_budget: 3672.5,
                        estimated_total_budget_usd: 1000,
                        created_at: new Date('2026-08-01T10:00:00Z'),
                    } as unknown as Route,
                ],
            });

            const deck = await deckService.getDiscoveryDeck({ mode: 'ROUTES' });
            expect(deck.items[0].local_currency_symbol).toBe('¥');
            expect(deck.items[1].local_currency_symbol).toBe('د.إ');
        });
    });
});
