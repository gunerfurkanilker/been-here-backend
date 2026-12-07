import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GamificationModule } from '../gamification/gamification.module';
import { GeographyModule } from '../geography/geography.module';
import { MediaModule } from '../media/media.module';
import { Place } from '../places/entities/place.entity';
import { PlacesModule } from '../places/places.module';
import { User } from '../users/entities/user.entity';
import { UsersModule } from '../users/users.module';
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
import { RoutesService } from './routes.service';
import { RouteDiscoveryDeckService } from './services/route-discovery-deck.service';
import { RouteDocumentsService } from './services/route-documents.service';
import { RouteEnrichmentService } from './services/route-enrichment.service';
import { RouteLifecycleService } from './services/route-lifecycle.service';
import { RouteLocationSyncService } from './services/route-location-sync.service';
import { RouteQaService } from './services/route-qa.service';
import { RouteStopsService } from './services/route-stops.service';

@Module({
    imports: [
        TypeOrmModule.forFeature([
            Route,
            RouteRequirements,
            RouteStats,
            RouteStop,
            RouteStay,
            RouteQuestion,
            RouteDocument,
            Place,
            User,
        ]),
        UsersModule,
        PlacesModule,
        GamificationModule,
        MediaModule,
        GeographyModule,
    ],
    controllers: [
        RouteDiscoveryController,
        RouteQaController,
        RouteDocumentsController,
        RouteStopsController,
        RoutesController,
    ],
    providers: [
        RoutePlanningMapper,
        RouteQuotaPolicy,
        RouteEnrichmentService,
        RouteDiscoveryDeckService,
        RouteStopsService,
        RouteLifecycleService,
        RouteDocumentsService,
        RouteQaService,
        RouteLocationSyncService,
        RoutesService,
    ],
    exports: [RoutesService, TypeOrmModule],
})
export class RoutesModule {}
