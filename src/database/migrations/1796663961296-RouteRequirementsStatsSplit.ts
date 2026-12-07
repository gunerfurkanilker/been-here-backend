import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `routes` tablosundaki gereksinim/bütçe ve istatistik kolonlarını `route_requirements` ve
 * `route_stats` tablolarına taşır (eski scripts/migrate-route-split.js betiğinin migration hali).
 *
 * İdempotenttir:
 * - InitialSchema ile sıfırdan kurulan veritabanında tablolar zaten vardır, eski kolon yoktur;
 *   yalnızca eksik alt satırları tamamlar.
 * - Ayrımdan önceki bir veritabanında tabloları oluşturur, veriyi taşır ve eski kolonları siler.
 * - Eski betikle ayrılmış bir veritabanında kısıt/indeks adlarını TypeORM'un beklediği adlara çevirir.
 */

const REQUIREMENT_COLUMNS: Array<[name: string, selectExpr: string]> = [
    ['departure_country_code', '"departure_country_code"'],
    ['departure_city', '"departure_city"'],
    ['adults_count', 'COALESCE("adults_count", 1)'],
    ['children_count', 'COALESCE("children_count", 0)'],
    ['travelers_count', 'COALESCE("travelers_count", 1)'],
    ['accommodation_types', `COALESCE("accommodation_types", '[]'::jsonb)`],
    ['transport_types', `COALESCE("transport_types", '[]'::jsonb)`],
    ['is_budget_enabled', 'COALESCE("is_budget_enabled", true)'],
    ['currency', `COALESCE("currency", 'TRY')`],
    ['estimated_min_budget', '"estimated_min_budget"'],
    ['estimated_min_budget_usd', '"estimated_min_budget_usd"'],
    ['estimated_total_budget', '"estimated_total_budget"'],
    ['estimated_total_budget_usd', '"estimated_total_budget_usd"'],
    ['budget_breakdown', `COALESCE("budget_breakdown", '{}'::jsonb)`],
];

const STATS_COLUMNS: Array<[name: string, selectExpr: string]> = [
    ['fork_count', 'COALESCE("fork_count", 0)'],
    ['swipe_right_count', 'COALESCE("swipe_right_count", 0)'],
    ['swipe_left_count', 'COALESCE("swipe_left_count", 0)'],
];

// Ayrımdan sonra `routes` üzerinde artık bulunmaması gereken kolonlar
const DROPPED_ROUTE_COLUMNS = [
    ...REQUIREMENT_COLUMNS.map(([name]) => name),
    ...STATS_COLUMNS.map(([name]) => name),
    'dismissed_place_ids',
    'selected_seasons',
    'added_country_currencies',
    'source_modes',
    'hemisphere',
];

// TypeORM'un ürettiği adlar (InitialSchema ile aynı)
const REQ = {
    pk: 'PK_6409ed61bb0b891850eb9ab57e8',
    fk: 'FK_6409ed61bb0b891850eb9ab57e8',
    idx: 'IDX_e2efaf8726966f1d1cf7c6b723',
    legacyPk: 'route_requirements_pkey',
    legacyFk: 'route_requirements_route_id_fkey',
    legacyIdx: 'IDX_route_requirements_estimated_total_budget_usd',
};
const STATS = {
    pk: 'PK_994c7fb647edb2ed3856a66a507',
    fk: 'FK_994c7fb647edb2ed3856a66a507',
    idx: 'IDX_95b51016e706ca7d8b87ccb060',
    legacyPk: 'route_stats_pkey',
    legacyFk: 'route_stats_route_id_fkey',
    legacyIdx: 'IDX_route_stats_fork_count',
};

export class RouteRequirementsStatsSplit1796663961296 implements MigrationInterface {
    name = 'RouteRequirementsStatsSplit1796663961296';

