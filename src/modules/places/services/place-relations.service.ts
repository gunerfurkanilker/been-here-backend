import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { RouteStatus } from '../../../common/enums';
import { Route } from '../../routes/entities/route.entity';
import { RouteStats } from '../../routes/entities/route-stats.entity';
import { RouteStop } from '../../routes/entities/route-stop.entity';
import { User } from '../../users/entities/user.entity';
import { PlaceRelatedRoutesQueryDto } from '../dto/places.dto';
import { Place } from '../entities/place.entity';

@Injectable()
export class PlaceRelationsService {
    constructor(
        @InjectRepository(Place)
        private readonly placeRepo: Repository<Place>,
        private readonly configService: ConfigService,
        @Optional()
        @InjectRepository(Route)
        private readonly routeRepo?: Repository<Route>,
        @Optional()
        @InjectRepository(RouteStop)
        private readonly routeStopRepo?: Repository<RouteStop>,
    ) {}

    /**
     * Verilen mekanların durak olarak geçtiği yayınlanmış (PUBLISHED) rota ID'lerini gruplar.
     */
    public async getRelatedPublishedRouteIdsMap(
        placeIds: string[],
    ): Promise<Map<string, string[]>> {
        const result = new Map<string, string[]>();
        const uniquePlaceIds = Array.from(
            new Set(placeIds.filter((id): id is string => Boolean(id))),
        );
        if (
            uniquePlaceIds.length === 0 ||
            !this.routeStopRepo ||
            !this.routeRepo ||
            typeof this.routeStopRepo.find !== 'function' ||
            typeof this.routeRepo.find !== 'function'
        ) {
            return result;
        }

        const stops = await this.routeStopRepo.find({
            where: { place_id: In(uniquePlaceIds) },
        });
        if (!Array.isArray(stops) || stops.length === 0) {
            return result;
        }

        const candidateRouteIds = Array.from(
            new Set(
                stops
                    .map((s) => s.route_id)
                    .filter((id): id is string => Boolean(id)),
            ),
        );
        if (candidateRouteIds.length === 0) {
            return result;
        }

        const publishedRoutes = await this.routeRepo.find({
            where: {
                id: In(candidateRouteIds),
                status: RouteStatus.PUBLISHED,
            },
        });
        const publishedRouteIdSet = new Set(
            (Array.isArray(publishedRoutes) ? publishedRoutes : [])
                .filter((r) => r.status === RouteStatus.PUBLISHED)
                .map((r) => r.id),
        );

        for (const stop of stops) {
            if (!publishedRouteIdSet.has(stop.route_id)) {
                continue;
            }
            const existing = result.get(stop.place_id) ?? [];
            if (!existing.includes(stop.route_id)) {
                existing.push(stop.route_id);
            }
            result.set(stop.place_id, existing);
        }

        return result;
    }

    public async getUserRouteStopPlaceIds(userId: string): Promise<string[]> {
        if (!userId || !this.routeRepo || !this.routeStopRepo) {
            return [];
        }

        const userRoutes = await this.routeRepo.find({
            where: { user_id: userId },
            take: 20,
        });
        const routeIds = userRoutes.map((r) => r.id);
        if (routeIds.length === 0) {
            return [];
        }

        const userStops = await this.routeStopRepo.find({
            where: { route_id: In(routeIds) },
            take: 100,
        });

        return Array.from(
            new Set(
                userStops
                    .map((st) => st.place_id)
                    .filter((id): id is string => Boolean(id)),
            ),
        );
    }

    /**
     * Mekan kartındaki sekme veya çekmecede gösterilecek olan "Bu Mekanın İlintili Olduğu Rotalar" (PUBLISHED).
     */
    public async getPlaceRelatedRoutes(
        placeId: string,
        query: PlaceRelatedRoutesQueryDto,
    ) {
        const place = await this.placeRepo.findOne({ where: { id: placeId } });
        if (!place) {
            throw new NotFoundException('Mekan bulunamadı.');
        }

        if (!this.routeRepo || !this.routeStopRepo) {
            return {
                place_id: placeId,
                items: [],
                count: 0,
            };
        }

        const page = query.page ?? 1;
        const limit = query.limit ?? 10;
        const offset = (page - 1) * limit;
        const shadowbanThreshold = this.configService.get<number>(
            'quotas.trustScoreShadowbanThreshold',
            50,
        );

        const matchingStops = await this.routeStopRepo.find({
            where: { place_id: placeId },
        });
        const candidateRouteIds = Array.from(
            new Set(matchingStops.map((s) => s.route_id)),
        );

        if (candidateRouteIds.length === 0) {
            return {
                place_id: placeId,
                page,
                limit,
                has_more: false,
                items: [],
                count: 0,
            };
        }

        const qb = this.routeRepo
            .createQueryBuilder('route')
            .innerJoin(User, 'creator', 'creator.id = route.user_id')
            .leftJoin(
                RouteStats,
                'route_stats',
                'route_stats.route_id = route.id',
            )
            .addSelect([
                'route_stats.fork_count',
                'route_stats.swipe_right_count',
            ])
            .where('route.id IN (:...candidateRouteIds)', { candidateRouteIds })
            .andWhere('route.status = :status', {
                status: RouteStatus.PUBLISHED,
            })
            .andWhere('creator.trust_score >= :shadowbanThreshold', {
                shadowbanThreshold,
            })
            .orderBy('route.is_boosted', 'DESC')
            .addOrderBy('route_stats.fork_count', 'DESC', 'NULLS LAST')
            .addOrderBy('route_stats.swipe_right_count', 'DESC', 'NULLS LAST')
            .addOrderBy('route.created_at', 'DESC')
            .skip(offset)
            .take(limit);

        const routes = await qb.getMany();

        const enrichedRoutes = await Promise.all(
            routes.map(async (r) => {
                const stops = await this.routeStopRepo!.find({
                    where: { route_id: r.id },
                    order: { order_index: 'ASC' },
                });
                const topPlaceIds = stops.slice(0, 7).map((s) => s.place_id);
                const places =
                    topPlaceIds.length > 0
                        ? await this.placeRepo.find({
                              where: { id: In(topPlaceIds) },
                          })
                        : [];
                const placeNameMap = new Map(
                    places.map((p) => [p.id, p.default_name]),
                );
                const previewPlaceNames = topPlaceIds
                    .map((pid) => placeNameMap.get(pid))
                    .filter((name): name is string => Boolean(name));

                return {
                    ...r,
                    preview_place_names: previewPlaceNames,
                    total_stops_count: stops.length,
                };
            }),
        );

        return {
            place_id: placeId,
            page,
            limit,
            has_more: enrichedRoutes.length === limit,
            items: enrichedRoutes,
            count: enrichedRoutes.length,
        };
    }
}
