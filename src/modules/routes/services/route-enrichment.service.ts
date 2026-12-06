import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { GLOBAL_RANK_LABELS, STAY_TYPE_LABELS_TR } from '../../../common/enums';
import { MediaService } from '../../media/media.service';
import { Place } from '../../places/entities/place.entity';
import { PlaceEnrichmentMapper } from '../../places/mappers/place-enrichment.mapper';
import { User } from '../../users/entities/user.entity';
import { RouteDocument } from '../entities/route-document.entity';
import { RouteQuestion } from '../entities/route-question.entity';
import { RouteStay } from '../entities/route-stay.entity';
import { RouteStop } from '../entities/route-stop.entity';
import { Route } from '../entities/route.entity';
import { RoutePlanningMapper } from '../mappers/route-planning.mapper';
import {
    RouteAuthorSummary,
    RouteDocumentWithDownloadUrl,
} from '../types/routes.types';

@Injectable()
export class RouteEnrichmentService {
    constructor(
        @InjectRepository(Route)
        private readonly routeRepo: Repository<Route>,
        @InjectRepository(RouteStop)
        private readonly stopRepo: Repository<RouteStop>,
        @InjectRepository(RouteStay)
        private readonly stayRepo: Repository<RouteStay>,
        @InjectRepository(Place)
        private readonly placeRepo: Repository<Place>,
        private readonly planningMapper: RoutePlanningMapper,
        @Optional()
        @InjectRepository(RouteQuestion)
        private readonly questionRepo?: Repository<RouteQuestion>,
        @Optional()
        @InjectRepository(User)
        private readonly userRepo?: Repository<User>,
        @Optional()
        @InjectRepository(RouteDocument)
        private readonly documentRepo?: Repository<RouteDocument>,
        @Optional()
        private readonly mediaService?: MediaService,
        @Optional()
        private readonly placeEnrichmentMapper?: PlaceEnrichmentMapper,
    ) {}

    /**
     * Kullanıcı ID listesi için yazar/soran profil özetlerini null-safe şekilde getirir.
     * Birim test mock'larında `routeRepo.manager` yoksa boş Map döner.
     */
    async resolveAuthorMap(
        userIds: string[],
    ): Promise<Map<string, RouteAuthorSummary>> {
        const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
        const authorMap = new Map<string, RouteAuthorSummary>();
        if (uniqueIds.length === 0) {
            return authorMap;
        }

        const userRepo =
            this.userRepo ?? this.routeRepo.manager?.getRepository(User);
        if (!userRepo || typeof userRepo.find !== 'function') {
            return authorMap;
        }

        const users = await userRepo.find({
            where: { id: In(uniqueIds) },
        });
        for (const u of users ?? []) {
            authorMap.set(u.id, {
                id: u.id,
                username: u.username,
                display_name: u.display_name ?? null,
                avatar_url: u.avatar_url ?? null,
                global_rank: u.global_rank,
                rank_label: GLOBAL_RANK_LABELS[u.global_rank] ?? u.global_rank,
            });
        }

        return authorMap;
    }

    async enrichQuestionsWithAsker(
        questions: RouteQuestion[],
        preloadedUserMap?: Map<string, RouteAuthorSummary>,
    ) {
        if (questions.length === 0) {
            return [];
        }

        const userMap =
            preloadedUserMap ??
            (await this.resolveAuthorMap(
                questions.map((q) => q.asker_user_id),
            ));

        return questions.map((q) => {
            const asker = userMap.get(q.asker_user_id);
            return {
                ...q,
                asker_username: asker?.username ?? null,
                asker_display_name: asker?.display_name ?? null,
            };
        });
    }

    async enrichRouteDocument(
        doc: RouteDocument,
    ): Promise<RouteDocumentWithDownloadUrl> {
        const downloadUrl = this.mediaService
            ? await this.mediaService.createPresignedDownloadUrl(
                  doc.storage_key,
              )
            : '';
        return {
            ...doc,
            download_url: downloadUrl,
        };
    }

    async getRouteDetails(routeId: string, requestingUser?: User | null) {
        const route = await this.routeRepo.findOne({ where: { id: routeId } });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }

        const stops =
            (await this.stopRepo.find({
                where: { route_id: routeId },
                order: { order_index: 'ASC' },
            })) ?? [];

        const stays =
            (await this.stayRepo.find({
                where: { route_id: routeId },
            })) ?? [];