    public async up(queryRunner: QueryRunner): Promise<void> {
        if (!(await this.tableExists(queryRunner, 'routes'))) {
            return;
        }

        if (!(await this.tableExists(queryRunner, 'route_requirements'))) {
            await queryRunner.query(
                `CREATE TABLE "route_requirements" ("route_id" uuid NOT NULL, "departure_country_code" character varying(10), "departure_city" character varying(120), "adults_count" integer NOT NULL DEFAULT '1', "children_count" integer NOT NULL DEFAULT '0', "travelers_count" integer NOT NULL DEFAULT '1', "accommodation_types" jsonb NOT NULL DEFAULT '[]', "transport_types" jsonb NOT NULL DEFAULT '[]', "is_budget_enabled" boolean NOT NULL DEFAULT true, "currency" character varying(3) NOT NULL DEFAULT 'TRY', "estimated_min_budget" numeric(10,2), "estimated_min_budget_usd" numeric(10,2), "estimated_total_budget" numeric(10,2), "estimated_total_budget_usd" numeric(10,2), "budget_breakdown" jsonb NOT NULL DEFAULT '{}', CONSTRAINT "${REQ.pk}" PRIMARY KEY ("route_id"))`,
            );
            await queryRunner.query(
                `CREATE INDEX "${REQ.idx}" ON "route_requirements" ("estimated_total_budget_usd")`,
            );
            await queryRunner.query(
                `ALTER TABLE "route_requirements" ADD CONSTRAINT "${REQ.fk}" FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
            );
        } else {
            await this.normalizeLegacyNames(
                queryRunner,
                'route_requirements',
                REQ,
            );
        }

        if (!(await this.tableExists(queryRunner, 'route_stats'))) {
            await queryRunner.query(
                `CREATE TABLE "route_stats" ("route_id" uuid NOT NULL, "fork_count" integer NOT NULL DEFAULT '0', "swipe_right_count" integer NOT NULL DEFAULT '0', "swipe_left_count" integer NOT NULL DEFAULT '0', CONSTRAINT "${STATS.pk}" PRIMARY KEY ("route_id"))`,
            );
            await queryRunner.query(
                `CREATE INDEX "${STATS.idx}" ON "route_stats" ("fork_count")`,
            );
            await queryRunner.query(
                `ALTER TABLE "route_stats" ADD CONSTRAINT "${STATS.fk}" FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
            );
        } else {
            await this.normalizeLegacyNames(queryRunner, 'route_stats', STATS);
        }

        const routeColumns = await this.columnNames(queryRunner, 'routes');
        await this.copyLegacyColumns(
            queryRunner,
            'route_requirements',
            REQUIREMENT_COLUMNS,
            routeColumns,
        );
        await this.copyLegacyColumns(
            queryRunner,
            'route_stats',
            STATS_COLUMNS,
            routeColumns,
        );

        // Alt satırı eksik kalan rotalar için varsayılan satırlar
        await queryRunner.query(
            `INSERT INTO "route_requirements" ("route_id") SELECT "id" FROM "routes" ON CONFLICT ("route_id") DO NOTHING`,
        );
        await queryRunner.query(
            `INSERT INTO "route_stats" ("route_id") SELECT "id" FROM "routes" ON CONFLICT ("route_id") DO NOTHING`,
        );

        const [counts] = (await queryRunner.query(`
            SELECT
                (SELECT COUNT(*)::int FROM "routes") AS routes,
                (SELECT COUNT(*)::int FROM "route_requirements") AS route_requirements,
                (SELECT COUNT(*)::int FROM "route_stats") AS route_stats
        `)) as Array<{
            routes: number;
            route_requirements: number;
            route_stats: number;
        }>;
        if (
            counts.routes !== counts.route_requirements ||
            counts.routes !== counts.route_stats
        ) {
            throw new Error(
                `Route split row count mismatch: routes=${counts.routes}, route_requirements=${counts.route_requirements}, route_stats=${counts.route_stats}`,
            );
        }

        const toDrop = DROPPED_ROUTE_COLUMNS.filter((col) =>
            routeColumns.has(col),
        );
        if (toDrop.length > 0) {
            await queryRunner.query(
                `ALTER TABLE "routes" ${toDrop
                    .map((col) => `DROP COLUMN "${col}"`)
                    .join(', ')}`,
            );
        }
    }

    public async down(): Promise<void> {
        // Veri taşıyan tek yönlü bir dönüşüm; geri alma InitialSchema'nın down'ı ile yapılır.
    }

    private async tableExists(
        queryRunner: QueryRunner,
        table: string,
    ): Promise<boolean> {
        const rows = (await queryRunner.query(
            `SELECT to_regclass(quote_ident(current_schema()) || '.' || quote_ident($1)) IS NOT NULL AS "exists"`,
            [table],
        )) as Array<{ exists: boolean }>;
        return rows[0]?.exists === true;
    }

    private async columnNames(
        queryRunner: QueryRunner,
        table: string,
    ): Promise<Set<string>> {
        const rows = (await queryRunner.query(
            `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`,
            [table],
        )) as Array<{ column_name: string }>;
        return new Set(rows.map((row) => row.column_name));
    }

    private async copyLegacyColumns(
        queryRunner: QueryRunner,
        target: string,
        columns: Array<[string, string]>,
        routeColumns: Set<string>,
    ): Promise<void> {
        const present = columns.filter(([name]) => routeColumns.has(name));
        if (present.length === 0) {
            return;
        }
        const targetCols = present.map(([name]) => `"${name}"`).join(', ');
        const selectCols = present.map(([, expr]) => expr).join(', ');
        await queryRunner.query(
            `INSERT INTO "${target}" ("route_id", ${targetCols}) SELECT "id", ${selectCols} FROM "routes" ON CONFLICT ("route_id") DO NOTHING`,
        );
    }

    /** Eski betiğin Postgres'e bıraktığı otomatik adları TypeORM adlarına çevirir. */
    private async normalizeLegacyNames(
        queryRunner: QueryRunner,
        table: string,
        names: typeof REQ,
    ): Promise<void> {
        const constraints = (await queryRunner.query(
            `SELECT conname FROM pg_constraint WHERE conrelid = (quote_ident(current_schema()) || '.' || quote_ident($1))::regclass`,
            [table],
        )) as Array<{ conname: string }>;
        const existing = new Set(constraints.map((c) => c.conname));
        if (existing.has(names.legacyPk) && !existing.has(names.pk)) {
            await queryRunner.query(
                `ALTER TABLE "${table}" RENAME CONSTRAINT "${names.legacyPk}" TO "${names.pk}"`,
            );
        }
        if (existing.has(names.legacyFk) && !existing.has(names.fk)) {
            await queryRunner.query(
                `ALTER TABLE "${table}" RENAME CONSTRAINT "${names.legacyFk}" TO "${names.fk}"`,
            );
        }
        if (await this.tableExists(queryRunner, names.legacyIdx)) {
            await queryRunner.query(
                `ALTER INDEX "${names.legacyIdx}" RENAME TO "${names.idx}"`,
            );
        }
    }
}
