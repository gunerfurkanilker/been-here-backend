import {
    CONTINENT_LABELS,
    SUB_REGIONS_CATALOG,
} from '../../common/constants/geography.constants';
import {
    GLOBAL_RANK_LABELS,
    GlobalRank,
    VerificationType,
} from '../../common/enums';
import { RouteStats } from '../routes/entities/route-stats.entity';
import { User } from '../users/entities/user.entity';
import { calculateForkRewardPoints } from './calculators/fork-reward.calculator';
import { GamificationService } from './gamification.service';

function createQueryBuilderMock(rawRows: unknown[]) {
    return {
        innerJoin: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        addGroupBy: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue(rawRows),
    };
}

describe('GamificationService — Mobile Sync (Geography Tree, Leaderboard Schema & Visit Count)', () => {
    describe('recordPlaceVisitReward', () => {
        const incrementMock = jest.fn();
        const userFindOneMock = jest.fn();
        const userSaveMock = jest.fn((u: User) => Promise.resolve(u));

        let service: GamificationService;

        beforeEach(() => {
            incrementMock.mockClear();
            userFindOneMock.mockClear();
            userSaveMock.mockClear();
            userFindOneMock.mockResolvedValue({
                id: 'u1',
                global_points: 100,
                global_rank: GlobalRank.WANDERER,
            });

            service = new GamificationService(
                {
                    findOne: userFindOneMock,
                    save: userSaveMock,
                } as never,
                {
                    increment: incrementMock,
                    findOne: jest.fn().mockResolvedValue({
                        id: 'place-1',
                        country_code: 'TR',
                        city: 'İzmir',
                    }),
                } as never,
                {} as never,
                {} as never,
            );
        });

        it('increments both verified_hype_score and verified_visit_count for GEO_VERIFIED and PHOTO_VERIFIED, and neither for MANUAL', async () => {
            await service.recordPlaceVisitReward(
                'u1',
                'place-1',
                VerificationType.MANUAL,
            );
            expect(incrementMock).not.toHaveBeenCalled();

            await service.recordPlaceVisitReward(
                'u1',
                'place-1',
                VerificationType.PHOTO_VERIFIED,
            );
            expect(incrementMock).toHaveBeenCalledWith(
                { id: 'place-1' },
                'verified_hype_score',
                1,
            );
            expect(incrementMock).toHaveBeenCalledWith(
                { id: 'place-1' },
                'verified_visit_count',
                1,
            );

            incrementMock.mockClear();

            await service.recordPlaceVisitReward(
                'u1',
                'place-1',
                VerificationType.GEO_VERIFIED,
            );
            expect(incrementMock).toHaveBeenCalledWith(
                { id: 'place-1' },
                'verified_hype_score',
                3,
            );
            expect(incrementMock).toHaveBeenCalledWith(
                { id: 'place-1' },
                'verified_visit_count',
                1,
            );
        });
    });

    describe('getGeographyHierarchy', () => {
        const publishedRoutes = [
            { id: 'r1', countries: ['TR', 'IT'] },
            { id: 'r2', countries: ['DE'] },
            { id: 'r3', countries: ['TH'] },
        ];

        let service: GamificationService;

        beforeEach(() => {
            service = new GamificationService(
                {} as never,
                {} as never,
                {
                    find: jest.fn().mockResolvedValue(publishedRoutes),
                } as never,
                {} as never,
            );
        });

        it('returns global_option.image_url, continent image_url, sub-regions, and enriched countries with flag_emoji, image_url, cities', async () => {
            const tree = await service.getGeographyHierarchy();

            expect(tree.global_option).toEqual({
                continent: 'GLOBAL',
                name_tr: 'Global',
                name_en: 'Global',
                image_url: CONTINENT_LABELS.GLOBAL.image_url,
                total_routes_count: 3,
            });

            const europe = tree.continents.find(
                (c) => c.continent === 'EUROPE',
            );
            expect(europe).toBeDefined();
            expect(europe?.image_url).toBe(CONTINENT_LABELS.EUROPE.image_url);

            const expectedEuropeRegions = SUB_REGIONS_CATALOG.filter(
                (r) => r.continent === 'EUROPE',
            );
            expect(europe?.regions).toHaveLength(expectedEuropeRegions.length);

            const southernMed = europe?.regions.find(
                (r) => r.id === 'southern_europe_med',
            );
            expect(southernMed).toEqual(
                expect.objectContaining({
                    id: 'southern_europe_med',
                    name_tr: 'Güney Avrupa & Akdeniz',
                    name_en: 'Southern Europe & Mediterranean',
                    country_codes: ['IT', 'TR'],
                    route_count: 1,
                }),
            );
            expect(southernMed?.image_url).toBeTruthy();

            const turkey = europe?.countries.find((c) => c.code === 'TR');
            expect(turkey).toBeDefined();
            expect(turkey?.flag_emoji).toBe('🇹🇷');
            expect(turkey?.image_url).toBeTruthy();
            expect(Array.isArray(turkey?.cities)).toBe(true);
            expect(turkey?.cities.length).toBeGreaterThan(0);
            expect(turkey?.route_count).toBe(1);
        });

        it('filters sub-regions by region name and by member country names (including Turkish İ normalization)', async () => {
            const byRegionName =
                await service.getGeographyHierarchy('İskandinavya');
            const europeByRegion = byRegionName.continents.find(
                (c) => c.continent === 'EUROPE',
            );
            expect(europeByRegion?.regions.map((r) => r.id)).toEqual([
                'scandinavia',
            ]);
            expect(europeByRegion?.countries).toEqual([]);

            const byCountryName = await service.getGeographyHierarchy('italya');
            const europeByCountry = byCountryName.continents.find(
                (c) => c.continent === 'EUROPE',
            );
            expect(europeByCountry?.countries.map((c) => c.code)).toEqual([
                'IT',
            ]);
            expect(europeByCountry?.regions.map((r) => r.id)).toEqual(
                expect.arrayContaining([
                    'western_europe',
                    'southern_europe_med',
                ]),
            );
        });

        it('uses GeographyService DB hierarchy (name_translations & Balkans/Balkanlar) when injected and non-empty', async () => {
            const routeFindMock = jest.fn();
            const getGeographyTreeMock = jest.fn().mockResolvedValue({
                lang: 'en',
                global_option: {
                    code: 'GLOBAL',
                    name: 'Global',
                    default_name: 'Global',
                    name_translations: { tr: 'Global', en: 'Global' },
                    image_url: CONTINENT_LABELS.GLOBAL.image_url,
                    places_count: 12,
                    routes_count: 4,
                },
                continents: [
                    {
                        id: 'cont-eu',
                        code: 'EUROPE',
                        name: 'Europe',
                        default_name: 'Avrupa',
                        name_translations: { tr: 'Avrupa', en: 'Europe' },
                        image_url: CONTINENT_LABELS.EUROPE.image_url,
                        places_count: 10,
                        routes_count: 4,
                        regions: [
                            {
                                id: 'balkans',
                                uuid: 'reg-balkans',
                                code: 'balkans',
                                continent_code: 'EUROPE',
                                name: 'Balkans',
                                default_name: 'Balkanlar',
                                name_translations: {
                                    tr: 'Balkanlar',
                                    en: 'Balkans',
                                },
                                image_url: 'https://cdn.example/balkans.jpg',
                                country_codes: ['TR', 'GR', 'HR'],
                                country_names: ['Turkey', 'Greece', 'Croatia'],
                                places_count: 8,
                                routes_count: 3,
                            },
                        ],
                        countries: [
                            {
                                id: 'ctry-hr',
                                code: 'HR',
                                continent_code: 'EUROPE',
                                name: 'Croatia',
                                default_name: 'Hırvatistan',
                                name_translations: {
                                    tr: 'Hırvatistan',
                                    en: 'Croatia',
                                },
                                aliases: ['Hrvatska'],
                                flag_emoji: '🇭🇷',
                                image_url: 'https://cdn.example/hr.jpg',
                                places_count: 4,
                                routes_count: 2,
                                cities: [
                                    {
                                        id: 'city-dbv',
                                        slug: 'hr:dubrovnik',
                                        country_code: 'HR',
                                        name: 'Dubrovnik',
                                        default_name: 'Dubrovnik',
                                        name_translations: {
                                            tr: 'Dubrovnik',
                                            en: 'Dubrovnik',
                                        },
                                        image_url:
                                            'https://cdn.example/dubrovnik.jpg',
                                        is_popular: true,
                                        places_count: 3,
                                        routes_count: 2,
                                    },
                                ],
                            },
                        ],
                    },
                ],
                popular_suggestions: {
                    cities: [],
                    regions: [],
                    continents: [],
                },
            });

            const dbService = new GamificationService(
                {} as never,
                {} as never,
                { find: routeFindMock } as never,
                {} as never,
                undefined,
                { getGeographyTree: getGeographyTreeMock } as never,
            );

            const tree = await dbService.getGeographyHierarchy('Balkans', 'en');

            expect(getGeographyTreeMock).toHaveBeenCalledWith({
                lang: 'en',
                q: 'Balkans',
                scope: 'routes',
            });
            expect(routeFindMock).not.toHaveBeenCalled();

            expect(tree.global_option).toEqual({
                continent: 'GLOBAL',
                name: 'Global',
                name_tr: 'Global',
                name_en: 'Global',
                name_translations: { tr: 'Global', en: 'Global' },
                image_url: CONTINENT_LABELS.GLOBAL.image_url,
                total_routes_count: 4,
                routes_count: 4,
                places_count: 12,
            });

            const europe = tree.continents.find(
                (c) => c.continent === 'EUROPE',
            );
            expect(europe).toEqual(
                expect.objectContaining({
                    continent: 'EUROPE',
                    name: 'Europe',
                    name_tr: 'Avrupa',
                    name_en: 'Europe',
                    name_translations: { tr: 'Avrupa', en: 'Europe' },
                    image_url: CONTINENT_LABELS.EUROPE.image_url,
                    total_routes_count: 4,
                    all_option: {
                        code: 'ALL',
                        name: 'All',
                        name_tr: 'Tümü',
                        name_en: 'All',
                        name_translations: { tr: 'Tümü', en: 'All' },
                    },
                }),
            );

            expect(europe?.regions).toEqual([
                expect.objectContaining({
                    id: 'balkans',
                    name: 'Balkans',
                    name_tr: 'Balkanlar',
                    name_en: 'Balkans',
                    name_translations: { tr: 'Balkanlar', en: 'Balkans' },
                    country_codes: ['TR', 'GR', 'HR'],
                    route_count: 3,
                }),
            ]);

            expect(europe?.countries).toEqual([
                expect.objectContaining({
                    code: 'HR',
                    name: 'Croatia',
                    name_tr: 'Hırvatistan',
                    name_en: 'Croatia',
                    name_translations: { tr: 'Hırvatistan', en: 'Croatia' },
                    flag_emoji: '🇭🇷',
                    route_count: 2,
                    cities: [
                        expect.objectContaining({
                            slug: 'hr:dubrovnik',
                            name: 'Dubrovnik',
                            name_translations: {
                                tr: 'Dubrovnik',
                                en: 'Dubrovnik',
                            },
                            routes_count: 2,
                        }),
                    ],
                }),
            ]);
        });

        it('falls back to static catalog when GeographyService returns empty DB tables', async () => {
            const routeFindMock = jest.fn().mockResolvedValue(publishedRoutes);
            const emptyTreeMock = jest.fn().mockResolvedValue({
                lang: 'tr',
                global_option: {
                    code: 'GLOBAL',
                    name: 'Global',
                    default_name: 'Global',
                    name_translations: { tr: 'Global', en: 'Global' },
                    image_url: CONTINENT_LABELS.GLOBAL.image_url,
                    places_count: 0,
                    routes_count: 0,
                },
                continents: [],
                popular_suggestions: {
                    cities: [],
                    regions: [],
                    continents: [],
                },
            });

            const fallbackService = new GamificationService(
                {} as never,
                {} as never,
                { find: routeFindMock } as never,
                {} as never,
                undefined,
                { getGeographyTree: emptyTreeMock } as never,
            );

            const tree = await fallbackService.getGeographyHierarchy();
            expect(emptyTreeMock).toHaveBeenCalled();
            expect(routeFindMock).toHaveBeenCalled();
            expect(tree.global_option.total_routes_count).toBe(3);
            const europe = tree.continents.find(
                (c) => c.continent === 'EUROPE',
            );
            expect(europe?.regions.some((r) => r.id === 'balkans')).toBe(true);
        });
    });

    describe('getLeaderboard — Unified Item Schema', () => {
        const expectedKeys = [
            'avatar_url',
            'avatar_urls',
            'display_name',
            'global_points',
            'global_rank',
            'points',
            'published_routes_count',
            'rank_label',
            'rank_position',
            'regional_points',
            'user_id',
            'username',
            'verified_visits_count',
        ];

        it('returns identical normalized item keys across GLOBAL_POINTS, USER_REGIONAL_SCORES_TABLE, and REGIONAL_POINTS', async () => {
            const topUsers = [
                {
                    id: 'u-global-1',
                    username: 'furkan_yolda',
                    display_name: 'Furkan Güner',
                    avatar_url: 'https://cdn.example/u1.png',
                    avatar_urls: [
                        'https://cdn.example/u1.png',
                        'https://cdn.example/u1-alt.png',
                    ],
                    global_points: 52400,
                    global_rank: GlobalRank.MASTER_OF_ROUTES,
                },
            ];

            const regionalStatsQb = createQueryBuilderMock([
                {
                    user_id: 'u-global-1',
                    verified_visits_count: '14',
                    published_routes_count: '4',
                },
            ]);
            const regionalLeaderboardQb = createQueryBuilderMock([
                {
                    user_id: 'u-reg-1',
                    username: 'berlin_kasifi',
                    display_name: 'Selin Kaya',
                    avatar_url: 'https://cdn.example/u2.png',
                    avatar_urls: ['https://cdn.example/u2.png'],
                    global_rank: GlobalRank.PATHFINDER,
                    global_points: 4800,
                    verified_visits_count: '9',
                    published_routes_count: '2',
                    regional_points: '1250',
                },
            ]);
            const regionalScoreCreateQbMock = jest
                .fn()
                .mockReturnValueOnce(regionalStatsQb)
                .mockReturnValueOnce(regionalLeaderboardQb);

            const monthlyStopQb = createQueryBuilderMock([
                {
                    user_id: 'u-mon-1',
                    username: 'aylik_gezgin',
                    display_name: null,
                    avatar_url: null,
                    avatar_urls: [],
                    global_rank: GlobalRank.EXPLORER,
                    global_points: 950,
                    verified_visits_count: '3',
                    published_routes_count: '1',
                    regional_points: '220',
                },
            ]);

            const service = new GamificationService(
                { find: jest.fn().mockResolvedValue(topUsers) } as never,
                {} as never,
                {} as never,
                {
                    createQueryBuilder: jest
                        .fn()
                        .mockReturnValue(monthlyStopQb),
                } as never,
                {
                    createQueryBuilder: regionalScoreCreateQbMock,
                } as never,
            );

            const globalRes = await service.getLeaderboard({
                period: 'ALL_TIME',
                continent: 'GLOBAL',
            });
            expect(globalRes.ranking_mode).toBe('GLOBAL_POINTS');
            expect(globalRes.items).toHaveLength(1);
            expect(Object.keys(globalRes.items[0]).sort()).toEqual(
                expectedKeys,
            );
            expect(globalRes.items[0]).toEqual({
                rank_position: 1,
                user_id: 'u-global-1',
                username: 'furkan_yolda',
                display_name: 'Furkan Güner',
                avatar_url: 'https://cdn.example/u1.png',
                avatar_urls: [
                    'https://cdn.example/u1.png',
                    'https://cdn.example/u1-alt.png',
                ],
                global_rank: GlobalRank.MASTER_OF_ROUTES,
                rank_label: GLOBAL_RANK_LABELS[GlobalRank.MASTER_OF_ROUTES],
                global_points: 52400,
                points: 52400,
                regional_points: 52400,
                verified_visits_count: 14,
                published_routes_count: 4,
            });

            const regionalTableRes = await service.getLeaderboard({
                period: 'ALL_TIME',
                continent: 'EUROPE',
                country: 'DE',
            });
            expect(regionalTableRes.ranking_mode).toBe(
                'USER_REGIONAL_SCORES_TABLE',
            );
            expect(regionalTableRes.items).toHaveLength(1);
            expect(Object.keys(regionalTableRes.items[0]).sort()).toEqual(
                expectedKeys,
            );
            expect(regionalTableRes.items[0]).toEqual({
                rank_position: 1,
                user_id: 'u-reg-1',
                username: 'berlin_kasifi',
                display_name: 'Selin Kaya',
                avatar_url: 'https://cdn.example/u2.png',
                avatar_urls: ['https://cdn.example/u2.png'],
                global_rank: GlobalRank.PATHFINDER,
                rank_label: GLOBAL_RANK_LABELS[GlobalRank.PATHFINDER],
                global_points: 4800,
                points: 1250,
                regional_points: 1250,
                verified_visits_count: 9,
                published_routes_count: 2,
            });

            const monthlyRes = await service.getLeaderboard({
                period: 'MONTHLY',
                continent: 'EUROPE',
            });
            expect(monthlyStopQb.leftJoin).toHaveBeenCalledWith(
                RouteStats,
                'rs_stats',
                'rs_stats.route_id = r.id',
            );
            expect(monthlyRes.ranking_mode).toBe('REGIONAL_POINTS');
            expect(monthlyRes.items).toHaveLength(1);
            expect(Object.keys(monthlyRes.items[0]).sort()).toEqual(
                expectedKeys,
            );
            expect(monthlyRes.items[0]).toEqual({
                rank_position: 1,
                user_id: 'u-mon-1',
                username: 'aylik_gezgin',
                display_name: null,
                avatar_url: null,
                avatar_urls: [],
                global_rank: GlobalRank.EXPLORER,
                rank_label: GLOBAL_RANK_LABELS[GlobalRank.EXPLORER],
                global_points: 950,
                points: 220,
                regional_points: 220,
                verified_visits_count: 3,
                published_routes_count: 1,
            });
        });

        it('gracefully handles GLOBAL_POINTS when optional regionalScoreRepo is omitted', async () => {
            const serviceWithoutRegionalRepo = new GamificationService(
                {
                    find: jest.fn().mockResolvedValue([
                        {
                            id: 'u1',
                            username: 'minimal_user',
                            display_name: 'Minimal',
                            avatar_url: null,
                            avatar_urls: [],
                            global_points: 600,
                            global_rank: GlobalRank.EXPLORER,
                        },
                    ]),
                } as never,
                {} as never,
                {} as never,
                {} as never,
            );

            const res = await serviceWithoutRegionalRepo.getLeaderboard({});
            expect(res.ranking_mode).toBe('GLOBAL_POINTS');
            expect(res.items[0]).toEqual({
                rank_position: 1,
                user_id: 'u1',
                username: 'minimal_user',
                display_name: 'Minimal',
                avatar_url: null,
                avatar_urls: [],
                global_rank: GlobalRank.EXPLORER,
                rank_label: 'Explorer',
                global_points: 600,
                points: 600,
                regional_points: 600,
                verified_visits_count: 0,
                published_routes_count: 0,
            });
        });
    });

    describe('recalculateUserTrustScore', () => {
        it('reads swipe and fork counts from RouteStats via leftJoin', async () => {
            const qb = {
                leftJoin: jest.fn().mockReturnThis(),
                select: jest.fn().mockReturnThis(),
                addSelect: jest.fn().mockReturnThis(),
                where: jest.fn().mockReturnThis(),
                getRawOne: jest.fn().mockResolvedValue({
                    rightCount: '8',
                    leftCount: '2',
                    forkCount: '3',
                }),
            };
            const userUpdateMock = jest.fn().mockResolvedValue({ affected: 1 });

            const service = new GamificationService(
                { update: userUpdateMock } as never,
                {} as never,
                { createQueryBuilder: jest.fn().mockReturnValue(qb) } as never,
                {} as never,
            );

            const score = await service.recalculateUserTrustScore('u-trust-1');

            expect(qb.leftJoin).toHaveBeenCalledWith(
                RouteStats,
                'stats',
                'stats.route_id = route.id',
            );
            expect(qb.select).toHaveBeenCalledWith(
                'COALESCE(SUM(stats.swipe_right_count), 0)',
                'rightCount',
            );
            expect(qb.addSelect).toHaveBeenCalledWith(
                'COALESCE(SUM(stats.swipe_left_count), 0)',
                'leftCount',
            );
            expect(qb.addSelect).toHaveBeenCalledWith(
                'COALESCE(SUM(stats.fork_count), 0)',
                'forkCount',
            );
            expect(score).toBe(94);
            expect(userUpdateMock).toHaveBeenCalledWith(
                { id: 'u-trust-1' },
                { trust_score: 94 },
            );
        });
    });
});

