import {
    ForbiddenException,
    Injectable,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RoutePlanningMode, VerificationType } from '../../../common/enums';
import {
    deduplicateArray,
    normalizeNullableText,
} from '../../../common/utils/normalization.util';
import { MediaQuotaPolicy } from '../../media/policies/media-quota.policy';
import { Place } from '../../places/entities/place.entity';
import { PlacesService } from '../../places/places.service';
import { User } from '../../users/entities/user.entity';
import {
    CreateRouteStayInputDto,
    CreateRouteStopInputDto,
    SyncRouteDayPlanDto,
    UpdateRouteStopDto,
} from '../dto/routes.dto';
import { RouteRequirements } from '../entities/route-requirements.entity';
import { RouteStay } from '../entities/route-stay.entity';
import { RouteStop } from '../entities/route-stop.entity';
import { Route } from '../entities/route.entity';
import { RoutePlanningMapper } from '../mappers/route-planning.mapper';
import { RouteQuotaPolicy } from '../policies/route-quota.policy';
import { RouteEnrichmentService } from './route-enrichment.service';

@Injectable()
export class RouteStopsService {
    constructor(
        @InjectRepository(Route)
        private readonly routeRepo: Repository<Route>,
        @InjectRepository(RouteStop)
        private readonly stopRepo: Repository<RouteStop>,
        @InjectRepository(RouteStay)
        private readonly stayRepo: Repository<RouteStay>,
        @InjectRepository(Place)
        private readonly placeRepo: Repository<Place>,
        private readonly placesService: PlacesService,
        private readonly planningMapper: RoutePlanningMapper,
        private readonly quotaPolicy: RouteQuotaPolicy,
        private readonly enrichmentService: RouteEnrichmentService,
        @Optional()
        @InjectRepository(RouteRequirements)
        private readonly routeRequirementsRepo?: Repository<RouteRequirements>,
        @Optional()
        private readonly mediaQuotaPolicy?: MediaQuotaPolicy,
    ) {}

    /**
     * Rotanın Günlük (DAILY) veya Esnek (FLEXIBLE) planını (`days` + `unassigned_stops`) tek seferde senkronize eder.
     * Mevcut durakların yorum/puan/medya/doğrulama bilgilerini korur ve 20 durak kotasını tekil `place_id` üzerinden denetler.
     */
    async syncRouteDayPlan(
        user: User,
        routeId: string,
        dto: SyncRouteDayPlanDto,
    ) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (route.user_id !== user.id) {
            throw new ForbiddenException('Bu rotayı düzenleme yetkiniz yok.');
        }

        await this.quotaPolicy.enforceDraftRouteQuota(user, 'EDIT', route);

        const nextStartDate =
            dto.start_date !== undefined
                ? dto.start_date
                    ? new Date(dto.start_date)
                    : null
                : route.start_date;
        const nextEndDate =
            dto.end_date !== undefined
                ? dto.end_date
                    ? new Date(dto.end_date)
                    : null
                : route.end_date;

        if (dto.start_date !== undefined || dto.end_date !== undefined) {
            this.planningMapper.validateRouteDateRange(
                route.date_mode,
                nextStartDate,
                nextEndDate,
            );
        }

        const uniqueIncomingPlaceIds = new Set<string>();
        for (const bucket of dto.days ?? []) {
            for (const stopItem of bucket.stops ?? []) {
                uniqueIncomingPlaceIds.add(stopItem.place_id);
            }
        }
        for (const stopItem of dto.unassigned_stops ?? []) {
            uniqueIncomingPlaceIds.add(stopItem.place_id);
        }

        this.quotaPolicy.enforceRouteStopCountQuota(
            user,
            uniqueIncomingPlaceIds.size,
        );

        const existingStops =
            (await this.stopRepo.find({
                where: { route_id: routeId },
                order: { order_index: 'ASC' },
            })) ?? [];

        const scoreStopMetadata = (stop: RouteStop): number => {
            let score = 0;
            if (stop.rating !== null && stop.rating !== undefined) score += 2;
            if (stop.comment) score += 2;
            if ((stop.media_urls?.length ?? 0) > 0) score += 2;
            if ((stop.selected_vibes?.length ?? 0) > 0) score += 1;
            if ((stop.selected_warnings?.length ?? 0) > 0) score += 1;
            if (stop.verification_type !== VerificationType.MANUAL) score += 2;
            return score;
        };

