import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
    PlaceStatus,
    RouteStatus,
    VerificationType,
} from '../../../common/enums';
import { GamificationService } from '../../gamification/gamification.service';
import { Place } from '../../places/entities/place.entity';
import { User } from '../../users/entities/user.entity';
import { UsersService } from '../../users/users.service';
import { BatchGeofenceSyncDto, MatchExifRequestDto } from '../dto/routes.dto';
import { RouteRequirements } from '../entities/route-requirements.entity';
import { RouteStats } from '../entities/route-stats.entity';
import { RouteStop } from '../entities/route-stop.entity';
import { Route } from '../entities/route.entity';
import { RoutePlanningMapper } from '../mappers/route-planning.mapper';
import { RouteEnrichmentService } from './route-enrichment.service';

@Injectable()
export class RouteLocationSyncService {
    constructor(
        @InjectRepository(Route)
        private readonly routeRepo: Repository<Route>,
        @InjectRepository(RouteStop)
        private readonly stopRepo: Repository<RouteStop>,
        @InjectRepository(Place)
        private readonly placeRepo: Repository<Place>,
        private readonly usersService: UsersService,
        private readonly gamificationService: GamificationService,
        private readonly planningMapper: RoutePlanningMapper,
        private readonly enrichmentService: RouteEnrichmentService,
        @Optional()
        @InjectRepository(RouteRequirements)
        private readonly routeRequirementsRepo?: Repository<RouteRequirements>,
        @Optional()
        @InjectRepository(RouteStats)
        private readonly routeStatsRepo?: Repository<RouteStats>,
    ) {}

