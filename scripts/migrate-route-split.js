'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');

function loadEnvFile(envPath) {
    if (!fs.existsSync(envPath)) {
        return;
    }

    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) {
            continue;
        }

        const eqIndex = line.indexOf('=');
        if (eqIndex === -1) {
            continue;
        }

        const key = line.slice(0, eqIndex).trim();
        let value = line.slice(eqIndex + 1).trim();

        if (
            (value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))
        ) {
            value = value.slice(1, -1);
        }

        if (key && !(key in process.env)) {
            process.env[key] = value;
        }
    }
}

const DROPPED_ROUTE_COLUMNS = [
    'departure_country_code',
    'departure_city',
    'adults_count',
    'children_count',
    'travelers_count',
    'accommodation_types',
    'transport_types',
    'is_budget_enabled',
    'currency',
    'estimated_min_budget',
    'estimated_min_budget_usd',
    'estimated_total_budget',
    'estimated_total_budget_usd',
    'budget_breakdown',
    'fork_count',
    'swipe_right_count',
    'swipe_left_count',
    'dismissed_place_ids',
    'selected_seasons',
    'added_country_currencies',
    'source_modes',
    'hemisphere',
];

const REQUIREMENT_COLUMN_SPECS = [
    {
        name: 'departure_country_code',
        fallbackExpr: 'NULL::varchar(10)',
        selectExpr: '"departure_country_code"',
    },
    {
        name: 'departure_city',
        fallbackExpr: 'NULL::varchar(120)',
        selectExpr: '"departure_city"',
    },
    {
        name: 'adults_count',
        fallbackExpr: '1',
        selectExpr: 'COALESCE("adults_count", 1)',
    },
    {
        name: 'children_count',
        fallbackExpr: '0',
        selectExpr: 'COALESCE("children_count", 0)',
    },
    {
        name: 'travelers_count',
        fallbackExpr: '1',
        selectExpr: 'COALESCE("travelers_count", 1)',
    },
    {
        name: 'accommodation_types',
        fallbackExpr: "'[]'::jsonb",
        selectExpr: 'COALESCE("accommodation_types", \'[]\'::jsonb)',
    },
    {
        name: 'transport_types',
        fallbackExpr: "'[]'::jsonb",
        selectExpr: 'COALESCE("transport_types", \'[]\'::jsonb)',
    },
    {
        name: 'is_budget_enabled',
        fallbackExpr: 'true',
        selectExpr: 'COALESCE("is_budget_enabled", true)',
    },
    {
        name: 'currency',
        fallbackExpr: "'TRY'",
        selectExpr: 'COALESCE("currency", \'TRY\')',
    },
    {
        name: 'estimated_min_budget',
        fallbackExpr: 'NULL::numeric(10,2)',
        selectExpr: '"estimated_min_budget"',
    },
    {
        name: 'estimated_min_budget_usd',
        fallbackExpr: 'NULL::numeric(10,2)',
        selectExpr: '"estimated_min_budget_usd"',
    },
    {
        name: 'estimated_total_budget',
        fallbackExpr: 'NULL::numeric(10,2)',
        selectExpr: '"estimated_total_budget"',
    },
    {
        name: 'estimated_total_budget_usd',
        fallbackExpr: 'NULL::numeric(10,2)',
        selectExpr: '"estimated_total_budget_usd"',
    },
    {
        name: 'budget_breakdown',
        fallbackExpr: "'{}'::jsonb",
        selectExpr: 'COALESCE("budget_breakdown", \'{}\'::jsonb)',
    },
];

const STATS_COLUMN_SPECS = [
    {
        name: 'fork_count',
        fallbackExpr: '0',
        selectExpr: 'COALESCE("fork_count", 0)',
    },
    {
        name: 'swipe_right_count',
        fallbackExpr: '0',
        selectExpr: 'COALESCE("swipe_right_count", 0)',
    },
    {
        name: 'swipe_left_count',
        fallbackExpr: '0',
        selectExpr: 'COALESCE("swipe_left_count", 0)',
    },
];

async function getRowCounts(client) {
    const res = await client.query(`
        SELECT
            (SELECT COUNT(*)::int FROM "routes") AS routes,
            (SELECT COUNT(*)::int FROM "route_requirements") AS route_requirements,
            (SELECT COUNT(*)::int FROM "route_stats") AS route_stats;
    `);
    return res.rows[0];
}

async function getColumnCounts(client) {
    const res = await client.query(`
        SELECT table_name, COUNT(*)::int AS column_count
        FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name IN ('routes', 'route_requirements', 'route_stats')
        GROUP BY table_name;
    `);

    const counts = {
        routes: 0,
        route_requirements: 0,
        route_stats: 0,
    };
    for (const row of res.rows) {
        counts[row.table_name] = row.column_count;
    }
    return counts;
}