        const exactMetadataMap = new Map<string, RouteStop>();
        const fallbackMetadataByPlace = new Map<string, RouteStop>();

        for (const stop of existingStops) {
            const exactKey = `${stop.place_id}::${stop.day_number ?? 'NULL'}`;
            const currentExact = exactMetadataMap.get(exactKey);
            if (
                !currentExact ||
                scoreStopMetadata(stop) > scoreStopMetadata(currentExact)
            ) {
                exactMetadataMap.set(exactKey, stop);
            }

            const currentFallback = fallbackMetadataByPlace.get(stop.place_id);
            if (
                !currentFallback ||
                scoreStopMetadata(stop) > scoreStopMetadata(currentFallback)
            ) {
                fallbackMetadataByPlace.set(stop.place_id, stop);
            }
        }

        const desiredStops: Array<{
            place_id: string;
            day_number: number | null;
            order_index: number;
        }> = [];
        let maxDayNumber = 0;

        if (dto.planning_mode === RoutePlanningMode.FLEXIBLE) {
            const sourcePool =
                (dto.unassigned_stops?.length ?? 0) > 0
                    ? (dto.unassigned_stops ?? [])
                    : [...(dto.days ?? [])]
                          .sort((a, b) => a.day_number - b.day_number)
                          .flatMap((bucket) => bucket.stops ?? []);

            const seenPlaceIds = new Set<string>();
            let idx = 0;
            for (const item of sourcePool) {
                if (seenPlaceIds.has(item.place_id)) continue;
                seenPlaceIds.add(item.place_id);
                desiredStops.push({
                    place_id: item.place_id,
                    day_number: null,
                    order_index: idx++,
                });
            }
        } else {
            const assignedPlaceIds = new Set<string>();
            const sortedBuckets = [...(dto.days ?? [])].sort(
                (a, b) => a.day_number - b.day_number,
            );

            for (const bucket of sortedBuckets) {
                maxDayNumber = Math.max(maxDayNumber, bucket.day_number);
                const seenInDay = new Set<string>();
                let dayIdx = 0;
                for (const item of bucket.stops ?? []) {
                    if (seenInDay.has(item.place_id)) continue;
                    seenInDay.add(item.place_id);
                    assignedPlaceIds.add(item.place_id);
                    desiredStops.push({
                        place_id: item.place_id,
                        day_number: bucket.day_number,
                        order_index: item.order_index ?? dayIdx,
                    });
                    dayIdx += 1;
                }
            }

            const seenUnassigned = new Set<string>();
            let unassignedIdx = 0;
            for (const item of dto.unassigned_stops ?? []) {
                if (
                    assignedPlaceIds.has(item.place_id) ||
                    seenUnassigned.has(item.place_id)
                ) {
                    continue;
                }
                seenUnassigned.add(item.place_id);
                desiredStops.push({
                    place_id: item.place_id,
                    day_number: null,
                    order_index: item.order_index ?? unassignedIdx,
                });
                unassignedIdx += 1;
            }
        }

        await this.stopRepo.delete({ route_id: routeId });

        for (const target of desiredStops) {
            const exactKey = `${target.place_id}::${target.day_number ?? 'NULL'}`;
            const preserved =
                exactMetadataMap.get(exactKey) ??
                fallbackMetadataByPlace.get(target.place_id);

            const stopEntity = this.stopRepo.create({
                route_id: routeId,
                place_id: target.place_id,
                forked_from_route_id: preserved?.forked_from_route_id ?? null,
                order_index: target.order_index,
                day_number: target.day_number,
                verification_type:
                    preserved?.verification_type ?? VerificationType.MANUAL,
                rating: preserved?.rating ?? null,
                comment: preserved?.comment ?? null,
                selected_vibes: preserved?.selected_vibes ?? [],
                selected_warnings: preserved?.selected_warnings ?? [],
                media_urls: preserved?.media_urls ?? [],
            });
            await this.stopRepo.save(stopEntity);
        }

