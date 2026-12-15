import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { OSM_IMPORT_QUEUE } from './osm-import.constants';
import { OsmImportResult, OsmImportService } from './osm-import.service';

export interface OsmImportJobData {
    /** Boşsa yapılandırılmış tüm ülkeler (OSM_IMPORT_COUNTRIES). */
    countries?: string[];
}

/** Haftalık OSM aktarımı: ülkeler sırayla, tek tek işlenir. */
@Processor(OSM_IMPORT_QUEUE, { concurrency: 1, lockDuration: 10 * 60 * 1000 })
export class OsmImportProcessor extends WorkerHost {
    private readonly logger = new Logger(OsmImportProcessor.name);

    constructor(private readonly osmImportService: OsmImportService) {
        super();
    }

    async process(job: Job<OsmImportJobData>): Promise<OsmImportResult[]> {
        const countries =
            job.data?.countries && job.data.countries.length > 0
                ? job.data.countries
                : this.osmImportService.getConfiguredCountries();
        const results: OsmImportResult[] = [];
        for (const country of countries) {
            this.logger.log(`OSM aktarımı başlıyor: ${country}`);
            results.push(await this.osmImportService.runImport(country));
        }
        return results;
    }
}
