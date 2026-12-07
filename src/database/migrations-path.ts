import { join } from 'node:path';

// ts-node / jest altında .ts, derlenmiş dist altında .js dosyaları yüklenir
// (dist'teki .d.ts dosyalarının migration sanılmaması için uzantı ayrı seçilir).
const ext = __filename.endsWith('.ts') ? 'ts' : 'js';

export const migrationsGlob = join(__dirname, 'migrations', `*.${ext}`);
export const MIGRATIONS_TABLE_NAME = 'typeorm_migrations';
