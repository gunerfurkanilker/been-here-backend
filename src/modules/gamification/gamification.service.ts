import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { Place } from '../places/entities/place.entity';
import { Route } from '../routes/entities/route.entity';
import { RouteStats } from '../routes/entities/route-stats.entity';
import { RouteStop } from '../routes/entities/route-stop.entity';
import {
    GeographyContinentDto,
    GeographyCountryDto,
    GeographyRegionDto,
    GeographyService,
} from '../geography/geography.service';
import { UserRegionalScore } from './entities/user-regional-score.entity';
import {
    GLOBAL_RANK_LABELS,
    GlobalRank,
    RouteStatus,
    VerificationType,
} from '../../common/enums';
import {
    CONTINENT_LABELS,
    COUNTRIES_CATALOG,
    ContinentCode,
    CountryMetadata,
    SUB_REGIONS_CATALOG,
    SubRegionMetadata,
    getContinentCountryMatchers,
    resolveCountryMetadata,
} from '../../common/constants/geography.constants';

export interface GamificationGeographyCityItem {
    id?: string;
    slug?: string;
    name: string;
    default_name?: string;
    name_translations?: Record<string, string>;
    image_url: string | null;
    is_popular?: boolean;
    places_count?: number;
    routes_count?: number;
}

export interface GamificationGeographyCountryItem {
    code: string;
    name: string;
    name_tr: string;
    name_en: string;
    name_translations: Record<string, string>;
    flag_emoji: string;
    image_url: string | null;
    cities: GamificationGeographyCityItem[];
    route_count: number;
    routes_count?: number;
    places_count?: number;
}

export interface GamificationGeographyRegionItem {
    id: string;
    code?: string;
    name: string;
    name_tr: string;
    name_en: string;
    name_translations: Record<string, string>;
    image_url: string | null;
    country_codes: string[];
    country_names?: string[];
    route_count: number;
    routes_count?: number;
    places_count?: number;
}

export interface GamificationGeographyContinentItem {
    continent: string;
    code?: string;
    name: string;
    name_tr: string;
    name_en: string;
    name_translations: Record<string, string>;
    image_url: string | null;
    total_routes_count: number;
    routes_count?: number;
    places_count?: number;
    all_option: {
        code: string;
        name: string;
        name_tr: string;
        name_en: string;
        name_translations: Record<string, string>;
    };
    regions: GamificationGeographyRegionItem[];
    countries: GamificationGeographyCountryItem[];
}

export interface GamificationGeographyGlobalOption {
    continent: string;
    name?: string;
    name_tr: string;
    name_en: string;
    name_translations?: Record<string, string>;
    image_url: string;
    total_routes_count: number;
    places_count?: number;
    routes_count?: number;
}

export interface GamificationGeographyTreeResponse {
    lang?: string;
    global_option: GamificationGeographyGlobalOption;
    continents: GamificationGeographyContinentItem[];
    popular_suggestions?: unknown;
}

@Injectable()
export class GamificationService {
    private readonly logger = new Logger(GamificationService.name);

    constructor(
        @InjectRepository(User)
        private readonly userRepo: Repository<User>,
        @InjectRepository(Place)
        private readonly placeRepo: Repository<Place>,
        @InjectRepository(Route)
        private readonly routeRepo: Repository<Route>,
        @InjectRepository(RouteStop)
        private readonly stopRepo: Repository<RouteStop>,
        @Optional()
        @InjectRepository(UserRegionalScore)
        private readonly regionalScoreRepo?: Repository<UserRegionalScore>,
        @Optional()
        private readonly geographyService?: GeographyService,
    ) {}

    calculateGlobalRank(points: number): GlobalRank {
        if (points >= 50000) return GlobalRank.MASTER_OF_ROUTES;
        if (points >= 10000) return GlobalRank.ELITE_TRAVELER;
        if (points >= 2500) return GlobalRank.PATHFINDER;
        if (points >= 500) return GlobalRank.EXPLORER;
        return GlobalRank.WANDERER;
    }

    getPointsForVerification(type: VerificationType): number {
        switch (type) {
            case VerificationType.GEO_VERIFIED:
                return 50;
            case VerificationType.PHOTO_VERIFIED:
                return 20;
            case VerificationType.MANUAL:
            default:
                return 5;
        }
    }

    /**
     * `user_regional_scores` tablosuna kıta, ülke ve şehir bazlı puan yazar / günceller.
     * Böylece liderlik tablosu ve bölgesel uzmanlık sorguları doğrudan bu tablo üzerinden
     * yüksek performansla çalışır ve Publish/Fork bonus puanları da ilgili bölgeye kaydedilir.
     */
    async upsertRegionalScore(params: {
        userId: string;
        countryInput?: string | null;
        cityInput?: string | null;
        pointsToAdd: number;
        verifiedVisitsIncrement?: number;
        publishedRoutesIncrement?: number;
    }): Promise<UserRegionalScore | null> {
        if (!this.regionalScoreRepo) {
            return null;
        }

        const countryMeta = resolveCountryMetadata(params.countryInput ?? 'TR');
        const countryCode =
            countryMeta?.code ??
            (params.countryInput?.trim().toUpperCase().slice(0, 10) || 'TR');
        const continent = countryMeta?.continent ?? 'EUROPE';
        const city = params.cityInput?.trim() || 'GENERAL';

        let record = await this.regionalScoreRepo.findOne({
            where: {
                user_id: params.userId,
                country_code: countryCode,
                city,
            },
        });

        if (!record) {
            record = this.regionalScoreRepo.create({
                user_id: params.userId,
                continent,
                country_code: countryCode,
                city,
                points: Math.max(0, params.pointsToAdd),
                verified_visits_count: Math.max(
                    0,
                    params.verifiedVisitsIncrement ?? 0,
                ),
                published_routes_count: Math.max(
                    0,
                    params.publishedRoutesIncrement ?? 0,
                ),
            });
        } else {
            record.continent = continent;
            record.points = Math.max(
                0,
                (record.points || 0) + params.pointsToAdd,
            );
            record.verified_visits_count = Math.max(
                0,
                (record.verified_visits_count || 0) +
                    (params.verifiedVisitsIncrement ?? 0),
            );
            record.published_routes_count = Math.max(
                0,
                (record.published_routes_count || 0) +
                    (params.publishedRoutesIncrement ?? 0),
            );
        }

        return this.regionalScoreRepo.save(record);
    }

