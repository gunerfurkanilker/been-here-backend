import {
    ForbiddenException,
    Injectable,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
    RouteDateMode,
    RouteDeckSourceMode,
    RoutePlanningMode,
    RouteStatus,
    VerificationType,
} from '../../common/enums';
import { PlacesService } from '../places/places.service';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import {
    CreateRouteDto,
    UpdateRouteDto,
    UserRoutesFilterQueryDto,
} from './dto/routes.dto';
import { RouteDocument } from './entities/route-document.entity';
import { RouteQuestion } from './entities/route-question.entity';
import { RouteStay } from './entities/route-stay.entity';
import { RouteStop } from './entities/route-stop.entity';
import { Route } from './entities/route.entity';
import { RoutePlanningMapper } from './mappers/route-planning.mapper';
import { RouteQuotaPolicy } from './policies/route-quota.policy';
import { RouteEnrichmentService } from './services/route-enrichment.service';

@Injectable()
export class RoutesService {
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
        private readonly planningMapper: RoutePlanningMapper,
        private readonly quotaPolicy: RouteQuotaPolicy,
        private readonly enrichmentService: RouteEnrichmentService,
        @Optional()
        @InjectRepository(RouteQuestion)
        private readonly questionRepo?: Repository<RouteQuestion>,
        @Optional()
        @InjectRepository(RouteDocument)
        private readonly documentRepo?: Repository<RouteDocument>,
    ) {}

    async createDraftRoute(user: User, dto: CreateRouteDto) {
        await this.quotaPolicy.enforceDraftRouteQuota(user, 'CREATE');
        const uniqueIncomingPlaceIds = new Set(
            (dto.stops ?? []).map((s) => s.place_id),
        );
        this.quotaPolicy.enforceRouteStopCountQuota(
            user,
            uniqueIncomingPlaceIds.size,
        );

        let totalMediaCount = 0;
        for (const stop of dto.stops ?? []) {
            const urls = stop.media_urls ?? [];
            this.quotaPolicy.validateStopMediaViaService(
                user,
                urls,
                totalMediaCount,
            );
            totalMediaCount += urls.length;
        }

        const dateMode = dto.date_mode ?? RouteDateMode.FLEXIBLE;
        const startDate = dto.start_date ? new Date(dto.start_date) : null;
        const endDate = dto.end_date ? new Date(dto.end_date) : null;
        this.planningMapper.validateRouteDateRange(
            dateMode,
            startDate,
            endDate,
        );
        const currency = dto.currency ?? 'TRY';
        const countries = dto.countries ?? [];
        const minBudget = dto.estimated_min_budget ?? null;
        const budget = dto.estimated_total_budget ?? null;
        const adultsCount = dto.adults_count ?? 1;
        const childrenCount = dto.children_count ?? 0;
        const travelersCount =
            dto.travelers_count ?? Math.max(1, adultsCount + childrenCount);

        const route = this.routeRepo.create({
            user_id: user.id,
            title: dto.title,
            description: dto.description ?? null,
            continent: this.planningMapper.resolveRouteContinent(
                countries,
                dto.continent,
            ),
            countries,
            cities: dto.cities ?? [],
            departure_country_code:
                this.planningMapper.normalizeDepartureCountryCode(
                    dto.departure_country_code,
                ),
            departure_city: this.planningMapper.normalizeDepartureCity(
                dto.departure_city,
            ),
            accommodation_types: this.planningMapper.deduplicateEnumArray(
                dto.accommodation_types,
            ),
            transport_types: this.planningMapper.deduplicateEnumArray(
                dto.transport_types,
            ),
            status: RouteStatus.DRAFT,
            was_published: false,
            date_mode: dateMode,
            planning_mode: dto.planning_mode ?? RoutePlanningMode.DAILY,
            selected_seasons: dto.selected_seasons ?? [],
            hemisphere: dto.hemisphere ?? null,
            source_modes:
                dto.source_modes && dto.source_modes.length > 0
                    ? dto.source_modes
                    : [RouteDeckSourceMode.ORIGINAL_ROUTE],
            added_country_currencies: dto.added_country_currencies ?? [],
            start_date: startDate,
            end_date: endDate,
            flexible_period: dto.flexible_period ?? null,
            date_range_label: dto.date_range_label ?? null,
            adults_count: adultsCount,
            children_count: childrenCount,
            travelers_count: travelersCount,
            duration_days: this.planningMapper.resolveDurationDays(
                startDate,
                endDate,
                dto.duration_days,
            ),
            featured_media_urls: (dto.featured_media_urls ?? []).slice(0, 5),
            dismissed_place_ids: [],
            is_budget_enabled: dto.is_budget_enabled ?? true,
            currency,
            estimated_min_budget: minBudget,
            estimated_min_budget_usd: await this.quotaPolicy.resolveBudgetUsd(
                minBudget,
                currency,
                dto.estimated_min_budget_usd,
            ),
            estimated_total_budget: budget,
            estimated_total_budget_usd: await this.quotaPolicy.resolveBudgetUsd(
                budget,
                currency,
                dto.estimated_total_budget_usd,
            ),
            budget_breakdown: dto.budget_breakdown ?? {},
            is_boosted: this.usersService.isPremiumActive(user),
        });

        const savedRoute = await this.routeRepo.save(route);

        const stops: RouteStop[] = [];
        for (let i = 0; i < (dto.stops ?? []).length; i++) {
            const s = dto.stops![i];
            const stopEntity = this.stopRepo.create({
                route_id: savedRoute.id,
                place_id: s.place_id,
                order_index: s.order_index ?? i,
                day_number: s.day_number ?? null,
                verification_type:
                    s.verification_type ?? VerificationType.MANUAL,
                rating: s.rating ?? null,
                comment: s.comment ?? null,
                selected_vibes: s.selected_vibes ?? [],
                selected_warnings: s.selected_warnings ?? [],
                media_urls: s.media_urls ?? [],
            });
            stops.push(await this.stopRepo.save(stopEntity));

            if (s.selected_vibes && s.selected_vibes.length > 0) {
                await this.placesService.addCommunityVibes(s.place_id, {
                    vibes: s.selected_vibes,
                });
            }
            if (s.selected_warnings && s.selected_warnings.length > 0) {
                await this.placesService.addCommunityWarnings(s.place_id, {
                    warnings: s.selected_warnings,
                });
            }
        }

        const stays: RouteStay[] = [];
        for (const st of dto.stays ?? []) {
            const stayEntity = this.stayRepo.create({
                route_id: savedRoute.id,
                stay_type: st.stay_type,
                place_id: st.place_id ?? null,
                region_name: st.region_name ?? null,
                hotel_name: st.hotel_name ?? null,
                custom_stay_label: st.custom_stay_label ?? null,
                nights_count: st.nights_count ?? 1,
            });
            stays.push(await this.stayRepo.save(stayEntity));
        }

        return this.enrichmentService.getRouteDetails(savedRoute.id, user);
    }

    /**
     * Mevcut bir taslak veya yayınlanmış rotanın genel bilgilerini düzenler (Taslak kotası denetimli).
     */
    async updateRoute(user: User, routeId: string, dto: UpdateRouteDto) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (route.user_id !== user.id) {
            throw new ForbiddenException('Bu rotayı düzenleme yetkiniz yok.');
        }

        await this.quotaPolicy.enforceDraftRouteQuota(user, 'EDIT', route);

        if (dto.title !== undefined) route.title = dto.title;
        if (dto.description !== undefined) route.description = dto.description;
        if (dto.countries !== undefined) route.countries = dto.countries;
        if (dto.continent !== undefined) {
            route.continent = this.planningMapper.resolveRouteContinent(
                route.countries,
                dto.continent,
            );
        } else if (dto.countries !== undefined) {
            route.continent =
                this.planningMapper.resolveRouteContinent(route.countries) ??
                (route.countries.length === 0 ? null : route.continent);
        }
        if (dto.cities !== undefined) route.cities = dto.cities;
        if (dto.departure_country_code !== undefined) {
            route.departure_country_code =
                this.planningMapper.normalizeDepartureCountryCode(
                    dto.departure_country_code,
                );
        }
        if (dto.departure_city !== undefined) {
            route.departure_city = this.planningMapper.normalizeDepartureCity(
                dto.departure_city,
            );
        }
        if (dto.accommodation_types !== undefined) {
            route.accommodation_types =
                this.planningMapper.deduplicateEnumArray(
                    dto.accommodation_types,
                );
        }
        if (dto.transport_types !== undefined) {
            route.transport_types = this.planningMapper.deduplicateEnumArray(
                dto.transport_types,
            );
        }
        if (dto.date_mode !== undefined) route.date_mode = dto.date_mode;
        if (dto.planning_mode !== undefined) {
            route.planning_mode = dto.planning_mode;
        }
        if (dto.selected_seasons !== undefined) {
            route.selected_seasons = dto.selected_seasons;
        }
        if (dto.hemisphere !== undefined) {
            route.hemisphere = dto.hemisphere;
        }
        if (dto.source_modes !== undefined) {
            route.source_modes = dto.source_modes;
        }
        if (dto.added_country_currencies !== undefined) {
            route.added_country_currencies = dto.added_country_currencies;
        }
        if (dto.start_date !== undefined) {
            route.start_date = dto.start_date ? new Date(dto.start_date) : null;
        }
        if (dto.end_date !== undefined) {
            route.end_date = dto.end_date ? new Date(dto.end_date) : null;
        }
        if (dto.flexible_period !== undefined) {
            route.flexible_period = dto.flexible_period;
        }
        if (dto.date_range_label !== undefined) {
            route.date_range_label = dto.date_range_label;
        }
        if (
            dto.date_mode !== undefined ||
            dto.start_date !== undefined ||
            dto.end_date !== undefined
        ) {
            this.planningMapper.validateRouteDateRange(
                route.date_mode,
                route.start_date,
                route.end_date,
            );
        }
        if (dto.adults_count !== undefined) {
            route.adults_count = dto.adults_count;
        }
        if (dto.children_count !== undefined) {
            route.children_count = dto.children_count;
        }
        if (dto.travelers_count !== undefined) {
            route.travelers_count = dto.travelers_count;
        } else if (
            dto.adults_count !== undefined ||
            dto.children_count !== undefined
        ) {
            route.travelers_count = Math.max(
                1,
                (route.adults_count ?? 1) + (route.children_count ?? 0),
            );
        }
        if (dto.duration_days !== undefined) {
            route.duration_days = dto.duration_days;
        } else if (dto.start_date !== undefined || dto.end_date !== undefined) {
            route.duration_days = this.planningMapper.resolveDurationDays(
                route.start_date,
                route.end_date,
            );
        }
        if (dto.featured_media_urls !== undefined) {
            route.featured_media_urls = dto.featured_media_urls.slice(0, 5);
        }
        if (dto.is_budget_enabled !== undefined) {
            route.is_budget_enabled = dto.is_budget_enabled;
        }
        if (dto.currency !== undefined) route.currency = dto.currency;
        if (dto.estimated_min_budget !== undefined) {
            route.estimated_min_budget = dto.estimated_min_budget;
        }
        if (dto.estimated_min_budget_usd !== undefined) {
            route.estimated_min_budget_usd = dto.estimated_min_budget_usd;
        } else if (
            dto.estimated_min_budget !== undefined ||
            dto.currency !== undefined
        ) {
            route.estimated_min_budget_usd =
                await this.quotaPolicy.resolveBudgetUsd(
                    route.estimated_min_budget ?? null,
                    route.currency,
                );
        }
        if (dto.estimated_total_budget !== undefined) {
            route.estimated_total_budget = dto.estimated_total_budget;
        }
        if (dto.estimated_total_budget_usd !== undefined) {
            route.estimated_total_budget_usd = dto.estimated_total_budget_usd;
        } else if (
            dto.estimated_total_budget !== undefined ||
            dto.currency !== undefined
        ) {
            route.estimated_total_budget_usd =
                await this.quotaPolicy.resolveBudgetUsd(
                    route.estimated_total_budget,
                    route.currency,
                );
        }
        if (dto.budget_breakdown !== undefined) {
            route.budget_breakdown = dto.budget_breakdown;
        }

        await this.routeRepo.save(route);
        return this.enrichmentService.getRouteDetails(route.id, user);
    }

    /**
     * Kullanıcının kendi rotasını ve bağlı durak/konaklama/soru/evrak kayıtlarını kalıcı olarak siler.
     */
    async deleteRoute(user: User, routeId: string) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (route.user_id !== user.id) {
            throw new ForbiddenException('Bu rotayı silme yetkiniz yok.');
        }

        await this.stopRepo.delete({ route_id: routeId });
        await this.stayRepo.delete({ route_id: routeId });
        if (this.questionRepo) {
            await this.questionRepo.delete({ route_id: routeId });
        }
        if (this.documentRepo) {
            await this.documentRepo.delete({ route_id: routeId });
        }
        await this.routeRepo.delete({ id: routeId });

        return {
            deleted: true,
            id: routeId,
        };
    }

    async getUserRoutes(
        userId: string,
        includeDrafts = false,
        filter?: UserRoutesFilterQueryDto,
    ) {
        const whereCondition = includeDrafts
            ? { user_id: userId }
            : { user_id: userId, status: RouteStatus.PUBLISHED };

        const routes = await this.routeRepo.find({
            where: whereCondition,
            order: { created_at: 'DESC' },
        });

        return this.planningMapper.applyRouteLocationAndDateFilters(
            routes,
            filter,
        );
    }

    /**
     * Kullanıcının anılaştırılmış rotalarını (PRIVATE_MEMORY ve PUBLISHED) ülke/şehir/tarih filtresiyle
     * ve kalan Private Anı kotasıyla birlikte getirir.
     */
    async getMyMemoryRoutes(user: User, filter?: UserRoutesFilterQueryDto) {
        const isPremium = this.usersService.isPremiumActive(user);
        const maxPrivateMemories = isPremium
            ? null
            : this.configService.get<number>(
                  'quotas.freeMaxPrivateMemories',
                  5,
              );

        const memoryRoutes = await this.routeRepo.find({
            where: [
                { user_id: user.id, status: RouteStatus.PRIVATE_MEMORY },
                { user_id: user.id, status: RouteStatus.PUBLISHED },
            ],
            order: { created_at: 'DESC' },
        });

        const usedPrivateCount = memoryRoutes.filter(
            (r) => r.status === RouteStatus.PRIVATE_MEMORY,
        ).length;

        const filteredItems =
            this.planningMapper.applyRouteLocationAndDateFilters(
                memoryRoutes,
                filter,
            );

        return {
            items: filteredItems,
            count: filteredItems.length,
            quota: {
                is_premium: isPremium,
                max_private_memories: maxPrivateMemories,
                used_private_memories: usedPrivateCount,
                remaining_private_memories:
                    maxPrivateMemories !== null
                        ? Math.max(0, maxPrivateMemories - usedPrivateCount)
                        : null,
            },
        };
    }
}