        const rawQuestions = this.questionRepo
            ? ((await this.questionRepo.find({
                  where: { route_id: routeId },
                  order: { created_at: 'DESC' },
              })) ?? [])
            : [];

        const isOwner = Boolean(
            requestingUser && requestingUser.id === route.user_id,
        );
        let enrichedDocuments: RouteDocumentWithDownloadUrl[] | undefined;
        if (isOwner) {
            const rawDocs = this.documentRepo
                ? ((await this.documentRepo.find({
                      where: { route_id: route.id, user_id: route.user_id },
                      order: { created_at: 'DESC' },
                  })) ?? [])
                : [];
            enrichedDocuments = await Promise.all(
                rawDocs.map((doc) => this.enrichRouteDocument(doc)),
            );
        }

        const placeIds = Array.from(
            new Set([
                ...stops.map((s) => s.place_id),
                ...stays
                    .map((st) => st.place_id)
                    .filter((pid): pid is string => Boolean(pid)),
            ]),
        );
        const places =
            placeIds.length > 0
                ? ((await this.placeRepo.find({
                      where: { id: In(placeIds) },
                  })) ?? [])
                : [];
        const placeMap = new Map(places.map((p) => [p.id, p]));

        const userMap = await this.resolveAuthorMap([
            route.user_id,
            ...rawQuestions.map((q) => q.asker_user_id),
        ]);

        // Manifesto 5.1.5: Kapanmış mekanlar, kapalı çalışma günleri ve topluluk saha uyarıları birlikte döner
        const enrichedStops = stops.map((stop) => {
            const place = placeMap.get(stop.place_id) ?? null;
            const warningInfo = place
                ? (
                      this.placeEnrichmentMapper ?? new PlaceEnrichmentMapper()
                  ).buildPlaceWarnings(place)
                : {
                      is_closed: false,
                      status_warning: null,
                      opening_hours_warning: null,
                      community_warning_badges: [],
                      warnings: [],
                  };
            return {
                ...stop,
                place_name: place?.default_name ?? null,
                city: place?.city ?? null,
                ui_category: place?.ui_category ?? null,
                has_photos: (stop.media_urls?.length ?? 0) > 0,
                place,
                closed_badge: warningInfo.status_warning,
                ...warningInfo,
            };
        });

        const enrichedStays = stays.map((stay) => {
            const stayPlace = stay.place_id
                ? (placeMap.get(stay.place_id) ?? null)
                : null;
            const defaultStayLabel =
                STAY_TYPE_LABELS_TR[stay.stay_type] ?? stay.stay_type;
            const stayTypeLabel =
                stay.custom_stay_label?.trim() || defaultStayLabel;
            const regionOrHotelName =
                stay.hotel_name?.trim() ||
                stayPlace?.default_name ||
                stay.region_name?.trim() ||
                defaultStayLabel;

            return {
                ...stay,
                stay_type_label: stayTypeLabel,
                region_or_hotel_name: regionOrHotelName,
            };
        });

        const enrichedQuestions = await this.enrichQuestionsWithAsker(
            rawQuestions,
            userMap,
        );

        const baseDetails = {
            ...route,
            departure_country_code: route.departure_country_code ?? null,
            departure_city: route.departure_city ?? null,
            accommodation_types: Array.isArray(route.accommodation_types)
                ? route.accommodation_types
                : [],
            transport_types: Array.isArray(route.transport_types)
                ? route.transport_types
                : [],
            author: userMap.get(route.user_id) ?? null,
            continent: this.planningMapper.resolveRouteContinent(
                route.countries,
                route.continent,
            ),
            country_names: this.planningMapper.resolveRouteCountryNames(
                route.countries,
            ),
            date_range_text: this.planningMapper.formatDateRangeText(route),
            local_currency_symbol: this.planningMapper.resolveCurrencySymbol(
                route.currency,
            ),
            stops: enrichedStops,
            unassigned_stops: enrichedStops.filter(
                (s) => s.day_number === null,
            ),
            stays: enrichedStays,
            questions: enrichedQuestions,
        };

        const details: typeof baseDetails & {
            documents?: RouteDocumentWithDownloadUrl[];
        } = isOwner
            ? {
                  ...baseDetails,
                  documents: enrichedDocuments ?? [],
              }
            : baseDetails;

        return details;
    }
}