    /**
     * Rota yayınlandığında (+30 / +50p) veya rotadan mekan forklandığında (+5 / +15 / +25p)
     * kazanılan puanı hem kullanıcının global puanına hem de rotanın ait olduğu ülke/şehir/kıta
     * (`user_regional_scores`) kaydına işler.
     */
    async addRegionalPointsForRoute(
        userId: string,
        routeId: string,
        pointsToAdd: number,
        isPublishEvent = false,
    ): Promise<void> {
        await this.addPointsToUser(userId, pointsToAdd);

        if (!this.regionalScoreRepo) {
            return;
        }

        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            return;
        }

        let targetCountry = route.countries?.[0] ?? null;
        let targetCity = route.cities?.[0] ?? null;

        if (!targetCountry || !targetCity) {
            const firstStop = await this.stopRepo.findOne({
                where: { route_id: route.id },
                order: { order_index: 'ASC' },
            });
            if (firstStop) {
                const place = await this.placeRepo.findOne({
                    where: { id: firstStop.place_id },
                });
                if (place) {
                    targetCountry = targetCountry ?? place.country_code;
                    targetCity = targetCity ?? place.city;
                }
            }
        }

        await this.upsertRegionalScore({
            userId,
            countryInput: targetCountry,
            cityInput: targetCity,
            pointsToAdd,
            publishedRoutesIncrement: isPublishEvent ? 1 : 0,
        });
    }

    /**
     * Ziyaret/Anı veya Durak doğrulamasına göre kullanıcı puanını, bölgesel skor tablosunu (`user_regional_scores`),
     * rütbesini, mekanın Verified-Hype puanını ve doğrulanmış ziyaret sayacını günceller.
     */
    async recordPlaceVisitReward(
        userId: string,
        placeId: string,
        verificationType: VerificationType,
    ): Promise<void> {
        const points = this.getPointsForVerification(verificationType);
        await this.addPointsToUser(userId, points);

        const isVerifiedVisit =
            verificationType === VerificationType.GEO_VERIFIED ||
            verificationType === VerificationType.PHOTO_VERIFIED;

        // Sadece GEO_VERIFIED ve PHOTO_VERIFIED ziyaretler mekanın verified_hype_score ve verified_visit_count değerlerini artırır
        if (isVerifiedVisit) {
            const hypeIncrement =
                verificationType === VerificationType.GEO_VERIFIED ? 3 : 1;
            await this.placeRepo.increment(
                { id: placeId },
                'verified_hype_score',
                hypeIncrement,
            );
            await this.placeRepo.increment(
                { id: placeId },
                'verified_visit_count',
                1,
            );
        }

        // Mekanın bulunduğu kıta, ülke ve şehir için `user_regional_scores` tablosunu güncelle
        if (this.regionalScoreRepo) {
            const place = await this.placeRepo.findOne({
                where: { id: placeId },
            });
            await this.upsertRegionalScore({
                userId,
                countryInput: place?.country_code ?? 'TR',
                cityInput: place?.city ?? 'GENERAL',
                pointsToAdd: points,
                verifiedVisitsIncrement: isVerifiedVisit ? 1 : 0,
            });
        }
    }

    async addPointsToUser(
        userId: string,
        pointsToAdd: number,
    ): Promise<User | null> {
        const user = await this.userRepo.findOne({ where: { id: userId } });
        if (!user) {
            return null;
        }

        user.global_points = Math.max(
            0,
            (user.global_points || 0) + pointsToAdd,
        );
        user.global_rank = this.calculateGlobalRank(user.global_points);
        return this.userRepo.save(user);
    }

    /**
     * Keşif Destesi'nde sağa/sola kaydırma oranlarına göre kullanıcının görünmez Trust Score'unu günceller.
     */
    async recalculateUserTrustScore(userId: string): Promise<number> {
        const stats = await this.routeRepo
            .createQueryBuilder('route')
            .leftJoin(RouteStats, 'stats', 'stats.route_id = route.id')
            .select('COALESCE(SUM(stats.swipe_right_count), 0)', 'rightCount')
            .addSelect('COALESCE(SUM(stats.swipe_left_count), 0)', 'leftCount')
            .addSelect('COALESCE(SUM(stats.fork_count), 0)', 'forkCount')
            .where('route.user_id = :userId', { userId })
            .getRawOne<{
                rightCount: string;
                leftCount: string;
                forkCount: string;
            }>();

        const rightCount = parseInt(stats?.rightCount ?? '0', 10);
        const leftCount = parseInt(stats?.leftCount ?? '0', 10);
        const forkCount = parseInt(stats?.forkCount ?? '0', 10);
        const totalSwipes = rightCount + leftCount;

        if (totalSwipes < 5) {
            return 100;
        }

        const leftRatio = leftCount / totalSwipes;
        const forkBonus = Math.min(15, forkCount * 3);
        const computedScore = Math.max(
            10,
            Math.min(100, Math.round(100 - leftRatio * 75 + forkBonus)),
        );

        await this.userRepo.update(
            { id: userId },
            { trust_score: computedScore },
        );
        return computedScore;
    }

    private toNonNegativeInt(value?: number | string | null): number {
        if (typeof value === 'number') {
            return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
        }
        if (typeof value === 'string') {
            const parsed = parseInt(value, 10);
            return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
        }
        return 0;
    }

    private formatLeaderboardItem(input: {
        rankPosition: number;
        userId: string;
        username: string;
        displayName?: string | null;
        avatarUrl?: string | null;
        avatarUrls?: unknown;
        globalRank?: GlobalRank | null;
        globalPoints?: number | string | null;
        points: number | string;
        regionalPoints: number | string;
        verifiedVisitsCount?: number | string | null;
        publishedRoutesCount?: number | string | null;
    }) {
        const globalRank = input.globalRank ?? GlobalRank.WANDERER;
        const points = this.toNonNegativeInt(input.points);
        const regionalPoints = this.toNonNegativeInt(input.regionalPoints);
        const globalPoints =
            input.globalPoints !== undefined && input.globalPoints !== null
                ? this.toNonNegativeInt(input.globalPoints)
                : points;
        const avatarUrl = input.avatarUrl ?? null;
        const avatarUrls = Array.isArray(input.avatarUrls)
            ? input.avatarUrls.filter(
                  (url): url is string => typeof url === 'string',
              )
            : avatarUrl
              ? [avatarUrl]
              : [];

        return {
            rank_position: input.rankPosition,
            user_id: input.userId,
            username: input.username,
            display_name: input.displayName ?? null,
            avatar_url: avatarUrl,
            avatar_urls: avatarUrls,
            global_rank: globalRank,
            rank_label:
                GLOBAL_RANK_LABELS[globalRank] ??
                GLOBAL_RANK_LABELS[GlobalRank.WANDERER],
            global_points: globalPoints,
            points,
            regional_points: regionalPoints,
            verified_visits_count: this.toNonNegativeInt(
                input.verifiedVisitsCount,
            ),
            published_routes_count: this.toNonNegativeInt(
                input.publishedRoutesCount,
            ),
        };
    }

    private async getUserLeaderboardStats(
        userIds: string[],
    ): Promise<
        Map<
            string,
            { verified_visits_count: number; published_routes_count: number }
        >
    > {
        const stats = new Map<
            string,
            { verified_visits_count: number; published_routes_count: number }
        >();
        if (userIds.length === 0) {
            return stats;
        }

        if (typeof this.regionalScoreRepo?.createQueryBuilder === 'function') {
            const regionalRows = await this.regionalScoreRepo
                .createQueryBuilder('urs')
                .select('urs.user_id', 'user_id')
                .addSelect(
                    'SUM(urs.verified_visits_count)',
                    'verified_visits_count',
                )
                .addSelect(
                    'SUM(urs.published_routes_count)',
                    'published_routes_count',
                )
                .where('urs.user_id IN (:...userIds)', { userIds })
                .groupBy('urs.user_id')
                .getRawMany<{
                    user_id: string;
                    verified_visits_count: string;
                    published_routes_count: string;
                }>();

            for (const row of regionalRows) {
                stats.set(row.user_id, {
                    verified_visits_count: this.toNonNegativeInt(
                        row.verified_visits_count,
                    ),
                    published_routes_count: this.toNonNegativeInt(
                        row.published_routes_count,
                    ),
                });
            }
        }

        const missingUserIds = userIds.filter((id) => !stats.has(id));
        if (missingUserIds.length === 0) {
            return stats;
        }

        if (typeof this.stopRepo?.createQueryBuilder === 'function') {
            const visitRows = await this.stopRepo
                .createQueryBuilder('stop')
                .innerJoin(Route, 'r', 'r.id = stop.route_id')
                .select('r.user_id', 'user_id')
                .addSelect('COUNT(stop.id)', 'verified_visits_count')
                .where('r.user_id IN (:...missingUserIds)', { missingUserIds })
                .andWhere('stop.verification_type IN (:...verifiedTypes)', {
                    verifiedTypes: [
                        VerificationType.GEO_VERIFIED,
                        VerificationType.PHOTO_VERIFIED,
                    ],
                })
                .groupBy('r.user_id')
                .getRawMany<{
                    user_id: string;
                    verified_visits_count: string;
                }>();

            for (const row of visitRows) {
                const existing = stats.get(row.user_id) ?? {
                    verified_visits_count: 0,
                    published_routes_count: 0,
                };
                existing.verified_visits_count = this.toNonNegativeInt(
                    row.verified_visits_count,
                );
                stats.set(row.user_id, existing);
            }
        }

        if (typeof this.routeRepo?.createQueryBuilder === 'function') {
            const routeRows = await this.routeRepo
                .createQueryBuilder('r')
                .select('r.user_id', 'user_id')
                .addSelect('COUNT(r.id)', 'published_routes_count')
                .where('r.user_id IN (:...missingUserIds)', { missingUserIds })
                .andWhere('r.status = :status', {
                    status: RouteStatus.PUBLISHED,
                })
                .groupBy('r.user_id')
                .getRawMany<{
                    user_id: string;
                    published_routes_count: string;
                }>();

            for (const row of routeRows) {
                const existing = stats.get(row.user_id) ?? {
                    verified_visits_count: 0,
                    published_routes_count: 0,
                };
                existing.published_routes_count = this.toNonNegativeInt(
                    row.published_routes_count,
                );
                stats.set(row.user_id, existing);
            }
        }

        return stats;
    }

    /**
     * Sezonluk / Aylık / Tüm Zamanlar ve Kıta > Ülke Hiyerarşik Liderlik Tablosu
     * - GLOBAL seçildiğinde: Gezginlerin global puanı (`global_points`) sıralanır.
     * - Kıta (Avrupa > Tümü, Asya > Tümü...) veya Tekil Ülke (Avrupa > Almanya...) seçildiğinde:
     *   Başka bir kıta/ülkede 50.000 puan kasmış birinin o ülkede 5.000 puan kasmış yerel gezginin önüne
     *   geçmemesi için YALNIZCA ilgili kıta/ülke sınırlarındaki durak ve rota etkileşimlerinden kazanılan
     *   adil bölgesel puan (`regional_points`) hesaplanarak sıralanır.
     * - Not: Ligler ekranında ülke seçimi tekildir (çoktan seçmeli değildir).
     */
    async getLeaderboard(options: {
        period?: 'ALL_TIME' | 'MONTHLY' | 'SEASONAL';
        continent?: ContinentCode;
        country?: string;
        city?: string;
        limit?: number;
    }) {
        const rawLimit = options.limit;
        const limit =
            typeof rawLimit === 'number' &&
            Number.isFinite(rawLimit) &&
            rawLimit > 0
                ? Math.min(rawLimit, 100)
                : 20;
        const period = options.period ?? 'ALL_TIME';
        const continent: ContinentCode = options.continent ?? 'GLOBAL';
        const rawCountry = options.country?.trim();
        const isAllCountriesInContinent =
            !rawCountry ||
            rawCountry.toLowerCase() === 'all' ||
            rawCountry.toLowerCase() === 'tümü';

        if (
            period === 'ALL_TIME' &&
            continent === 'GLOBAL' &&
            isAllCountriesInContinent &&
            !options.city
        ) {
            const topUsers = await this.userRepo.find({
                order: { global_points: 'DESC' },
                take: limit,
                select: {
                    id: true,
                    username: true,
                    display_name: true,
                    avatar_url: true,
                    avatar_urls: true,
                    global_points: true,
                    global_rank: true,
                },
            });
            const statsByUser = await this.getUserLeaderboardStats(
                topUsers.map((u) => u.id),
            );
            return {
                period,
                continent: 'GLOBAL',
                country: null,
                city: null,
                ranking_mode: 'GLOBAL_POINTS',
                items: topUsers.map((u, idx) => {
                    const stats = statsByUser.get(u.id);
                    const globalPoints = u.global_points ?? 0;
                    return this.formatLeaderboardItem({
                        rankPosition: idx + 1,
                        userId: u.id,
                        username: u.username,
                        displayName: u.display_name,
                        avatarUrl: u.avatar_url,
                        avatarUrls: u.avatar_urls,
                        globalRank: u.global_rank,
                        globalPoints,
                        points: globalPoints,
                        regionalPoints: globalPoints,
                        verifiedVisitsCount: stats?.verified_visits_count ?? 0,
                        publishedRoutesCount:
                            stats?.published_routes_count ?? 0,
                    });
                }),
            };
        }

        // Tekil ülke filtresi (Örn: Almanya / DE) veya Kıta > Tümü filtresi
        let resolvedCountryCode: string | null = null;
        if (!isAllCountriesInContinent && rawCountry) {
            const countryMeta = resolveCountryMetadata(rawCountry);
            resolvedCountryCode = countryMeta?.code ?? rawCountry.toUpperCase();
        }

        // ALL_TIME bölgesel lig sorgularında doğrudan indexli `user_regional_scores` tablosunu kullan
        if (
            period === 'ALL_TIME' &&
            typeof this.regionalScoreRepo?.createQueryBuilder === 'function'
        ) {
            const rqb = this.regionalScoreRepo
                .createQueryBuilder('urs')
                .innerJoin(User, 'u', 'u.id = urs.user_id')
                .select('u.id', 'user_id')
                .addSelect('u.username', 'username')
                .addSelect('u.display_name', 'display_name')
                .addSelect('u.avatar_url', 'avatar_url')
                .addSelect('u.avatar_urls', 'avatar_urls')
                .addSelect('u.global_rank', 'global_rank')
                .addSelect('u.global_points', 'global_points')
                .addSelect(
                    'SUM(urs.verified_visits_count)',
                    'verified_visits_count',
                )
                .addSelect(
                    'SUM(urs.published_routes_count)',
                    'published_routes_count',
                )
                .addSelect('SUM(urs.points)', 'regional_points');

            if (resolvedCountryCode) {
                rqb.andWhere('UPPER(urs.country_code) = :countryCode', {
                    countryCode: resolvedCountryCode,
                });
            } else if (continent !== 'GLOBAL') {
                rqb.andWhere('urs.continent = :continent', { continent });
            }

            if (options.city) {
                rqb.andWhere('urs.city ILIKE :city', { city: options.city });
            }

            const regionalRows = await rqb
                .groupBy('u.id')
                .addGroupBy('u.username')
                .addGroupBy('u.display_name')
                .addGroupBy('u.avatar_url')
                .addGroupBy('u.avatar_urls')
                .addGroupBy('u.global_rank')
                .addGroupBy('u.global_points')
                .orderBy('SUM(urs.points)', 'DESC')
                .addOrderBy('SUM(urs.verified_visits_count)', 'DESC')
                .limit(limit)
                .getRawMany<{
                    user_id: string;
                    username: string;
                    display_name: string | null;
                    avatar_url: string | null;
                    avatar_urls?: string[] | null;
                    global_rank: GlobalRank;
                    global_points?: number | string | null;
                    verified_visits_count: string;
                    published_routes_count: string;
                    regional_points: string;
                }>();

            if (regionalRows.length > 0) {
                return {
                    period,
                    continent,
                    country:
                        resolvedCountryCode ??
                        (continent !== 'GLOBAL' ? 'ALL' : null),
                    city: options.city ?? null,
                    ranking_mode: 'USER_REGIONAL_SCORES_TABLE',
                    items: regionalRows.map((row, idx) => {
                        const regionalPoints = this.toNonNegativeInt(
                            row.regional_points,
                        );
                        return this.formatLeaderboardItem({
                            rankPosition: idx + 1,
                            userId: row.user_id,
                            username: row.username,
                            displayName: row.display_name,
                            avatarUrl: row.avatar_url,
                            avatarUrls: row.avatar_urls,
                            globalRank: row.global_rank,
                            globalPoints: row.global_points ?? regionalPoints,
                            points: regionalPoints,
                            regionalPoints,
                            verifiedVisitsCount: row.verified_visits_count,
                            publishedRoutesCount: row.published_routes_count,
                        });
                    }),
                };
            }
        }

        const qb = this.stopRepo
            .createQueryBuilder('stop')
            .innerJoin(Route, 'r', 'r.id = stop.route_id')
            .leftJoin(RouteStats, 'rs_stats', 'rs_stats.route_id = r.id')
            .innerJoin(User, 'u', 'u.id = r.user_id')
            .innerJoin(Place, 'p', 'p.id = stop.place_id')
            .select('u.id', 'user_id')
            .addSelect('u.username', 'username')
            .addSelect('u.display_name', 'display_name')
            .addSelect('u.avatar_url', 'avatar_url')
            .addSelect('u.avatar_urls', 'avatar_urls')
            .addSelect('u.global_rank', 'global_rank')
            .addSelect('u.global_points', 'global_points')
            .addSelect('COUNT(stop.id)', 'verified_visits_count')
            .addSelect(
                `COUNT(DISTINCT CASE WHEN r.status = '${RouteStatus.PUBLISHED}' THEN r.id END)`,
                'published_routes_count',
            )
            .addSelect(
                `SUM(
                    CASE
                        WHEN stop.verification_type = 'GEO_VERIFIED' THEN 50
                        WHEN stop.verification_type = 'PHOTO_VERIFIED' THEN 20
                        ELSE 5
                    END
                ) + COALESCE(MAX(rs_stats.fork_count), 0) * 10 + COALESCE(MAX(rs_stats.swipe_right_count), 0) * 2`,
                'regional_points',
            )
            .where('stop.verification_type IN (:...verifiedTypes)', {
                verifiedTypes: [
                    VerificationType.GEO_VERIFIED,
                    VerificationType.PHOTO_VERIFIED,
                    VerificationType.MANUAL,
                ],
            });

        if (period === 'MONTHLY') {
            const startOfMonth = new Date();
            startOfMonth.setDate(1);
            startOfMonth.setHours(0, 0, 0, 0);
            qb.andWhere('r.created_at >= :startOfMonth', { startOfMonth });
        } else if (period === 'SEASONAL') {
            const ninetyDaysAgo = new Date(
                Date.now() - 90 * 24 * 60 * 60 * 1000,
            );
            qb.andWhere('r.created_at >= :ninetyDaysAgo', {
                ninetyDaysAgo,
            });
        }

        if (resolvedCountryCode) {
            qb.andWhere('UPPER(p.country_code) = :countryCode', {
                countryCode: resolvedCountryCode,
            });
        } else if (continent !== 'GLOBAL') {
            const { codes } = getContinentCountryMatchers(continent);
            if (codes.length > 0) {
                qb.andWhere('UPPER(p.country_code) IN (:...continentCodes)', {
                    continentCodes: codes,
                });
            }
        }

        if (options.city) {
            qb.andWhere('p.city ILIKE :city', { city: options.city });
        }

        const rows = await qb
            .groupBy('u.id')
            .addGroupBy('u.username')
            .addGroupBy('u.display_name')
            .addGroupBy('u.avatar_url')
            .addGroupBy('u.avatar_urls')
            .addGroupBy('u.global_rank')
            .addGroupBy('u.global_points')
            .orderBy('regional_points', 'DESC')
            .addOrderBy('COUNT(stop.id)', 'DESC')
            .limit(limit)
            .getRawMany<{
                user_id: string;
                username: string;
                display_name: string | null;
                avatar_url: string | null;
                avatar_urls?: string[] | null;
                global_rank: GlobalRank;
                global_points?: number | string | null;
                verified_visits_count: string;
                published_routes_count?: string;
                regional_points: string;
            }>();

        const formattedItems = rows.map((row, idx) => {
            const regionalPoints = this.toNonNegativeInt(row.regional_points);
            return this.formatLeaderboardItem({
                rankPosition: idx + 1,
                userId: row.user_id,
                username: row.username,
                displayName: row.display_name,
                avatarUrl: row.avatar_url,
                avatarUrls: row.avatar_urls,
                globalRank: row.global_rank,
                globalPoints: row.global_points ?? regionalPoints,
                points: regionalPoints,
                regionalPoints,
                verifiedVisitsCount: row.verified_visits_count,
                publishedRoutesCount: row.published_routes_count,
            });
        });

        return {
            period,
            continent,
            country:
                resolvedCountryCode ?? (continent !== 'GLOBAL' ? 'ALL' : null),
            city: options.city ?? null,
            ranking_mode: 'REGIONAL_POINTS',
            items: formattedItems,
        };
    }

    private normalizeLookupText(value: string): string {
        return value
            .trim()
            .toLowerCase()
            .replace(/\u0307/g, '');
    }

    private matchesCountryQuery(
        country: CountryMetadata,
        normalizedQuery: string,
    ): boolean {
        if (!normalizedQuery) return true;
        return (
            this.normalizeLookupText(country.name_tr).includes(
                normalizedQuery,
            ) ||
            this.normalizeLookupText(country.name_en).includes(
                normalizedQuery,
            ) ||
            this.normalizeLookupText(country.code).includes(normalizedQuery) ||
            (country.aliases ?? []).some((alias) =>
                this.normalizeLookupText(alias).includes(normalizedQuery),
            )
        );
    }

    private matchesRegionQuery(
        region: SubRegionMetadata,
        normalizedQuery: string,
        countryByCode: Map<string, CountryMetadata>,
    ): boolean {
        if (!normalizedQuery) return true;
        if (
            this.normalizeLookupText(region.name_tr).includes(
                normalizedQuery,
            ) ||
            this.normalizeLookupText(region.name_en).includes(
                normalizedQuery,
            ) ||
            this.normalizeLookupText(region.id).includes(normalizedQuery)
        ) {
            return true;
        }
        return region.country_codes.some((code) => {
            const country = countryByCode.get(code.toUpperCase());
            if (country) {
                return this.matchesCountryQuery(country, normalizedQuery);
            }
            return this.normalizeLookupText(code).includes(normalizedQuery);
        });
    }

    private normalizeLangCode(lang?: string): string {
        if (!lang) return 'tr';
        const cleaned = lang.trim().toLowerCase().split(/[-_]/)[0];
        return cleaned || 'tr';
    }

    private resolveLocalizedFromTranslations(
        translations: Record<string, string> | undefined,
        fallbackDefault: string,
        lang: string,
    ): string {
        return (
            translations?.[lang] ||
            translations?.['tr'] ||
            translations?.['en'] ||
            fallbackDefault
        );
    }

    private mapDbGeographyRegion(
        region: GeographyRegionDto,
        lang: string,
    ): GamificationGeographyRegionItem {
        const defaultName = region.default_name ?? region.name ?? region.code;
        const translations = region.name_translations ?? {
            tr: defaultName,
            en: defaultName,
        };
        const nameTr = translations.tr ?? defaultName;
        const nameEn = translations.en ?? defaultName;

        return {
            id: region.code || region.id,
            code: region.code || region.id,
            name:
                region.name ??
                this.resolveLocalizedFromTranslations(
                    translations,
                    defaultName,
                    lang,
                ),
            name_tr: nameTr,
            name_en: nameEn,
            name_translations: translations,
            image_url: region.image_url ?? null,
            country_codes: region.country_codes ?? [],
            country_names: region.country_names ?? [],
            route_count: region.routes_count ?? 0,
            routes_count: region.routes_count ?? 0,
            places_count: region.places_count ?? 0,
        };
    }

    private mapDbGeographyCountry(
        country: GeographyCountryDto,
        lang: string,
    ): GamificationGeographyCountryItem {
        const defaultName =
            country.default_name ?? country.name ?? country.code;
        const translations = country.name_translations ?? {
            tr: defaultName,
            en: defaultName,
        };
        const nameTr = translations.tr ?? defaultName;
        const nameEn = translations.en ?? defaultName;

        return {
            code: country.code,
            name:
                country.name ??
                this.resolveLocalizedFromTranslations(
                    translations,
                    defaultName,
                    lang,
                ),
            name_tr: nameTr,
            name_en: nameEn,
            name_translations: translations,
            flag_emoji: country.flag_emoji,
            image_url: country.image_url ?? null,
            cities: (country.cities ?? []).map((city) => ({
                id: city.id,
                slug: city.slug,
                name: city.name,
                default_name: city.default_name,
                name_translations: city.name_translations ?? {},
                image_url: city.image_url ?? null,
                is_popular: city.is_popular,
                places_count: city.places_count ?? 0,
                routes_count: city.routes_count ?? 0,
            })),
            route_count: country.routes_count ?? 0,
            routes_count: country.routes_count ?? 0,
            places_count: country.places_count ?? 0,
        };
    }

    private mapDbGeographyContinent(
        continent: GeographyContinentDto,
        lang: string,
    ): GamificationGeographyContinentItem {
        const fallbackLabel = CONTINENT_LABELS[continent.code as ContinentCode];
        const defaultName =
            continent.default_name ??
            fallbackLabel?.name_tr ??
            continent.name ??
            continent.code;
        const translations = continent.name_translations ?? {
            tr: fallbackLabel?.name_tr ?? defaultName,
            en: fallbackLabel?.name_en ?? defaultName,
        };
        const nameTr = translations.tr ?? fallbackLabel?.name_tr ?? defaultName;
        const nameEn = translations.en ?? fallbackLabel?.name_en ?? defaultName;

        const regions = (continent.regions ?? []).map((region) =>
            this.mapDbGeographyRegion(region, lang),
        );
        const countries = (continent.countries ?? []).map((country) =>
            this.mapDbGeographyCountry(country, lang),
        );
        const totalRoutesCount =
            continent.routes_count ??
            countries.reduce((sum, item) => sum + item.route_count, 0);

        return {
            continent: continent.code,
            code: continent.code,
            name:
                continent.name ??
                this.resolveLocalizedFromTranslations(
                    translations,
                    defaultName,
                    lang,
                ),
            name_tr: nameTr,
            name_en: nameEn,
            name_translations: translations,
            image_url: continent.image_url ?? fallbackLabel?.image_url ?? null,
            total_routes_count: totalRoutesCount,
            routes_count: totalRoutesCount,
            places_count: continent.places_count ?? 0,
            all_option: {
                code: 'ALL',
                name: lang === 'en' ? 'All' : 'Tümü',
                name_tr: 'Tümü',
                name_en: 'All',
                name_translations: { tr: 'Tümü', en: 'All' },
            },
            regions,
            countries,
        };
    }

    /**
     * Anasayfa, Mekan Arama, Rota Oluşturma ve Ligler ekranları için birleştirilmiş
     * Kıta > Alt Bölge > Ülke > Şehir Coğrafya Ağacı.
     * Öncelikle `GeographyService` (PostgreSQL `geo_*` tabloları) üzerinden çoklu dil destekli ve
     * canlı mekan/rota sayımlı ağacı döndürür; `geographyService` yoksa veya DB boşsa sabit kataloga düşer.
     */
    async getGeographyHierarchy(
        searchQuery?: string,
        lang = 'tr',
    ): Promise<GamificationGeographyTreeResponse> {
        const normalizedLang = this.normalizeLangCode(lang);

        if (typeof this.geographyService?.getGeographyTree === 'function') {
            try {
                const dbTree = await this.geographyService.getGeographyTree({
                    lang: normalizedLang,
                    q: searchQuery,
                    scope: 'routes',
                });

                const hasDbData =
                    Boolean(dbTree) &&
                    ((dbTree.continents?.length ?? 0) > 0 ||
                        (dbTree.popular_suggestions?.regions?.length ?? 0) >
                            0 ||
                        (dbTree.popular_suggestions?.cities?.length ?? 0) > 0);

                if (hasDbData) {
                    const continents = (dbTree.continents ?? []).map(
                        (continent) =>
                            this.mapDbGeographyContinent(
                                continent,
                                normalizedLang,
                            ),
                    );
                    const globalFallback = CONTINENT_LABELS.GLOBAL;
                    const globalTranslations = dbTree.global_option
                        ?.name_translations ?? {
                        tr: globalFallback.name_tr,
                        en: globalFallback.name_en,
                    };
                    const globalNameTr =
                        globalTranslations.tr ?? globalFallback.name_tr;
                    const globalNameEn =
                        globalTranslations.en ?? globalFallback.name_en;
                    const totalGlobalRoutes =
                        dbTree.global_option?.routes_count ??
                        continents.reduce(
                            (sum, item) => sum + item.total_routes_count,
                            0,
                        );

                    return {
                        lang: dbTree.lang ?? normalizedLang,
                        global_option: {
                            continent: 'GLOBAL',
                            name:
                                dbTree.global_option?.name ??
                                this.resolveLocalizedFromTranslations(
                                    globalTranslations,
                                    globalNameTr,
                                    normalizedLang,
                                ),
                            name_tr: globalNameTr,
                            name_en: globalNameEn,
                            name_translations: globalTranslations,
                            image_url:
                                dbTree.global_option?.image_url ??
                                globalFallback.image_url,
                            total_routes_count: totalGlobalRoutes,
                            routes_count: totalGlobalRoutes,
                            places_count:
                                dbTree.global_option?.places_count ?? 0,
                        },
                        continents,
                        popular_suggestions: dbTree.popular_suggestions,
                    };
                }
            } catch (error) {
                this.logger.warn(
                    `DB geography tree lookup failed, falling back to static catalog: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
            }
        }

        return this.getStaticGeographyHierarchy(searchQuery, normalizedLang);
    }

    private async getStaticGeographyHierarchy(
        searchQuery?: string,
        lang = 'tr',
    ): Promise<GamificationGeographyTreeResponse> {
        const publishedRoutes = await this.routeRepo.find({
            where: { status: RouteStatus.PUBLISHED },
            select: { id: true, countries: true },
        });

        const countryRouteCounts = new Map<string, number>();
        const routeCountrySets: Array<Set<string>> = [];
        for (const r of publishedRoutes) {
            const matchedCodesForRoute = new Set<string>();
            for (const rawCountry of r.countries ?? []) {
                const meta = resolveCountryMetadata(rawCountry);
                if (meta) {
                    matchedCodesForRoute.add(meta.code);
                }
            }
            routeCountrySets.push(matchedCodesForRoute);
            for (const code of matchedCodesForRoute) {
                countryRouteCounts.set(
                    code,
                    (countryRouteCounts.get(code) ?? 0) + 1,
                );
            }
        }

        const countryByCode = new Map<string, CountryMetadata>();
        for (const country of COUNTRIES_CATALOG) {
            countryByCode.set(country.code.toUpperCase(), country);
        }

        const normalizedQ = this.normalizeLookupText(searchQuery ?? '');
        const continentsOrder: Array<Exclude<ContinentCode, 'GLOBAL'>> = [
            'EUROPE',
            'ASIA',
            'NORTH_AMERICA',
            'SOUTH_AMERICA',
            'AFRICA',
            'OCEANIA',
        ];

        const continents = continentsOrder.map((continentCode) => {
            const countriesInContinent = COUNTRIES_CATALOG.filter(
                (c) => c.continent === continentCode,
            )
                .filter((c) => this.matchesCountryQuery(c, normalizedQ))
                .map((c) => {
                    const translations = { tr: c.name_tr, en: c.name_en };
                    return {
                        code: c.code,
                        name: this.resolveLocalizedFromTranslations(
                            translations,
                            c.name_tr,
                            lang,
                        ),
                        name_tr: c.name_tr,
                        name_en: c.name_en,
                        name_translations: translations,
                        flag_emoji: c.flag_emoji,
                        image_url: c.image_url,
                        cities: (c.cities ?? []).map((city) => {
                            const cityTranslations = city.name_translations ?? {
                                tr: city.name,
                                en: city.name,
                            };
                            return {
                                name: this.resolveLocalizedFromTranslations(
                                    cityTranslations,
                                    city.name,
                                    lang,
                                ),
                                default_name: city.name,
                                name_translations: cityTranslations,
                                image_url: city.image_url,
                                is_popular: Boolean(city.is_popular),
                            };
                        }),
                        route_count: countryRouteCounts.get(c.code) ?? 0,
                    };
                })
                .sort(
                    (a, b) =>
                        b.route_count - a.route_count ||
                        a.name_tr.localeCompare(b.name_tr, 'tr'),
                );

            const regionsInContinent = SUB_REGIONS_CATALOG.filter(
                (region) => region.continent === continentCode,
            )
                .filter((region) =>
                    this.matchesRegionQuery(region, normalizedQ, countryByCode),
                )
                .map((region) => {
                    const regionCodes = new Set(
                        region.country_codes.map((code) => code.toUpperCase()),
                    );
                    let regionRouteCount = 0;
                    for (const routeCodes of routeCountrySets) {
                        for (const code of regionCodes) {
                            if (routeCodes.has(code)) {
                                regionRouteCount++;
                                break;
                            }
                        }
                    }
                    const translations = {
                        tr: region.name_tr,
                        en: region.name_en,
                    };
                    return {
                        id: region.id,
                        code: region.id,
                        name: this.resolveLocalizedFromTranslations(
                            translations,
                            region.name_tr,
                            lang,
                        ),
                        name_tr: region.name_tr,
                        name_en: region.name_en,
                        name_translations: translations,
                        image_url: region.image_url,
                        country_codes: region.country_codes,
                        route_count: regionRouteCount,
                    };
                })
                .sort((a, b) => b.route_count - a.route_count);

            const totalRoutesInContinent = countriesInContinent.reduce(
                (sum, item) => sum + item.route_count,
                0,
            );
            const continentMeta = CONTINENT_LABELS[continentCode];
            const continentTranslations = {
                tr: continentMeta.name_tr,
                en: continentMeta.name_en,
            };

            return {
                continent: continentCode,
                code: continentCode,
                name: this.resolveLocalizedFromTranslations(
                    continentTranslations,
                    continentMeta.name_tr,
                    lang,
                ),
                name_tr: continentMeta.name_tr,
                name_en: continentMeta.name_en,
                name_translations: continentTranslations,
                image_url: continentMeta.image_url,
                total_routes_count: totalRoutesInContinent,
                all_option: {
                    code: 'ALL',
                    name: lang === 'en' ? 'All' : 'Tümü',
                    name_tr: 'Tümü',
                    name_en: 'All',
                    name_translations: { tr: 'Tümü', en: 'All' },
                },
                regions: regionsInContinent,
                countries: countriesInContinent,
            };
        });

        return {
            global_option: {
                continent: 'GLOBAL',
                name_tr: CONTINENT_LABELS.GLOBAL.name_tr,
                name_en: CONTINENT_LABELS.GLOBAL.name_en,
                image_url: CONTINENT_LABELS.GLOBAL.image_url,
                total_routes_count: publishedRoutes.length,
            },
            continents,
        };
    }

    /**
     * Bölgesel Uzmanlık (Regional Mastery) ve Tematik Rozetler (Thematic Expertise)
     */
    async getUserBadgesAndMastery(userId: string) {
        const regionalRows = await this.stopRepo
            .createQueryBuilder('stop')
            .innerJoin(Route, 'r', 'r.id = stop.route_id')
            .innerJoin(Place, 'p', 'p.id = stop.place_id')
            .select('p.city', 'city')
            .addSelect('p.country_code', 'country_code')
            .addSelect('COUNT(stop.id)', 'visit_count')
            .where('r.user_id = :userId', { userId })
            .andWhere('stop.verification_type IN (:...verifiedTypes)', {
                verifiedTypes: [
                    VerificationType.GEO_VERIFIED,
                    VerificationType.PHOTO_VERIFIED,
                ],
            })
            .andWhere('p.city IS NOT NULL')
            .groupBy('p.city')
            .addGroupBy('p.country_code')
            .orderBy('COUNT(stop.id)', 'DESC')
            .getRawMany<{
                city: string;
                country_code: string;
                visit_count: string;
            }>();

        const categoryRows = await this.stopRepo
            .createQueryBuilder('stop')
            .innerJoin(Route, 'r', 'r.id = stop.route_id')
            .innerJoin(Place, 'p', 'p.id = stop.place_id')
            .select('p.ui_category', 'ui_category')
            .addSelect('COUNT(stop.id)', 'visit_count')
            .where('r.user_id = :userId', { userId })
            .groupBy('p.ui_category')
            .getRawMany<{ ui_category: string; visit_count: string }>();

        const regionalMasteries = regionalRows
            .filter((r) => parseInt(r.visit_count, 10) >= 3)
            .map((r) => ({
                badge: `${r.city} Uzmanı`,
                city: r.city,
                country_code: r.country_code,
                verified_visits: parseInt(r.visit_count, 10),
            }));

        const thematicBadges: string[] = [];
        for (const row of categoryRows) {
            const count = parseInt(row.visit_count, 10);
            if (row.ui_category === 'FOOD' && count >= 3) {
                thematicBadges.push('Gurme Gezgin');
            }
            if (row.ui_category === 'DESTINATION' && count >= 3) {
                thematicBadges.push('Tarih ve Doğa Kaşifi');
            }
            if (row.ui_category === 'ACCOMMODATION' && count >= 3) {
                thematicBadges.push('Konaklama Gurusu');
            }
        }

        return {
            user_id: userId,
            regional_masteries: regionalMasteries,
            thematic_badges: thematicBadges,
        };
    }

    /**
     * Kullanıcının `user_regional_scores` tablosundaki Kıta, Ülke ve Şehir bazlı skorlarını getirir.
     */
    async getUserRegionalScores(userId: string) {
        if (!this.regionalScoreRepo) {
            return { user_id: userId, items: [], count: 0 };
        }

        const scores = await this.regionalScoreRepo.find({
            where: { user_id: userId },
            order: { points: 'DESC' },
        });

        return {
            user_id: userId,
            items: scores,
            count: scores.length,
        };
    }
}
