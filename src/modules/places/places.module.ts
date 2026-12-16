import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GeographyModule } from '../geography/geography.module';
import { RouteStop } from '../routes/entities/route-stop.entity';
import { RouteStats } from '../routes/entities/route-stats.entity';
import { Route } from '../routes/entities/route.entity';
import { UsersModule } from '../users/users.module';
import { PlaceListItem } from './entities/place-list-item.entity';
import { PlaceList } from './entities/place-list.entity';
import { Place } from './entities/place.entity';
import { PlaceEnrichmentMapper } from './mappers/place-enrichment.mapper';
import { PlaceListsController } from './place-lists.controller';
import { PlacesController } from './places.controller';
import { PlacesService } from './places.service';
import { PlaceCandidatePolicy } from './policies/place-candidate.policy';
import { PlaceAiOverviewService } from './services/place-ai-overview.service';
import { LibreTranslateTranslationService } from './services/libretranslate-translation.service';
import { PlaceListsService } from './services/place-lists.service';
import { PlaceWikipediaSummaryService } from './services/place-wikipedia-summary.service';
import { PlaceRelationsService } from './services/place-relations.service';

@Module({
    imports: [
        TypeOrmModule.forFeature([
            Place,
            PlaceList,
            PlaceListItem,
            Route,
            RouteStop,
            RouteStats,
        ]),
        UsersModule,
        GeographyModule,
    ],
    controllers: [PlaceListsController, PlacesController],
    providers: [
        PlaceEnrichmentMapper,
        PlaceCandidatePolicy,
        PlaceRelationsService,
        PlaceListsService,
        PlaceWikipediaSummaryService,
        LibreTranslateTranslationService,
        PlaceAiOverviewService,
        PlacesService,
    ],
    exports: [PlacesService, PlaceEnrichmentMapper, TypeOrmModule],
})
export class PlacesModule {}
