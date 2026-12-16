import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Place } from '../places/entities/place.entity';
import { OsmAdminBoundary } from './entities/osm-admin-boundary.entity';
import { OsmCommonsPhotoService } from './osm-commons-photo.service';
import { OSM_IMPORT_QUEUE } from './osm-import.constants';
import { OsmImportProcessor } from './osm-import.processor';
import { OsmImportScheduler } from './osm-import.scheduler';
import { OsmImportService } from './osm-import.service';
import { WikidataSitelinksService } from './wikidata-sitelinks.service';

/**
 * OpenStreetMap mekan aktarımı (Geofabrik → osmium → places). HTTP uç noktası
 * yoktur; haftalık BullMQ işiyle ya da `npm run osm:import -- TR` ile çalışır.
 */
@Module({
    imports: [
        TypeOrmModule.forFeature([Place, OsmAdminBoundary]),
        BullModule.registerQueue({ name: OSM_IMPORT_QUEUE }),
    ],
    providers: [
        OsmImportService,
        WikidataSitelinksService,
        OsmCommonsPhotoService,
        OsmImportProcessor,
        OsmImportScheduler,
    ],
    exports: [OsmImportService],
})
export class OsmImportModule {}