describe('calculateForkRewardPoints', () => {
    it('returns 0 for 0 or negative stop counts', () => {
        expect(calculateForkRewardPoints(0)).toBe(0);
        expect(calculateForkRewardPoints(-1)).toBe(0);
        expect(calculateForkRewardPoints(-10)).toBe(0);
    });

    it('returns tier1 default (5) for 1..3 forked stops', () => {
        expect(calculateForkRewardPoints(1)).toBe(5);
        expect(calculateForkRewardPoints(2)).toBe(5);
        expect(calculateForkRewardPoints(3)).toBe(5);
    });

    it('returns tier2 default (15) for 4..6 forked stops', () => {
        expect(calculateForkRewardPoints(4)).toBe(15);
        expect(calculateForkRewardPoints(5)).toBe(15);
        expect(calculateForkRewardPoints(6)).toBe(15);
    });

    it('returns tier3 default (25) for 7..9 forked stops', () => {
        expect(calculateForkRewardPoints(7)).toBe(25);
        expect(calculateForkRewardPoints(8)).toBe(25);
        expect(calculateForkRewardPoints(9)).toBe(25);
    });

    it('adds +2 per extra stop beyond 9 for 10 and 11 forked stops', () => {
        expect(calculateForkRewardPoints(10)).toBe(27);
        expect(calculateForkRewardPoints(11)).toBe(29);
    });

    it('supports custom tier overrides', () => {
        const customTiers = {
            tier1Points: 10,
            tier2Points: 20,
            tier3Points: 35,
            bonusPerExtraStop: 5,
        };
        expect(calculateForkRewardPoints(0, customTiers)).toBe(0);
        expect(calculateForkRewardPoints(2, customTiers)).toBe(10);
        expect(calculateForkRewardPoints(5, customTiers)).toBe(20);
        expect(calculateForkRewardPoints(8, customTiers)).toBe(35);
        expect(calculateForkRewardPoints(11, customTiers)).toBe(45);

        expect(calculateForkRewardPoints(10, { tier3Points: 30 })).toBe(32);
    });
});