    /**
     * Manifesto 5.3.1: Cihaz içi (Client-Side) ayrıştırılan EXIF koordinatlarını PostGIS mekanlarıyla eşleştirir.
     * Fotoğrafları `(place.id, YYYY-MM-DD)` bazında gruplar, kronolojik gün önerir ve `active_route_id` verilmişse
     * havuzdaki (`day_number = null`) durakları isteğe bağlı (`auto_assign_pool_stops`) olarak otomatik günlere yerleştirir;
     * farklı güne atanmış durakları ezmeden `DAY_CONFLICT` bildirir.
     */
    async matchExifCoordinates(user: User, dto: MatchExifRequestDto) {
        const radius = dto.match_radius_meters ?? 250;
        const groupedByPlaceAndDate = new Map<
            string,
            {
                place: Place;
                visit_date: string;
                day_utc_ms: number | null;
                earliest_photo_ms: number;
                verification_type: VerificationType;
                photos: Array<{ photo_local_id: string; timestamp: string }>;
            }
        >();
        const unmatchedPhotos: Array<{
            photo_local_id: string;
            timestamp: string;
            reason: string;
        }> = [];

        for (const item of dto.photos) {
            if (item.lat === undefined || item.lng === undefined) {
                unmatchedPhotos.push({
                    photo_local_id: item.photo_local_id,
                    timestamp: item.timestamp,
                    reason: 'MISSING_EXIF_GPS',
                });
                continue;
            }

            const nearestPlace = await this.placeRepo
                .createQueryBuilder('place')
                .where('place.status = :status', { status: PlaceStatus.ACTIVE })
                .andWhere(
                    `ST_DWithin(place.location, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography, :radius)`,
                    { lng: item.lng, lat: item.lat, radius },
                )
                .orderBy(
                    `ST_Distance(place.location, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography)`,
                    'ASC',
                )
                .setParameters({ lng: item.lng, lat: item.lat })
                .getOne();

            if (!nearestPlace) {
                unmatchedPhotos.push({
                    photo_local_id: item.photo_local_id,
                    timestamp: item.timestamp,
                    reason: 'NO_NEARBY_PLACE_IN_DB',
                });
                continue;
            }

            const parsedTs = new Date(item.timestamp);
            const hasValidTs = !Number.isNaN(parsedTs.getTime());
            const visitDate = hasValidTs
                ? parsedTs.toISOString().slice(0, 10)
                : 'UNKNOWN_DATE';
            const dayUtcMs = hasValidTs
                ? this.planningMapper.toUtcDayTimestamp(visitDate)
                : null;
            const photoMs = hasValidTs ? parsedTs.getTime() : 0;
            const groupKey = `${nearestPlace.id}::${visitDate}`;

            const existingGroup = groupedByPlaceAndDate.get(groupKey);
            if (existingGroup) {
                existingGroup.photos.push({
                    photo_local_id: item.photo_local_id,
                    timestamp: item.timestamp,
                });
                if (hasValidTs && photoMs < existingGroup.earliest_photo_ms) {
                    existingGroup.earliest_photo_ms = photoMs;
                }
            } else {
                groupedByPlaceAndDate.set(groupKey, {
                    place: nearestPlace,
                    visit_date: visitDate,
                    day_utc_ms: dayUtcMs,
                    earliest_photo_ms: photoMs,
                    verification_type: VerificationType.PHOTO_VERIFIED,
                    photos: [
                        {
                            photo_local_id: item.photo_local_id,
                            timestamp: item.timestamp,
                        },
                    ],
                });
            }
        }

        const sortedRawGroups = Array.from(groupedByPlaceAndDate.values()).sort(
            (a, b) => {
                if (a.day_utc_ms !== null && b.day_utc_ms !== null) {
                    if (a.day_utc_ms !== b.day_utc_ms) {
                        return a.day_utc_ms - b.day_utc_ms;
                    }
                } else if (a.day_utc_ms !== null) {
                    return -1;
                } else if (b.day_utc_ms !== null) {
                    return 1;
                }
                return a.earliest_photo_ms - b.earliest_photo_ms;
            },
        );

        let activeRoute: Route | null = null;
        let routeStops: RouteStop[] = [];
        let candidatePlaces: Place[] = [];

        if (dto.active_route_id) {
            activeRoute = await this.routeRepo.findOne({
                where: { id: dto.active_route_id, user_id: user.id },
            });
            if (activeRoute) {
                routeStops =
                    (await this.stopRepo.find({
                        where: { route_id: activeRoute.id },
                        order: { order_index: 'ASC' },
                    })) ?? [];
                const placeIds = Array.from(
                    new Set(routeStops.map((s) => s.place_id)),
                );
                if (placeIds.length > 0) {
                    candidatePlaces =
                        (await this.placeRepo.find({
                            where: { id: In(placeIds) },
                        })) ?? [];
                }
            }
        }

        const MS_PER_DAY = 24 * 60 * 60 * 1000;
        const earliestPhotoDayMs = sortedRawGroups.reduce<number | null>(
            (min, group) => {
                if (group.day_utc_ms === null) return min;
                return min === null
                    ? group.day_utc_ms
                    : Math.min(min, group.day_utc_ms);
            },
            null,
        );
        const routeStartDayMs = activeRoute?.start_date
            ? this.planningMapper.toUtcDayTimestamp(activeRoute.start_date)
            : null;

        // Mevcut rota duraklarının başlangıç durumunu (havuz vs. güne atanmış) snapshot al
        const initialPoolStopByPlace = new Map<string, RouteStop>();
        const initialAssignedStopsByPlace = new Map<string, RouteStop[]>();
        for (const stop of routeStops) {
            if (stop.day_number === null || stop.day_number === undefined) {
                if (!initialPoolStopByPlace.has(stop.place_id)) {
                    initialPoolStopByPlace.set(stop.place_id, stop);
                }
            } else {
                const list =
                    initialAssignedStopsByPlace.get(stop.place_id) ?? [];
                list.push(stop);
                initialAssignedStopsByPlace.set(stop.place_id, list);
            }
        }

        const consumedPoolPlaceIds = new Set<string>();
        const autoAssignedDaysByPlace = new Map<string, Set<number>>();
        const autoAssignedStops: RouteStop[] = [];
        let nextOrderIndex = routeStops.reduce(
            (max, stop) => Math.max(max, (stop.order_index ?? 0) + 1),
            routeStops.length,
        );
        let maxAssignedDay = activeRoute?.duration_days ?? 1;

        const matchedGroups: Array<{
            place: Place;
            verification_type: VerificationType;
            photos: Array<{ photo_local_id: string; timestamp: string }>;
            visit_date: string;
            suggested_day_number: number;
            pool_match_status:
                | 'POOL_UNASSIGNED_MATCH'
                | 'ALREADY_ASSIGNED_SAME_DAY'
                | 'DAY_CONFLICT'
                | 'NEW_PLACE';
            day_conflict: boolean;
            matched_pool_stop_id?: string;
            existing_day_number?: number;
        }> = [];

        for (const group of sortedRawGroups) {
            let suggestedDayNumber = 1;
            if (group.day_utc_ms !== null) {
                if (routeStartDayMs !== null) {
                    const diffFromStart =
                        Math.floor(
                            (group.day_utc_ms - routeStartDayMs) / MS_PER_DAY,
                        ) + 1;
                    if (diffFromStart >= 1) {
                        suggestedDayNumber = diffFromStart;
                    } else if (earliestPhotoDayMs !== null) {
                        suggestedDayNumber = Math.max(
                            1,
                            Math.floor(
                                (group.day_utc_ms - earliestPhotoDayMs) /
                                    MS_PER_DAY,
                            ) + 1,
                        );
                    }
                } else if (earliestPhotoDayMs !== null) {
                    suggestedDayNumber = Math.max(
                        1,
                        Math.floor(
                            (group.day_utc_ms - earliestPhotoDayMs) /
                                MS_PER_DAY,
                        ) + 1,
                    );
                }
            }

            const poolStop = initialPoolStopByPlace.get(group.place.id);
            const assignedStops =
                initialAssignedStopsByPlace.get(group.place.id) ?? [];

            if (activeRoute && poolStop) {
                matchedGroups.push({
                    place: group.place,
                    verification_type: group.verification_type,
                    photos: group.photos,
                    visit_date: group.visit_date,
                    suggested_day_number: suggestedDayNumber,
                    matched_pool_stop_id: poolStop.id,
                    pool_match_status: 'POOL_UNASSIGNED_MATCH',
                    day_conflict: false,
                });

                if (dto.auto_assign_pool_stops === true) {
                    const assignedDaySet =
                        autoAssignedDaysByPlace.get(group.place.id) ??
                        new Set<number>();
                    if (!consumedPoolPlaceIds.has(group.place.id)) {
                        poolStop.day_number = suggestedDayNumber;
                        if (
                            poolStop.verification_type ===
                            VerificationType.MANUAL
                        ) {
                            poolStop.verification_type =
                                VerificationType.PHOTO_VERIFIED;
                        }
                        const savedPoolStop =
                            await this.stopRepo.save(poolStop);
                        consumedPoolPlaceIds.add(group.place.id);
                        assignedDaySet.add(suggestedDayNumber);
                        autoAssignedDaysByPlace.set(
                            group.place.id,
                            assignedDaySet,
                        );
                        autoAssignedStops.push(savedPoolStop);
                        maxAssignedDay = Math.max(
                            maxAssignedDay,
                            suggestedDayNumber,
                        );
                    } else if (!assignedDaySet.has(suggestedDayNumber)) {
                        // Aynı havuz mekanı 2. bir farklı günde de EXIF ile ziyaret edildiyse yeni durak ekle (tekil place_id değişmez)
                        const secondDayStop = this.stopRepo.create({
                            route_id: activeRoute.id,
                            place_id: group.place.id,
                            forked_from_route_id:
                                poolStop.forked_from_route_id ?? null,
                            order_index: nextOrderIndex++,
                            day_number: suggestedDayNumber,
                            verification_type: VerificationType.PHOTO_VERIFIED,
                            rating: null,
                            comment: null,
                            selected_vibes: [],
                            selected_warnings: [],
                            media_urls: [],
                        });
                        const savedSecondStop =
                            await this.stopRepo.save(secondDayStop);
                        assignedDaySet.add(suggestedDayNumber);
                        autoAssignedDaysByPlace.set(
                            group.place.id,
                            assignedDaySet,
                        );
                        autoAssignedStops.push(savedSecondStop);
                        maxAssignedDay = Math.max(
                            maxAssignedDay,
                            suggestedDayNumber,
                        );
                    }
                }
            } else if (activeRoute && assignedStops.length > 0) {
                const sameDayStop = assignedStops.find(
                    (s) => s.day_number === suggestedDayNumber,
                );
                if (sameDayStop) {
                    matchedGroups.push({
                        place: group.place,
                        verification_type: group.verification_type,
                        photos: group.photos,
                        visit_date: group.visit_date,
                        suggested_day_number: suggestedDayNumber,
                        pool_match_status: 'ALREADY_ASSIGNED_SAME_DAY',
                        existing_day_number: suggestedDayNumber,
                        day_conflict: false,
                    });
                } else {
                    // Farklı bir güne zaten planlanmış durağı sessizce ezme; DAY_CONFLICT döndür
                    matchedGroups.push({
                        place: group.place,
                        verification_type: group.verification_type,
                        photos: group.photos,
                        visit_date: group.visit_date,
                        suggested_day_number: suggestedDayNumber,
                        pool_match_status: 'DAY_CONFLICT',
                        existing_day_number:
                            assignedStops[0].day_number ?? undefined,
                        day_conflict: true,
                    });
                }
            } else {
                matchedGroups.push({
                    place: group.place,
                    verification_type: group.verification_type,
                    photos: group.photos,
                    visit_date: group.visit_date,
                    suggested_day_number: suggestedDayNumber,
                    pool_match_status: 'NEW_PLACE',
                    day_conflict: false,
                });
            }
        }

        if (
            activeRoute &&
            autoAssignedStops.length > 0 &&
            maxAssignedDay > (activeRoute.duration_days ?? 1)
        ) {
            activeRoute.duration_days = maxAssignedDay;
            await this.routeRepo.save(activeRoute);
        }

        return {
            matched_groups: matchedGroups,
            unmatched_photos: unmatchedPhotos,
            candidate_places: candidatePlaces,
            auto_assigned_stops: autoAssignedStops,
        };
    }