        route.planning_mode = dto.planning_mode;
        if (dto.start_date !== undefined) {
            route.start_date = nextStartDate;
        }
        if (dto.end_date !== undefined) {
            route.end_date = nextEndDate;
        }
        if (dto.duration_days !== undefined) {
            route.duration_days = dto.duration_days;
        } else if (dto.planning_mode === RoutePlanningMode.DAILY) {
            route.duration_days = Math.max(
                1,
                maxDayNumber,
                route.duration_days ?? 1,
            );
        } else if (dto.start_date !== undefined || dto.end_date !== undefined) {
            route.duration_days = this.planningMapper.resolveDurationDays(
                route.start_date,
                route.end_date,
                route.duration_days,
            );
        }

        await this.routeRepo.save(route);

        const hasRequirementUpdate =
            dto.departure_country_code !== undefined ||
            dto.departure_city !== undefined ||
            dto.accommodation_types !== undefined ||
            dto.transport_types !== undefined;

        if (hasRequirementUpdate && this.routeRequirementsRepo) {
            const existingRequirements =
                await this.routeRequirementsRepo.findOne({
                    where: { route_id: route.id },
                });
            const reqEntity =
                existingRequirements ??
                this.routeRequirementsRepo.create({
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

            if (dto.departure_country_code !== undefined) {
                reqEntity.departure_country_code = normalizeNullableText(
                    dto.departure_country_code,
                    { uppercase: true },
                );
            }
            if (dto.departure_city !== undefined) {
                reqEntity.departure_city = normalizeNullableText(
                    dto.departure_city,
                );
            }
            if (dto.accommodation_types !== undefined) {
                reqEntity.accommodation_types = deduplicateArray(
                    dto.accommodation_types,
                );
            }
            if (dto.transport_types !== undefined) {
                reqEntity.transport_types = deduplicateArray(
                    dto.transport_types,
                );
            }

            await this.routeRequirementsRepo.save(reqEntity);
        }

        return this.enrichmentService.getRouteDetails(route.id, user);
    }

    async addStopToRoute(
        user: User,
        routeId: string,
        dto: CreateRouteStopInputDto,
    ) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (route.user_id !== user.id) {
            throw new ForbiddenException('Bu rotayı düzenleme yetkiniz yok.');
        }

        await this.quotaPolicy.enforceDraftRouteQuota(user, 'EDIT', route);

        const existingStops = await this.stopRepo.find({
            where: { route_id: routeId },
        });
        const uniquePlaceIdsAfterAdd = new Set([
            ...existingStops.map((s) => s.place_id),
            dto.place_id,
        ]);
        this.quotaPolicy.enforceRouteStopCountQuota(
            user,
            uniquePlaceIdsAfterAdd.size,
        );

        const existingPhotosCount = existingStops.reduce(
            (sum, item) => sum + (item.media_urls?.length ?? 0),
            0,
        );

        const mediaUrls = dto.media_urls ?? [];
        this.mediaQuotaPolicy?.validateStopMediaQuota(
            user,
            mediaUrls,
            existingPhotosCount,
        );

        // Mekan kontrolü ve kapalı/çalışma günü uyarılarının alınması
        const placeWithWarnings = await this.placesService.findById(
            dto.place_id,
            false,
        );

        const stop = this.stopRepo.create({
            route_id: routeId,
            place_id: dto.place_id,
            order_index: dto.order_index ?? existingStops.length,
            day_number: dto.day_number ?? null,
            verification_type: dto.verification_type ?? VerificationType.MANUAL,
            rating: dto.rating ?? null,
            comment: dto.comment ?? null,
            selected_vibes: dto.selected_vibes ?? [],
            selected_warnings: dto.selected_warnings ?? [],
            media_urls: mediaUrls,
        });

        const savedStop = await this.stopRepo.save(stop);

        if (dto.selected_vibes && dto.selected_vibes.length > 0) {
            await this.placesService.addCommunityVibes(dto.place_id, {
                vibes: dto.selected_vibes,
            });
        }
        if (dto.selected_warnings && dto.selected_warnings.length > 0) {
            await this.placesService.addCommunityWarnings(dto.place_id, {
                warnings: dto.selected_warnings,
            });
        }

        return {
            ...savedStop,
            is_closed: placeWithWarnings.is_closed,
            status_warning: placeWithWarnings.status_warning,
            opening_hours_warning: placeWithWarnings.opening_hours_warning,
            community_warning_badges:
                placeWithWarnings.community_warning_badges,
            warnings: placeWithWarnings.warnings,
        };
    }

