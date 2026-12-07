import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RouteStatus, VerificationType } from '../../../common/enums';
import { resolveAmountToUsd } from '../../../common/utils/currency.util';
import { calculateForkRewardPoints } from '../../gamification/calculators/fork-reward.calculator';
import { GamificationService } from '../../gamification/gamification.service';
import { GeographyService } from '../../geography/geography.service';
import { PlacesService } from '../../places/places.service';
import { User } from '../../users/entities/user.entity';
import { UsersService } from '../../users/users.service';
import { ForkRouteDto, PublishRouteDto } from '../dto/routes.dto';
import { RouteRequirements } from '../entities/route-requirements.entity';
import { RouteStats } from '../entities/route-stats.entity';
import { RouteStay } from '../entities/route-stay.entity';
import { RouteStop } from '../entities/route-stop.entity';
import { Route } from '../entities/route.entity';
import { RoutePlanningMapper } from '../mappers/route-planning.mapper';
import { RouteQuotaPolicy } from '../policies/route-quota.policy';
import { RouteEnrichmentService } from './route-enrichment.service';

@Injectable()
export class RouteLifecycleService {
    constructor(
        @InjectRepository(Route)
        private readonly routeRepo: Repository<Route>,
        @InjectRepository(RouteStop)
        private readonly stopRepo: Repository<RouteStop>,
        @InjectRepository(RouteStay)
        private readonly stayRepo: Repository<RouteStay>,
        private readonly configService: ConfigService,
        private readonly usersService: UsersService,
        private readonly placesService: PlacesService,
        private readonly gamificationService: GamificationService,
        private readonly planningMapper: RoutePlanningMapper,
        private readonly quotaPolicy: RouteQuotaPolicy,
        private readonly enrichmentService: RouteEnrichmentService,
        @Optional()
        @InjectRepository(RouteRequirements)
        private readonly routeRequirementsRepo?: Repository<RouteRequirements>,
        @Optional()
        @InjectRepository(RouteStats)
        private readonly routeStatsRepo?: Repository<RouteStats>,
        @Optional()
        private readonly geographyService?: GeographyService,
    ) {}

    /**
     * Yayınlanmış (PUBLISHED) bir rotayı düzenlemek amacıyla tekrar DRAFT statüsüne çeker.
     * Mevcut 3 taslak hakkını ezmez; "3 + 1" kuralındaki +1 ek düzenleme kontenjanını kullanır.
     */
    async unpublishRouteToDraft(user: User, routeId: string) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (route.user_id !== user.id) {
            throw new ForbiddenException('Bu rotayı düzenleme yetkiniz yok.');
        }

        if (route.status === RouteStatus.DRAFT) {
            return this.enrichmentService.getRouteDetails(route.id, user);
        }

        await this.quotaPolicy.enforceDraftRouteQuota(user, 'UNPUBLISH', route);

        route.status = RouteStatus.DRAFT;
        route.was_published = true;
        await this.routeRepo.save(route);

