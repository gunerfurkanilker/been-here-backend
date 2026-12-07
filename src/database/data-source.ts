import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DataSource, DataSourceOptions } from 'typeorm';
import { MIGRATIONS_TABLE_NAME, migrationsGlob } from './migrations-path';

/**
 * TypeORM CLI (migration:generate / run / revert / show) için bağımsız DataSource.
 * Nest uygulaması dışında çalıştığı için .env dosyasını kendisi yükler; ortamda
 * zaten tanımlı olan değişkenler ezilmez.
 */
const envPath = join(__dirname, '..', '..', '.env');
if (existsSync(envPath)) {
    process.loadEnvFile(envPath);
}

export const dataSourceOptions: DataSourceOptions = {
    type: 'postgres',
    host: process.env.DB_HOST ?? 'localhost',
    port: parseInt(process.env.DB_PORT ?? '5432', 10),
    username: process.env.DB_USERNAME ?? 'beenhere',
    password: process.env.DB_PASSWORD ?? 'beenhere_secret',
    database: process.env.DB_NAME ?? 'been_here_db',
    entities: [join(__dirname, '..', 'modules', '**', '*.entity.{ts,js}')],
    migrations: [migrationsGlob],
    migrationsTableName: MIGRATIONS_TABLE_NAME,
    synchronize: false,
    logging: (process.env.DB_LOGGING ?? 'false') === 'true',
};

export default new DataSource(dataSourceOptions);
