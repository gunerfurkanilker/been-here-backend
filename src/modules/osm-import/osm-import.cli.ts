import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../app.module';
import { OsmImportService } from './osm-import.service';

/**
 * OSM aktarımını elle çalıştırır (haftalık işi beklemeden):
 *   npm run osm:import -- TR
 *   npm run osm:import -- TR --file=/yol/turkey-latest.osm.pbf --skip-photos
 * Üretimde: npm run osm:import:prod -- TR
 */
async function main(): Promise<void> {
    const args = process.argv.slice(2);
    const fileArg = args.find((a) => a.startsWith('--file='));
    const skipPhotos = args.includes('--skip-photos');
    const countries = args.filter((a) => !a.startsWith('--'));

    const app = await NestFactory.createApplicationContext(AppModule, {
        logger: ['log', 'warn', 'error'],
    });
    try {
        const service = app.get(OsmImportService);
        const targets =
            countries.length > 0 ? countries : service.getConfiguredCountries();
        for (const country of targets) {
            const result = await service.runImport(country, {
                inputFile: fileArg?.slice('--file='.length),
                skipPhotos,
            });
            console.log(JSON.stringify(result, null, 2));
        }
    } finally {
        await app.close();
    }
}

main().catch((error: unknown) => {
    new Logger('OsmImportCli').error(
        error instanceof Error ? (error.stack ?? error.message) : String(error),
    );
    process.exit(1);
});
