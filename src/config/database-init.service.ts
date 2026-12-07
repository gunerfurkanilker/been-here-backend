import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class DatabaseInitService implements OnModuleInit {
    private readonly logger = new Logger(DatabaseInitService.name);

    constructor(private readonly dataSource: DataSource) {}

    async onModuleInit(): Promise<void> {
        if (!this.dataSource.isInitialized) {
            return;
        }

        try {
            // 1. Coğrafi sorgular için PostGIS, yazım hataları için pg_trgm ve aksanlar için unaccent eklentileri
            await this.dataSource.query(
                'CREATE EXTENSION IF NOT EXISTS postgis;',
            );
            await this.dataSource.query(
                'CREATE EXTENSION IF NOT EXISTS pg_trgm;',
            );
            await this.dataSource.query(
                'CREATE EXTENSION IF NOT EXISTS unaccent;',
            );

            // 2. Türkçe (İ, ı, ş, ğ, ç, ö, ü) ve uluslararası aksanları normalize eden IMMUTABLE yardımcı fonksiyon
            await this.dataSource.query(`
                CREATE OR REPLACE FUNCTION normalize_search_text(input_text text)
                RETURNS text
                LANGUAGE sql
                IMMUTABLE
                AS $$
                    SELECT lower(
                        unaccent(
                            translate(
                                COALESCE(input_text, ''),
                                'İIıŞşĞğÜüÖöÇç',
                                'iiissgguuoocc'
                            )
                        )
                    );
                $$;
            `);

            // 3. Çoklu dil JSONB GIN indeksi ve Trigram (Fuzzy Search) GIN indeksi
            await this.ensureIndex(
                'CREATE INDEX IF NOT EXISTS "IDX_PLACE_NAME_TRANSLATIONS" ON "places" USING GIN ("name_translations");',
            );
            await this.ensureIndex(
                'CREATE INDEX IF NOT EXISTS "IDX_PLACE_DEFAULT_NAME_TRGM" ON "places" USING GIN (normalize_search_text("default_name") gin_trgm_ops);',
            );

            // 4. Coğrafya tabloları (geo_continents, geo_regions, geo_countries, geo_cities, geo_districts) GIN & Trigram indeksleri
            const geoTables = [
                'geo_continents',
                'geo_regions',
                'geo_countries',
                'geo_cities',
            ];
            for (const table of geoTables) {
                await this.ensureIndex(
                    `CREATE INDEX IF NOT EXISTS "IDX_${table.toUpperCase()}_NAME_TRANSLATIONS" ON "${table}" USING GIN ("name_translations");`,
                );
                await this.ensureIndex(
                    `CREATE INDEX IF NOT EXISTS "IDX_${table.toUpperCase()}_DEFAULT_NAME_TRGM" ON "${table}" USING GIN (normalize_search_text("default_name") gin_trgm_ops);`,
                );
            }
            await this.ensureIndex(
                'CREATE INDEX IF NOT EXISTS "IDX_GEO_DISTRICT_NAME_TRANSLATIONS" ON "geo_districts" USING GIN ("name_translations");',
            );
            await this.ensureIndex(
                'CREATE INDEX IF NOT EXISTS "IDX_GEO_DISTRICT_DEFAULT_NAME_TRGM" ON "geo_districts" USING GIN (normalize_search_text("default_name") gin_trgm_ops);',
            );

            // 5. Split tablolar (route_requirements, route_stats) için eksik satırların idempotent backfill işlemi
            await this.ensureRouteChildRowsBackfill();

            this.logger.log(
                'PostGIS, pg_trgm, unaccent extensions and GIN/Trigram indexes verified.',
            );
        } catch (error) {
            this.logger.warn(
                `Could not verify database extensions/indexes on startup: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
        }
    }

    private async ensureRouteChildRowsBackfill(): Promise<void> {
        try {
            const tablesResult: Array<{ table_name: string }> = await this
                .dataSource.query(`
                    SELECT table_name
                    FROM information_schema.tables
                    WHERE table_schema = current_schema()
                      AND table_name IN ('routes', 'route_requirements', 'route_stats');
                `);

            const existingTables = new Set(
                tablesResult.map((row) => row.table_name),
            );
            if (!existingTables.has('routes')) {
                return;
            }

            if (existingTables.has('route_requirements')) {
                await this.dataSource.query(
                    'INSERT INTO "route_requirements" ("route_id") SELECT "id" FROM "routes" ON CONFLICT ("route_id") DO NOTHING;',
                );
            }

            if (existingTables.has('route_stats')) {
                await this.dataSource.query(
                    'INSERT INTO "route_stats" ("route_id") SELECT "id" FROM "routes" ON CONFLICT ("route_id") DO NOTHING;',
                );
            }
        } catch (error) {
            this.logger.warn(
                `Route child tables backfill skipped: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
        }
    }

    private async ensureIndex(sql: string): Promise<void> {
        try {
            await this.dataSource.query(sql);
        } catch (error) {
            this.logger.warn(
                `Index creation skipped (${sql}): ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
        }
    }
}