    /**
     * Mevcut bir durağı (sıra, gün, yorum, puan veya medya) günceller.
     * Hem taslak kotasını (enforceDraftRouteQuota) hem de MediaQuotaPolicy üzerinden fotoğraf/video kotasını denetler.
     */
    async updateRouteStop(
        user: User,
        routeId: string,
        stopId: string,
        dto: UpdateRouteStopDto,
    ) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (route.user_id !== user.id) {
            throw new ForbiddenException('Bu rotayı düzenleme yetkiniz yok.');
        }

        await this.quotaPolicy.enforceDraftRouteQuota(user, 'EDIT', route);

        const stops = await this.stopRepo.find({
            where: { route_id: routeId },
        });
        const stop = stops.find((s) => s.id === stopId);
        if (!stop) {
            throw new NotFoundException('Rota durağı bulunamadı.');
        }

        if (dto.media_urls !== undefined) {
            const otherStopsPhotosCount = stops
                .filter((s) => s.id !== stopId)
                .reduce((sum, s) => sum + (s.media_urls?.length ?? 0), 0);

            this.mediaQuotaPolicy?.validateStopMediaQuota(
                user,
                dto.media_urls,
                otherStopsPhotosCount,
            );
            stop.media_urls = dto.media_urls;
        }

        if (dto.order_index !== undefined) stop.order_index = dto.order_index;
        if (dto.day_number !== undefined) stop.day_number = dto.day_number;
        if (dto.verification_type !== undefined) {
            stop.verification_type = dto.verification_type;
        }
        if (dto.rating !== undefined) stop.rating = dto.rating;
        if (dto.comment !== undefined) stop.comment = dto.comment;

        if (dto.selected_vibes !== undefined) {
            stop.selected_vibes = dto.selected_vibes;
            if (dto.selected_vibes.length > 0) {
                await this.placesService.addCommunityVibes(stop.place_id, {
                    vibes: dto.selected_vibes,
                });
            }
        }
        if (dto.selected_warnings !== undefined) {
            stop.selected_warnings = dto.selected_warnings;
            if (dto.selected_warnings.length > 0) {
                await this.placesService.addCommunityWarnings(stop.place_id, {
                    warnings: dto.selected_warnings,
                });
            }
        }

        return this.stopRepo.save(stop);
    }

    /**
     * Rotadaki bir durağı siler ve kalan durakların `order_index` değerlerini `0..n-1` yeniden sıralar.
     */
    async removeRouteStop(user: User, routeId: string, stopId: string) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (route.user_id !== user.id) {
            throw new ForbiddenException('Bu rotayı düzenleme yetkiniz yok.');
        }

        await this.quotaPolicy.enforceDraftRouteQuota(user, 'EDIT', route);

        const stops =
            (await this.stopRepo.find({
                where: { route_id: routeId },
                order: { order_index: 'ASC' },
            })) ?? [];

        const targetStop = stops.find((s) => s.id === stopId);
        if (!targetStop) {
            throw new NotFoundException('Rota durağı bulunamadı.');
        }

        await this.stopRepo.delete({ id: stopId });

        const remainingStops = stops.filter((s) => s.id !== stopId);
        for (let i = 0; i < remainingStops.length; i++) {
            const remaining = remainingStops[i];
            if (remaining.order_index !== i) {
                remaining.order_index = i;
                await this.stopRepo.save(remaining);
            }
        }

        return this.enrichmentService.getRouteDetails(route.id, user);
    }

    async addStayToRoute(
        user: User,
        routeId: string,
        dto: CreateRouteStayInputDto,
    ): Promise<RouteStay> {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }
        if (route.user_id !== user.id) {
            throw new ForbiddenException('Bu rotayı düzenleme yetkiniz yok.');
        }

        await this.quotaPolicy.enforceDraftRouteQuota(user, 'EDIT', route);

        const stay = this.stayRepo.create({
            route_id: routeId,
            stay_type: dto.stay_type,
            place_id: dto.place_id ?? null,
            region_name: dto.region_name ?? null,
            hotel_name: dto.hotel_name ?? null,
            custom_stay_label: dto.custom_stay_label ?? null,
            nights_count: dto.nights_count ?? 1,
        });

        return this.stayRepo.save(stay);
    }
}