        return this.enrichmentService.getRouteDetails(route.id, user);
    }

    /**
     * Manifesto 5.2.1 & 5.2.3: Hızlı Yayınlama (Smart Expense Modal & Feedback Şartı)
     */
    async publishRoute(user: User, routeId: string, dto: PublishRouteDto) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (route.user_id !== user.id) {
            throw new ForbiddenException('Bu rotayı yayınlama yetkiniz yok.');
        }

        const stops = await this.stopRepo.find({
            where: { route_id: routeId },
            order: { order_index: 'ASC' },
        });

        if (stops.length === 0) {
            throw new BadRequestException(
                'En az 1 mekan durağı olmayan rotalar yayınlanamaz.',
            );
        }

        // Yayınlama öncesi modalda toplu feedback gönderildiyse durakları güncelle
        if (dto.stop_feedbacks && dto.stop_feedbacks.length > 0) {
            const feedbackMap = new Map(
                dto.stop_feedbacks.map((f) => [f.stop_id, f]),
            );
            for (const stop of stops) {
                const fb = feedbackMap.get(stop.id);
                if (fb) {
                    stop.rating = fb.rating;
                    if (fb.comment !== undefined) stop.comment = fb.comment;
                    if (fb.selected_vibes !== undefined) {
                        stop.selected_vibes = fb.selected_vibes;
                        await this.placesService.addCommunityVibes(
                            stop.place_id,
                            {
                                vibes: fb.selected_vibes,
                            },
                        );
                    }
                    if (fb.selected_warnings !== undefined) {
                        stop.selected_warnings = fb.selected_warnings;
                        await this.placesService.addCommunityWarnings(
                            stop.place_id,
                            {
                                warnings: fb.selected_warnings,
                            },
                        );
                    }
                    await this.stopRepo.save(stop);
                }
            }
        }

        // Feedback Şartı (Manifesto 5.2.1): Duraklarda rating bulunmalı ve bütçe bilgisi girilmiş olmalı
        const unratedStop = stops.find(
            (s) => s.rating === null || s.rating === undefined,
        );
        if (unratedStop) {
            throw new BadRequestException(
                'Rotayı paylaşıma açabilmek için duraklara puan (1-5 yıldız) vermeniz gerekmektedir.',
            );
        }

        if (dto.continent !== undefined) {
            route.continent = this.planningMapper.resolveRouteContinent(
                route.countries,
                dto.continent,
            );
        } else if (!route.continent) {
            route.continent = this.planningMapper.resolveRouteContinent(
                route.countries,
            );
        }
        if (dto.date_mode !== undefined) {
            route.date_mode = dto.date_mode;
            this.planningMapper.validateRouteDateRange(
                route.date_mode,
                route.start_date,
                route.end_date,
            );
        }
        if (dto.planning_mode !== undefined) {
            route.planning_mode = dto.planning_mode;
        }
        if (dto.flexible_period !== undefined) {
            route.flexible_period = dto.flexible_period;
        }
        if (dto.date_range_label !== undefined) {
            route.date_range_label = dto.date_range_label;
        }
        if (dto.duration_days !== undefined) {
            route.duration_days = dto.duration_days;
        } else {
            route.duration_days = this.planningMapper.resolveDurationDays(
                route.start_date,
                route.end_date,
                route.duration_days,
            );
        }

        const existingRequirements = this.routeRequirementsRepo
            ? await this.routeRequirementsRepo.findOne({
                  where: { route_id: route.id },
              })
            : null;

        const reqEntity: RouteRequirements =
            existingRequirements ??
            (this.routeRequirementsRepo
                ? this.routeRequirementsRepo.create({
                      route_id: route.id,
                      departure_country_code: null,
                      departure_city: null,
                      adults_count: 1,
                      children_count: 0,
                      travelers_count: 1,
                      accommodation_types: [],
                      transport_types: [],
                      is_budget_enabled: true,
                      currency: 'TRY',
                      estimated_min_budget: null,
                      estimated_min_budget_usd: null,
                      estimated_total_budget: null,
                      estimated_total_budget_usd: null,
                      budget_breakdown: {},
                  })
                : {
                      route_id: route.id,
                      departure_country_code: null,
                      departure_city: null,
                      adults_count: 1,
                      children_count: 0,
                      travelers_count: 1,
                      accommodation_types: [],
                      transport_types: [],
                      is_budget_enabled: true,
                      currency: 'TRY',
                      estimated_min_budget: null,
                      estimated_min_budget_usd: null,
                      estimated_total_budget: null,
                      estimated_total_budget_usd: null,
                      budget_breakdown: {},
                  });

        if (dto.is_budget_enabled !== undefined) {
            reqEntity.is_budget_enabled = dto.is_budget_enabled;
        }
        if (dto.currency) {
            reqEntity.currency = dto.currency;
        }
        if (dto.estimated_min_budget !== undefined) {
            reqEntity.estimated_min_budget = dto.estimated_min_budget;
        }
        if (dto.travelers_count !== undefined) {
            reqEntity.travelers_count = dto.travelers_count;
        }
        if (dto.estimated_total_budget !== undefined) {
            reqEntity.estimated_total_budget = dto.estimated_total_budget;
        }
        if (dto.budget_breakdown !== undefined) {
            reqEntity.budget_breakdown = dto.budget_breakdown;
            if (
                reqEntity.estimated_total_budget === null &&
                Object.keys(dto.budget_breakdown).length > 0
            ) {
                reqEntity.estimated_total_budget = Object.values(
                    dto.budget_breakdown,
                ).reduce((acc, val) => acc + Number(val || 0), 0);
            }
        }

        if (
            reqEntity.estimated_total_budget === null &&
            Object.keys(reqEntity.budget_breakdown || {}).length === 0
        ) {
            throw new BadRequestException(
                'Rotayı yayınlamak için tahmini toplam bütçe veya kategori bazlı bütçe (Smart Expense) girilmelidir.',
            );
        }

        if (dto.estimated_min_budget_usd !== undefined) {
            reqEntity.estimated_min_budget_usd = dto.estimated_min_budget_usd;
        } else if (
            dto.estimated_min_budget !== undefined ||
            dto.currency !== undefined ||
            reqEntity.estimated_min_budget_usd === null ||
            reqEntity.estimated_min_budget_usd === undefined
        ) {
            reqEntity.estimated_min_budget_usd = await resolveAmountToUsd(
                reqEntity.estimated_min_budget ?? null,
                reqEntity.currency,
                { rateProvider: this.geographyService },
            );
        }

        reqEntity.estimated_total_budget_usd = await resolveAmountToUsd(
            reqEntity.estimated_total_budget,
            reqEntity.currency,
            {
                explicitUsd: dto.estimated_total_budget_usd,
                rateProvider: this.geographyService,
            },
        );

        if (this.routeRequirementsRepo) {
            await this.routeRequirementsRepo.save(reqEntity);
        }

        // Kullanıcı öne çıkarılan 5 görseli seçtiyse kaydet; seçmediyse duraklardaki ilk 5 fotoğrafı otomatik slider görseli yap
        if (dto.featured_media_urls && dto.featured_media_urls.length > 0) {
            route.featured_media_urls = dto.featured_media_urls.slice(0, 5);
        } else if (
            !route.featured_media_urls ||
            route.featured_media_urls.length === 0
        ) {
            const allStopPhotos = stops.flatMap((s) => s.media_urls ?? []);
            route.featured_media_urls = allStopPhotos.slice(0, 5);
        }

        // Yayınlama sırasında konaklama (stays) gönderildiyse kaydet
        if (dto.stays && dto.stays.length > 0) {
            await this.stayRepo.delete({ route_id: route.id });
            for (const st of dto.stays) {
                const stayEntity = this.stayRepo.create({
                    route_id: route.id,
                    stay_type: st.stay_type,
                    place_id: st.place_id ?? null,
                    region_name: st.region_name ?? null,
                    hotel_name: st.hotel_name ?? null,
                    custom_stay_label: st.custom_stay_label ?? null,
                    nights_count: st.nights_count ?? 1,
                });
                await this.stayRepo.save(stayEntity);
            }
        }

        const wasAlreadyPublished =
            route.status === RouteStatus.PUBLISHED || route.was_published;
        route.status = RouteStatus.PUBLISHED;
        route.was_published = true;
        route.is_boosted = this.usersService.isPremiumActive(user);
        const saved = await this.routeRepo.save(route);

        if (this.routeStatsRepo) {
            const existingStats = await this.routeStatsRepo.findOne({
                where: { route_id: saved.id },
            });
            if (!existingStats) {
                await this.routeStatsRepo.save(
                    this.routeStatsRepo.create({
                        route_id: saved.id,
                        fork_count: 0,
                        swipe_right_count: 0,
                        swipe_left_count: 0,
                    }),
                );
            }
        }

        if (!wasAlreadyPublished) {
            // Kalem kalem bütçe (budget_breakdown içinde en az 2 pozitif kalem) girene ekstra +20 detay bonusu (toplam 50p),
            // sadece genel toplam bütçe girene +30 puan verilir.
            const validBreakdownEntries = Object.values(
                reqEntity.budget_breakdown || {},
            ).filter((val) => Number(val) > 0).length;
            const publishRewardPoints = validBreakdownEntries >= 2 ? 50 : 30;

            await this.gamificationService.addRegionalPointsForRoute(
                user.id,
                saved.id,
                publishRewardPoints,
                true,
            );
            for (const stop of stops) {
                await this.gamificationService.recordPlaceVisitReward(
                    user.id,
                    stop.place_id,
                    stop.verification_type,
                );
            }
        }

        return this.enrichmentService.getRouteDetails(saved.id, user);
    }

    /**
     * Rotayı toplulukla paylaşmadan, kişiye özel anı (PRIVATE_MEMORY / Private Repo) olarak saklar.
     * - Free Üye Kotası: Toplamda maksimum 5 adet kişiye özel anılaştırılmış rota (QUOTA_FREE_MAX_PRIVATE_MEMORIES = 5).
     * - Bütçe veya yıldız puanlama (Feedback) zorunluluğu aranmaz.
     */
    async saveRouteAsPrivateMemory(user: User, routeId: string) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (route.user_id !== user.id) {
            throw new ForbiddenException('Bu rotayı düzenleme yetkiniz yok.');
        }

        if (route.status === RouteStatus.PRIVATE_MEMORY) {
            return this.enrichmentService.getRouteDetails(route.id, user);
        }

        if (!this.usersService.isPremiumActive(user)) {
            const maxPrivateMemories = this.configService.get<number>(
                'quotas.freeMaxPrivateMemories',
                5,
            );
            const currentPrivateMemories = await this.routeRepo.count({
                where: {
                    user_id: user.id,
                    status: RouteStatus.PRIVATE_MEMORY,
                },
            });

            if (currentPrivateMemories >= maxPrivateMemories) {
                throw new ForbiddenException(
                    `Ücretsiz üyelikte toplam en fazla ${maxPrivateMemories} adet kişiye özel anı (Private Rota) saklayabilirsiniz. Rotanızı toplulukla ücretsiz paylaşabilir (Public) veya sınırsız özel anı için Premium'a geçebilirsiniz.`,
                );
            }
        }

        route.status = RouteStatus.PRIVATE_MEMORY;
        const saved = await this.routeRepo.save(route);
        return this.enrichmentService.getRouteDetails(saved.id, user);
    }

    /**
     * Manifesto 5.2.2 & 5.2.5: Swipe & Pick ile Başka Gezginin Rotasından Kendi Rotana Mekan Çekme (Forking Stops)
     * Komple yeni bir rota oluşturmaz; kaynak rotadaki duraklardan kullanıcının sağa kaydırdıklarını (selected_stop_ids)
     * kullanıcının kendi taslak rotasına (target_route_id) ekler ve 20 durak kotasını denetler.
     * Tekil (Swipe) veya Toplu (Batch) çağrılarda fark (delta) hesabı yaparak fork_count = 1 ve adil kademeli puanlama sağlar.
     */
    async forkRoute(user: User, sourceRouteId: string, dto: ForkRouteDto) {
        const sourceRoute = await this.routeRepo.findOne({
            where: { id: sourceRouteId },
        });
        if (!sourceRoute || sourceRoute.status !== RouteStatus.PUBLISHED) {
            throw new NotFoundException(
                'Mekan çekilecek yayınlanmış kaynak rota bulunamadı.',
            );
        }

        const targetRoute = await this.routeRepo.findOne({
            where: { id: dto.target_route_id },
        });
        if (!targetRoute) {
            throw new NotFoundException(
                'Mekanların ekleneceği hedef rotanız bulunamadı.',
            );
        }
        if (targetRoute.user_id !== user.id) {
            throw new ForbiddenException(
                'Yalnızca kendi rotanıza mekan ekleyebilirsiniz.',
            );
        }

        await this.quotaPolicy.enforceDraftRouteQuota(
            user,
            'EDIT',
            targetRoute,
        );

        const sourceStops = await this.stopRepo.find({
            where: { route_id: sourceRouteId },
            order: { order_index: 'ASC' },
        });

        const selectedStops = sourceStops.filter((s) =>
            dto.selected_stop_ids.includes(s.id),
        );
        if (selectedStops.length === 0) {
            throw new BadRequestException(
                'Kaynak rotada seçilen duraklar bulunamadı.',
            );
        }

        const existingTargetStops = await this.stopRepo.find({
            where: { route_id: targetRoute.id },
            order: { order_index: 'ASC' },
        });

        // Hedef rotada bu kaynak rotadan daha önce kaç durak çekilmiş?
        const previousForkedFromThisSourceCount = existingTargetStops.filter(
            (s) => s.forked_from_route_id === sourceRoute.id,
        ).length;

        // Hedef rotada zaten bulunan mekanları mükerrer eklememek için ayıkla
        const existingPlaceIds = new Set(
            existingTargetStops.map((s) => s.place_id),
        );
        const stopsToAdd = selectedStops.filter(
            (s) => !existingPlaceIds.has(s.place_id),
        );

        // 20 durak kotası kontrolü (mevcut + yeni çekilecek tekil place_id sayısı)
        const uniquePlaceIdsAfterFork = new Set([
            ...existingTargetStops.map((s) => s.place_id),
            ...stopsToAdd.map((s) => s.place_id),
        ]);
        this.quotaPolicy.enforceRouteStopCountQuota(
            user,
            uniquePlaceIdsAfterFork.size,
        );

        const startOrderIndex = existingTargetStops.length;
        for (let i = 0; i < stopsToAdd.length; i++) {
            const srcStop = stopsToAdd[i];
            const newStop = this.stopRepo.create({
                route_id: targetRoute.id,
                place_id: srcStop.place_id,
                forked_from_route_id: sourceRoute.id,
                order_index: startOrderIndex + i,
                day_number: dto.day_number ?? srcStop.day_number ?? null,
                verification_type: VerificationType.MANUAL,
                rating: null,
                comment: null,
                selected_vibes: [],
                selected_warnings: [],
                media_urls: [],
            });
            await this.stopRepo.save(newStop);
        }

        // Hedef rotada ilk kez bir kaynaktan mekan çekildiyse referans olarak kaydet
        if (!targetRoute.forked_from_route_id && stopsToAdd.length > 0) {
            targetRoute.forked_from_route_id = sourceRoute.id;
            await this.routeRepo.save(targetRoute);
        }

        // Kademeli puan (Delta) ve tekil fork_count = 1 kontrolü
        if (stopsToAdd.length > 0) {
            if (
                previousForkedFromThisSourceCount === 0 &&
                this.routeStatsRepo
            ) {
                const existingStats = await this.routeStatsRepo.findOne({
                    where: { route_id: sourceRoute.id },
                });
                if (!existingStats) {
                    await this.routeStatsRepo.save(
                        this.routeStatsRepo.create({
                            route_id: sourceRoute.id,
                            fork_count: 1,
                            swipe_right_count: 0,
                            swipe_left_count: 0,
                        }),
                    );
                } else {
                    await this.routeStatsRepo.increment(
                        { route_id: sourceRoute.id },
                        'fork_count',
                        1,
                    );
                }
            }

            if (sourceRoute.user_id !== user.id) {
                const forkRewardTiers = {
                    tier1Points: this.configService.get<number>(
                        'quotas.forkRewardTier1Points',
                        5,
                    ),
                    tier2Points: this.configService.get<number>(
                        'quotas.forkRewardTier2Points',
                        15,
                    ),
                    tier3Points: this.configService.get<number>(
                        'quotas.forkRewardTier3Points',
                        25,
                    ),
                    bonusPerExtraStop: this.configService.get<number>(
                        'quotas.forkRewardBonusPerExtraStop',
                        2,
                    ),
                };
                const previousPoints = calculateForkRewardPoints(
                    previousForkedFromThisSourceCount,
                    forkRewardTiers,
                );
                const newTotalPoints = calculateForkRewardPoints(
                    previousForkedFromThisSourceCount + stopsToAdd.length,
                    forkRewardTiers,
                );
                const deltaPoints = newTotalPoints - previousPoints;

                if (deltaPoints > 0) {
                    await this.gamificationService.addRegionalPointsForRoute(
                        sourceRoute.user_id,
                        sourceRoute.id,
                        deltaPoints,
                        false,
                    );
                }
            }
        }

        return this.enrichmentService.getRouteDetails(targetRoute.id, user);
    }
}
