import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import {
    OSM_IMPORT_JOB,
    OSM_IMPORT_QUEUE,
    OSM_IMPORT_SCHEDULER_ID,
} from './osm-import.constants';

/**
 * `OSM_IMPORT_ENABLED=true` iken haftalık aktarımı BullMQ iş zamanlayıcısı
 * olarak kaydeder (birden fazla sunucuda da tek kayıt olur). Kapalıyken
 * önceden kaydedilmiş zamanlayıcıyı kaldırır.
 */
@Injectable()
export class OsmImportScheduler implements OnApplicationBootstrap {
    private readonly logger = new Logger(OsmImportScheduler.name);

    constructor(
        @InjectQueue(OSM_IMPORT_QUEUE) private readonly queue: Queue,
        private readonly configService: ConfigService,
    ) {}

    async onApplicationBootstrap(): Promise<void> {
        try {
            if (this.configService.get<boolean>('osmImport.enabled') !== true) {
                await this.queue.removeJobScheduler(OSM_IMPORT_SCHEDULER_ID);
                return;
            }
            const pattern =
                this.configService.get<string>('osmImport.cron') || '0 4 * * 1';
            const tz =
                this.configService.get<string>('osmImport.cronTimeZone') ||
                'Europe/Istanbul';
            await this.queue.upsertJobScheduler(
                OSM_IMPORT_SCHEDULER_ID,
                { pattern, tz },
                {
                    name: OSM_IMPORT_JOB,
                    data: {},
                    opts: { removeOnComplete: 20, removeOnFail: 20 },
                },
            );
            this.logger.log(
                `Haftalık OSM aktarımı planlandı: ${pattern} (${tz})`,
            );
        } catch (error) {
            this.logger.warn(
                `OSM aktarım zamanlayıcısı kurulamadı: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
    }
}