async function main() {
    loadEnvFile(path.resolve(__dirname, '..', '.env'));

    const client = new Client({
        host: process.env.DB_HOST ?? 'localhost',
        port: parseInt(process.env.DB_PORT ?? '5432', 10),
        user: process.env.DB_USERNAME ?? 'beenhere',
        password: process.env.DB_PASSWORD ?? 'beenhere_secret',
        database: process.env.DB_NAME ?? 'been_here_db',
    });

    await client.connect();

    try {
        await client.query('BEGIN');

        await client.query(`
            CREATE TABLE IF NOT EXISTS "route_requirements" (
                "route_id" uuid PRIMARY KEY REFERENCES "routes"("id") ON DELETE CASCADE,
                "departure_country_code" varchar(10) NULL,
                "departure_city" varchar(120) NULL,
                "adults_count" integer NOT NULL DEFAULT 1,
                "children_count" integer NOT NULL DEFAULT 0,
                "travelers_count" integer NOT NULL DEFAULT 1,
                "accommodation_types" jsonb NOT NULL DEFAULT '[]'::jsonb,
                "transport_types" jsonb NOT NULL DEFAULT '[]'::jsonb,
                "is_budget_enabled" boolean NOT NULL DEFAULT true,
                "currency" varchar(3) NOT NULL DEFAULT 'TRY',
                "estimated_min_budget" numeric(10,2) NULL,
                "estimated_min_budget_usd" numeric(10,2) NULL,
                "estimated_total_budget" numeric(10,2) NULL,
                "estimated_total_budget_usd" numeric(10,2) NULL,
                "budget_breakdown" jsonb NOT NULL DEFAULT '{}'::jsonb
            );
        `);

        await client.query(`
            CREATE INDEX IF NOT EXISTS "IDX_route_requirements_estimated_total_budget_usd"
            ON "route_requirements" ("estimated_total_budget_usd");
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS "route_stats" (
                "route_id" uuid PRIMARY KEY REFERENCES "routes"("id") ON DELETE CASCADE,
                "fork_count" integer NOT NULL DEFAULT 0,
                "swipe_right_count" integer NOT NULL DEFAULT 0,
                "swipe_left_count" integer NOT NULL DEFAULT 0
            );
        `);

        await client.query(`
            CREATE INDEX IF NOT EXISTS "IDX_route_stats_fork_count"
            ON "route_stats" ("fork_count");
        `);

        const routesColsRes = await client.query(`
            SELECT column_name
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'routes';
        `);
        const existingRouteColumns = new Set(
            routesColsRes.rows.map((row) => row.column_name),
        );

        const hasAnyReqLegacyColumn = REQUIREMENT_COLUMN_SPECS.some((spec) =>
            existingRouteColumns.has(spec.name),
        );
        if (hasAnyReqLegacyColumn) {
            const targetCols = REQUIREMENT_COLUMN_SPECS.map(
                (spec) => `"${spec.name}"`,
            ).join(', ');
            const selectCols = REQUIREMENT_COLUMN_SPECS.map((spec) =>
                existingRouteColumns.has(spec.name)
                    ? spec.selectExpr
                    : spec.fallbackExpr,
            ).join(', ');

            await client.query(`
                INSERT INTO "route_requirements" ("route_id", ${targetCols})
                SELECT "id", ${selectCols}
                FROM "routes"
                ON CONFLICT ("route_id") DO NOTHING;
            `);
        }

        const hasAnyStatsLegacyColumn = STATS_COLUMN_SPECS.some((spec) =>
            existingRouteColumns.has(spec.name),
        );
        if (hasAnyStatsLegacyColumn) {
            const targetCols = STATS_COLUMN_SPECS.map(
                (spec) => `"${spec.name}"`,
            ).join(', ');
            const selectCols = STATS_COLUMN_SPECS.map((spec) =>
                existingRouteColumns.has(spec.name)
                    ? spec.selectExpr
                    : spec.fallbackExpr,
            ).join(', ');

            await client.query(`
                INSERT INTO "route_stats" ("route_id", ${targetCols})
                SELECT "id", ${selectCols}
                FROM "routes"
                ON CONFLICT ("route_id") DO NOTHING;
            `);
        }

        // Idempotent backfill for any routes rows still missing child rows
        await client.query(`
            INSERT INTO "route_requirements" ("route_id")
            SELECT "id" FROM "routes"
            ON CONFLICT ("route_id") DO NOTHING;
        `);
        await client.query(`
            INSERT INTO "route_stats" ("route_id")
            SELECT "id" FROM "routes"
            ON CONFLICT ("route_id") DO NOTHING;
        `);

        const txCounts = await getRowCounts(client);
        if (
            txCounts.routes !== txCounts.route_requirements ||
            txCounts.routes !== txCounts.route_stats
        ) {
            throw new Error(
                `Row count mismatch after backfill: routes=${txCounts.routes}, route_requirements=${txCounts.route_requirements}, route_stats=${txCounts.route_stats}`,
            );
        }

        const dropClauses = DROPPED_ROUTE_COLUMNS.map(
            (col) => `DROP COLUMN IF EXISTS "${col}"`,
        ).join(',\n                ');

        await client.query(`
            ALTER TABLE "routes"
                ${dropClauses};
        `);

        await client.query('COMMIT');

        const finalRowCounts = await getRowCounts(client);
        const finalColumnCounts = await getColumnCounts(client);

        console.log(
            JSON.stringify(
                {
                    status: 'ok',
                    rowCounts: finalRowCounts,
                    columnCounts: finalColumnCounts,
                },
                null,
                2,
            ),
        );
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error(
            'Route split migration failed (rolled back):',
            error instanceof Error ? error.stack || error.message : error,
        );
        process.exitCode = 1;
    } finally {
        await client.end();
    }
}

main();