    /**
     * Manifesto 5.2.4: Sadece Premium üyelere açık toplu Geofence senkronizasyonu.
     * Ayrı bir memories tablosuna yazmaz; ziyaretleri doğrudan hedef rotaya (veya yeni bir PRIVATE_MEMORY rotasına) RouteStop olarak ekler.
     */
    async batchGeofenceSync(user: User, dto: BatchGeofenceSyncDto) {
        let targetRoute: Route | null = null;
        let currentStopCount = 0;

        if (dto.target_route_id) {
            targetRoute = await this.routeRepo.findOne({
                where: { id: dto.target_route_id, user_id: user.id },
            });
            if (!targetRoute) {
                throw new NotFoundException('Eklenecek hedef rota bulunamadı.');
            }
            currentStopCount = await this.stopRepo.count({
                where: { route_id: targetRoute.id },
            });
        } else {
            const todayLabel = new Date().toISOString().slice(0, 10);
            const createdRoute = this.routeRepo.create({
                user_id: user.id,
                title: dto.title ?? `Geofence Seyahat Anısı (${todayLabel})`,
                description:
                    'Akıllı Geofence ile otomatik oluşturulan seyahat anısı.',
                status: RouteStatus.PRIVATE_MEMORY,
                was_published: false,
                is_boosted: this.usersService.isPremiumActive(user),
            });
            targetRoute = await this.routeRepo.save(createdRoute);

            if (this.routeRequirementsRepo) {
                await this.routeRequirementsRepo.save(
                    this.routeRequirementsRepo.create({
                        route_id: targetRoute.id,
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
                    }),
                );
            }

            if (this.routeStatsRepo) {
                await this.routeStatsRepo.save(
                    this.routeStatsRepo.create({
                        route_id: targetRoute.id,
                        fork_count: 0,
                        swipe_right_count: 0,
                        swipe_left_count: 0,
                    }),
                );
            }
        }

        const appendedStops: RouteStop[] = [];

        for (const visit of dto.visits) {
            const stop = this.stopRepo.create({
                route_id: targetRoute.id,
                place_id: visit.place_id,
                order_index: currentStopCount++,
                day_number: visit.day_number ?? null,
                verification_type: VerificationType.GEO_VERIFIED,
                rating: null,
                comment: visit.comment ?? null,
                selected_vibes: [],
                selected_warnings: [],
                media_urls: visit.media_urls ?? [],
            });
            appendedStops.push(await this.stopRepo.save(stop));

            await this.gamificationService.recordPlaceVisitReward(
                user.id,
                visit.place_id,
                VerificationType.GEO_VERIFIED,
            );
        }

        return this.enrichmentService.getRouteDetails(targetRoute.id, user);
    }
}
