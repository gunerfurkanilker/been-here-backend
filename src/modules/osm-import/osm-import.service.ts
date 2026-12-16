import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { DataSource } from 'typeorm';
import {
    buildOsmiumTagFilterExpressions,
    classifyOsmPlace,
    resolveOsmName,
} from '../../common/constants/osm-place-categories.constants';
import {
    OsmImportCountry,
    resolveOsmImportCountry,
} from './osm-import.countries';
import {
    parseOsmOpeningHours,
    resolveUtcOffsetMinutes,
} from './osm-opening-hours.parser';
import { OsmCommonsPhotoService } from './osm-commons-photo.service';
import { WikidataSitelinksService } from './wikidata-sitelinks.service';

/** Bir aktarım koşusunun özeti (log ve CLI çıktısı için). */
export interface OsmImportResult {
    country_code: string;
    started_at: string;
    finished_at: string;
    downloaded: boolean;
    boundaries: number;
    features_read: number;
    places_upserted: number;
    places_skipped: number;
    /** Wikidata'lı ama sitelink eşiğini geçemeyenler (places_skipped içinde) */
    places_below_sitelinks: number;
    /** Görülmeyen ve hiçbir rota/listede geçmeyen, silinen OSM mekanları */
    places_deleted: number;
    /** Görülmeyen ama rota/listede geçtiği için kapalıya çekilenler */
    places_deactivated: number;
    cleanup_skipped: boolean;
    photos_added: number;
}

interface GeoJsonFeature {
    type: 'Feature';
    geometry: { type: string; coordinates: unknown } | null;
    properties: Record<string, unknown>;
}

/** Upsert edilecek tek mekan satırı (SQL'e jsonb dizisi olarak gider). */
interface OsmPlaceRow {
    osm_type: string;
    osm_id: string;
    name: string;
    name_translations: Record<string, string>;
    tags: Record<string, string>;
    wikidata_id: string;
    /** Türün sitelink eşiği; satır yazılmadan önce Wikidata sayısıyla karşılaştırılır. */
    min_sitelinks: number;
    /** Wikidata'dan çekilen sitelink sayısı (popülerlik). */
    sitelinks?: number;
    deck_categories: string[];
    ui_category: string;
    category_label: string;
    duration: number;
    opening_hours: Record<string, unknown> | null;
    geometry: string;
}

/** GeoJSONSeq satırlarının başındaki RS (0x1E) karakteri. */
const RECORD_SEPARATOR = String.fromCharCode(0x1e);
const UPSERT_BATCH_SIZE = 500;
const BOUNDARY_BATCH_SIZE = 20;
/** Dosyadaki eleman sayısı aktif mekanların bu oranından azsa (bozuk dosya) temizlik atlanır. */
const MIN_SEEN_RATIO_FOR_CLEANUP = 0.5;

/**
 * OpenStreetMap mekan aktarımı:
 * 1. Geofabrik ülke dosyasını indir (değişmediyse 304 ile atla).
 * 2. `osmium tags-filter` ile yalnızca seçili mekan türlerini ve idari sınırları süz.
 * 3. `osmium export` ile GeoJSONSeq'e çevir.
 * 4. İdari sınırları `osm_admin_boundaries` tablosuna yükle (ülke bazında yenile).
 * 5. Wikidata'lı mekanların sitelink sayısını çek, tür eşiğini geçenleri `places` tablosuna `osm_type + osm_id` anahtarıyla upsert et;
 *    il/ilçe PostGIS ile sınırlardan, ad kendi coğrafya tablolarımızdan eşlenir.
 * 6. Bu koşuda görülmeyen OSM mekanlarını sil; rota/listede geçenleri kapalıya çek.
 * 7. Wikidata/Commons'tan landmark fotoğrafları çek.
 */
@Injectable()
export class OsmImportService {
    private readonly logger = new Logger(OsmImportService.name);

    constructor(
        private readonly dataSource: DataSource,
        private readonly configService: ConfigService,
        private readonly sitelinksService: WikidataSitelinksService,
        @Optional()
        private readonly commonsPhotoService?: OsmCommonsPhotoService,
    ) {}

    public getConfiguredCountries(): string[] {
        return (
            this.configService.get<string[]>('osmImport.countries') ?? ['TR']
        );
    }

    public async runImport(
        countryCode: string,
        options: { inputFile?: string; skipPhotos?: boolean } = {},
    ): Promise<OsmImportResult> {
        const country = resolveOsmImportCountry(countryCode);
        if (!country) {
            throw new Error(
                `OSM aktarımı için desteklenmeyen ülke: ${countryCode}`,
            );
        }
        const startedAt = new Date();
        const workDir = join(
            this.configService.get<string>('osmImport.workDir') ||
                join(tmpdir(), 'been-here-osm'),
            country.code.toLowerCase(),
        );
        await mkdir(workDir, { recursive: true });

        let inputFile = options.inputFile;
        let downloaded = false;
        if (!inputFile) {
            inputFile = join(workDir, 'latest.osm.pbf');
            downloaded = await this.downloadExtract(country, inputFile);
        }

        const poiPbf = join(workDir, 'poi.osm.pbf');
        const poiSeq = join(workDir, 'poi.geojsonseq');
        const adminPbf = join(workDir, 'admin.osm.pbf');
        const adminSeq = join(workDir, 'admin.geojsonseq');

        try {
            await this.runOsmium([
                'tags-filter',
                inputFile,
                ...buildOsmiumTagFilterExpressions(),
                '-o',
                poiPbf,
                '--overwrite',
            ]);
            await this.runOsmium([
                'export',
                poiPbf,
                '-f',
                'geojsonseq',
                '-a',
                'type,id',
                '-o',
                poiSeq,
                '--overwrite',
            ]);
            await this.runOsmium([
                'tags-filter',
                inputFile,
                'r/boundary=administrative',
                '-o',
                adminPbf,
                '--overwrite',
            ]);
            await this.runOsmium([
                'export',
                adminPbf,
                '-f',
                'geojsonseq',
                '-a',
                'type,id',
                '--geometry-types=polygon',
                '-o',
                adminSeq,
                '--overwrite',
            ]);

            const boundaries = await this.loadBoundaries(country, adminSeq);
            const hasCountryBoundary = await this.hasCountryBoundary(country);
            if (!hasCountryBoundary) {
                this.logger.warn(
                    `${country.code} ülke sınırı (admin_level=2) bulunamadı; ülke dışı mekan süzgeci atlanıyor.`,
                );
            }

            const { featuresRead, upserted, skipped, belowThreshold } =
                await this.loadPlaces(
                    country,
                    poiSeq,
                    startedAt,
                    hasCountryBoundary,
                );

            const cleanup = await this.retireMissingPlaces(
                country,
                startedAt,
                featuresRead,
            );

            let photosAdded = 0;
            if (
                !options.skipPhotos &&
                this.commonsPhotoService &&
                this.configService.get<boolean>('osmImport.commonsPhotos') !==
                    false
            ) {
                try {
                    photosAdded = await this.commonsPhotoService.enrichCountry(
                        country.code,
                    );
                } catch (error) {
                    this.logger.warn(
                        `Commons fotoğraf zenginleştirmesi başarısız: ${this.describe(error)}`,
                    );
                }
            }

            const result: OsmImportResult = {
                country_code: country.code,
                started_at: startedAt.toISOString(),
                finished_at: new Date().toISOString(),
                downloaded,
                boundaries,
                features_read: featuresRead,
                places_upserted: upserted,
                places_skipped: skipped,
                places_below_sitelinks: belowThreshold,
                places_deleted: cleanup.deleted,
                places_deactivated: cleanup.deactivated,
                cleanup_skipped: cleanup.skipped,
                photos_added: photosAdded,
            };
            this.logger.log(
                `OSM aktarımı tamamlandı: ${JSON.stringify(result)}`,
            );
            return result;
        } finally {
            await Promise.all(
                [poiPbf, poiSeq, adminPbf, adminSeq].map((f) =>
                    rm(f, { force: true }),
                ),
            );
        }
    }

    /**
     * Ülke dosyasını indirir. Dosya zaten varsa `If-Modified-Since` ile sorar;
     * Geofabrik 304 dönerse mevcut dosya kullanılır.
     */
    private async downloadExtract(
        country: OsmImportCountry,
        target: string,
    ): Promise<boolean> {
        const baseUrl = (
            this.configService.get<string>('osmImport.geofabrikBaseUrl') ||
            'https://download.geofabrik.de'
        ).replace(/\/+$/, '');
        const url = `${baseUrl}/${country.geofabrikPath}-latest.osm.pbf`;

        const headers: Record<string, string> = {
            'User-Agent': this.userAgent(),
        };
        const existing = await stat(target).catch(() => null);
        if (existing) {
            headers['If-Modified-Since'] = existing.mtime.toUTCString();
        }

        this.logger.log(`OSM ülke dosyası indiriliyor: ${url}`);
        const response = await fetch(url, { headers });
        if (response.status === 304 && existing) {
            this.logger.log(
                'Ülke dosyası değişmemiş, mevcut dosya kullanılıyor.',
            );
            return false;
        }
        if (!response.ok || !response.body) {
            throw new Error(
                `Geofabrik indirmesi başarısız (${response.status}): ${url}`,
            );
        }
        const partial = `${target}.part`;
        await pipeline(
            Readable.fromWeb(response.body as unknown as WebReadableStream),
            createWriteStream(partial),
        );
        await rm(target, { force: true });
        await rename(partial, target);
        const lastModified = response.headers.get('last-modified');
        if (lastModified) {
            const date = new Date(lastModified);
            if (!Number.isNaN(date.getTime())) {
                await utimes(target, date, date);
            }
        }
        return true;
    }

    private runOsmium(args: string[]): Promise<void> {
        const bin =
            this.configService.get<string>('osmImport.osmiumBin') || 'osmium';
        return new Promise((resolve, reject) => {
            const child = spawn(bin, args, {
                stdio: ['ignore', 'ignore', 'pipe'],
            });
            let stderr = '';
            child.stderr.on('data', (chunk: Buffer) => {
                stderr = (stderr + chunk.toString()).slice(-4000);
            });
            child.on('error', (error) =>
                reject(
                    new Error(
                        `osmium çalıştırılamadı (${bin}): ${error.message}. Sunucuya osmium-tool kurulmalı.`,
                    ),
                ),
            );
            child.on('close', (code) => {
                if (code === 0) resolve();
                else
                    reject(
                        new Error(
                            `osmium ${args[0]} hata kodu ${code}: ${stderr.trim()}`,
                        ),
                    );
            });
        });
    }

    private async *readFeatures(file: string): AsyncGenerator<GeoJsonFeature> {
        const lines = createInterface({
            input: createReadStream(file, { encoding: 'utf8' }),
            crlfDelay: Infinity,
        });
        for await (const rawLine of lines) {
            // GeoJSONSeq satırları RS (0x1E) karakteriyle başlar.
            const line = (
                rawLine.startsWith(RECORD_SEPARATOR)
                    ? rawLine.slice(1)
                    : rawLine
            ).trim();
            if (!line) continue;
            try {
                const feature = JSON.parse(line) as GeoJsonFeature;
                if (feature?.type === 'Feature' && feature.geometry) {
                    yield feature;
                }
            } catch {
                // bozuk satır: atla
            }
        }
    }

    /** İdari sınırları ülke bazında yeniden yükler; yüklenen sınır sayısını döner. */
    private async loadBoundaries(
        country: OsmImportCountry,
        file: string,
    ): Promise<number> {
        const levels = new Set([
            2,
            country.cityAdminLevel,
            country.districtAdminLevel,
        ]);
        const queryRunner = this.dataSource.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();
        let count = 0;
        try {
            await queryRunner.query(
                `DELETE FROM osm_admin_boundaries WHERE country_code = $1`,
                [country.code],
            );
            let batch: Array<Record<string, unknown>> = [];
            const flush = async () => {
                if (batch.length === 0) return;
                await queryRunner.query(
                    `INSERT INTO osm_admin_boundaries (country_code, admin_level, osm_id, name, iso_code, geom)
                     SELECT $1, (e->>'admin_level')::smallint, (e->>'osm_id')::bigint, e->>'name', NULLIF(e->>'iso_code', ''),
                            ST_Subdivide(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(e->>'geometry'), 4326)), 256)
                     FROM jsonb_array_elements($2::jsonb) AS e`,
                    [country.code, JSON.stringify(batch)],
                );
                batch = [];
            };
            for await (const feature of this.readFeatures(file)) {
                const props = feature.properties;
                const level = Number(props.admin_level);
                const name = resolveOsmName(this.toTags(props));
                if (!levels.has(level) || !name) continue;
                batch.push({
                    admin_level: level,
                    osm_id: String(props['@id']),
                    name: name.slice(0, 255),
                    iso_code:
                        (level === 2
                            ? (props['ISO3166-1'] ?? props['ISO3166-1:alpha2'])
                            : props['ISO3166-2']) ?? '',
                    geometry: JSON.stringify(feature.geometry),
                });
                count++;
                if (batch.length >= BOUNDARY_BATCH_SIZE) await flush();
            }
            await flush();
            await queryRunner.commitTransaction();
        } catch (error) {
            await queryRunner.rollbackTransaction();
            throw error;
        } finally {
            await queryRunner.release();
        }
        this.logger.log(`${country.code}: ${count} idari sınır yüklendi.`);
        return count;
    }

    private async hasCountryBoundary(
        country: OsmImportCountry,
    ): Promise<boolean> {
        const rows: Array<{ exists: boolean }> = await this.dataSource.query(
            `SELECT EXISTS (SELECT 1 FROM osm_admin_boundaries WHERE country_code = $1 AND admin_level = 2 AND UPPER(iso_code) = $1) AS exists`,
            [country.code],
        );
        return rows[0]?.exists === true;
    }

    /** OSM özelliklerinden `@type`/`@id` dışındaki metin etiketleri. */
    private toTags(props: Record<string, unknown>): Record<string, string> {
        const tags: Record<string, string> = {};
        for (const [key, value] of Object.entries(props)) {
            if (key.startsWith('@')) continue;
            if (typeof value === 'string') tags[key] = value;
            else if (typeof value === 'number') tags[key] = String(value);
        }
        return tags;
    }

    /** GeoJSON özelliğini mekan satırına çevirir; alınmayacaksa `null`. */
    public buildPlaceRow(
        feature: GeoJsonFeature,
        country: OsmImportCountry,
        utcOffsetMinutes: number | null,
    ): OsmPlaceRow | null {
        const props = feature.properties;
        const osmType =
            typeof props['@type'] === 'string' ? props['@type'] : '';
        const osmId = props['@id'];
        if (
            !['node', 'way', 'relation'].includes(osmType) ||
            (typeof osmId !== 'number' && typeof osmId !== 'string')
        ) {
            return null;
        }
        const tags = this.toTags(props);
        const classification = classifyOsmPlace(tags);
        const name = resolveOsmName(tags);
        if (!classification || !name) return null;

        const nameTranslations: Record<string, string> = {};
        for (const [key, value] of Object.entries(tags)) {
            const match = /^name:([a-z]{2,3})$/.exec(key);
            if (match && value.trim())
                nameTranslations[match[1]] = value.trim();
        }
        if (tags.name?.trim() && !nameTranslations[country.defaultLanguage]) {
            nameTranslations[country.defaultLanguage] = tags.name.trim();
        }

        const rawHours = tags.opening_hours?.trim();
        let openingHours: Record<string, unknown> | null = null;
        if (rawHours) {
            const parsed = parseOsmOpeningHours(rawHours);
            openingHours = parsed
                ? {
                      ...parsed,
                      ...(utcOffsetMinutes !== null
                          ? { utc_offset_minutes: utcOffsetMinutes }
                          : {}),
                      osm: rawHours,
                  }
                : { osm: rawHours };
        }

        return {
            osm_type: osmType,
            osm_id: String(osmId),
            name: name.slice(0, 255),
            name_translations: nameTranslations,
            tags,
            wikidata_id: classification.wikidata_id,
            min_sitelinks: classification.min_sitelinks,
            deck_categories: classification.deck_categories,
            ui_category: classification.ui_category,
            category_label: classification.category_label.slice(0, 80),
            duration: classification.estimated_duration_minutes,
            opening_hours: openingHours,
            geometry: JSON.stringify(feature.geometry),
        };
    }

    private async loadPlaces(
        country: OsmImportCountry,
        file: string,
        seenAt: Date,
        requireInCountry: boolean,
    ): Promise<{
        featuresRead: number;
        upserted: number;
        skipped: number;
        belowThreshold: number;
    }> {
        const utcOffset = resolveUtcOffsetMinutes(country.timeZone, seenAt);
        let featuresRead = 0;
        let upserted = 0;
        let skipped = 0;
        let belowThreshold = 0;
        let batch = new Map<string, OsmPlaceRow>();

        const flush = async () => {
            if (batch.size === 0) return;
            const candidates = Array.from(batch.values());
            batch = new Map();
            // Popülerlik süzgeci: Wikidata sitelink sayısı türün eşiğini geçmeli.
            const counts = await this.sitelinksService.fetchSitelinkCounts(
                candidates.map((row) => row.wikidata_id),
            );
            const rows: OsmPlaceRow[] = [];
            for (const row of candidates) {
                const sitelinks = counts.get(row.wikidata_id) ?? 0;
                if (sitelinks < row.min_sitelinks) {
                    belowThreshold++;
                    continue;
                }
                rows.push({ ...row, sitelinks });
            }
            if (rows.length === 0) return;
            const inserted = await this.upsertPlaces(
                country,
                rows,
                seenAt,
                requireInCountry,
            );
            upserted += inserted;
        };

        for await (const feature of this.readFeatures(file)) {
            featuresRead++;
            // Kapalı yollar osmium'dan hem çizgi hem alan olarak gelir; alan
            // sürümü ayrıca geleceği için kapalı çizgi atlanır.
            if (this.isClosedWayLine(feature)) continue;
            const row = this.buildPlaceRow(feature, country, utcOffset);
            if (!row) {
                skipped++;
                continue;
            }
            batch.set(`${row.osm_type}/${row.osm_id}`, row);
            if (batch.size >= UPSERT_BATCH_SIZE) await flush();
        }
        await flush();
        return {
            featuresRead,
            upserted,
            skipped: skipped + belowThreshold,
            belowThreshold,
        };
    }

    private isClosedWayLine(feature: GeoJsonFeature): boolean {
        if (
            feature.properties['@type'] !== 'way' ||
            feature.geometry?.type !== 'LineString'
        ) {
            return false;
        }
        const coords = feature.geometry.coordinates as number[][];
        if (!Array.isArray(coords) || coords.length < 4) return false;
        const first = coords[0];
        const last = coords[coords.length - 1];
        return first[0] === last[0] && first[1] === last[1];
    }

    private async upsertPlaces(
        country: OsmImportCountry,
        rows: OsmPlaceRow[],
        seenAt: Date,
        requireInCountry: boolean,
    ): Promise<number> {
        const result: unknown[] = await this.dataSource.query(
            `WITH input AS (
                SELECT
                    e->>'osm_type' AS osm_type,
                    (e->>'osm_id')::bigint AS osm_id,
                    e->>'name' AS name,
                    e->'name_translations' AS name_translations,
                    e->'tags' AS tags,
                    NULLIF(e->>'wikidata_id', '') AS wikidata_id,
                    COALESCE((e->>'sitelinks')::int, 0) AS sitelinks,
                    e->'deck_categories' AS deck_categories,
                    e->>'ui_category' AS ui_category,
                    e->>'category_label' AS category_label,
                    (e->>'duration')::int AS duration,
                    CASE WHEN jsonb_typeof(e->'opening_hours') = 'object' THEN e->'opening_hours' END AS opening_hours,
                    ST_PointOnSurface(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(e->>'geometry'), 4326))) AS pt
                FROM jsonb_array_elements($1::jsonb) AS e
            ),
            located AS (
                SELECT i.*,
                    (SELECT b.name FROM osm_admin_boundaries b
                        WHERE b.country_code = $2 AND b.admin_level = $3 AND ST_Intersects(b.geom, i.pt) LIMIT 1) AS city_raw,
                    (SELECT b.name FROM osm_admin_boundaries b
                        WHERE b.country_code = $2 AND b.admin_level = $4 AND ST_Intersects(b.geom, i.pt) LIMIT 1) AS district_raw,
                    EXISTS (SELECT 1 FROM osm_admin_boundaries b
                        WHERE b.country_code = $2 AND b.admin_level = 2 AND UPPER(b.iso_code) = $2 AND ST_Intersects(b.geom, i.pt)) AS in_country
                FROM input i
                WHERE i.pt IS NOT NULL AND NOT ST_IsEmpty(i.pt)
            ),
            named AS (
                SELECT l.*,
                    COALESCE(
                        (SELECT gc.default_name FROM geo_cities gc
                            WHERE gc.country_code = $2 AND normalize_search_text(gc.default_name) = normalize_search_text(l.city_raw) LIMIT 1),
                        l.city_raw
                    ) AS city,
                    COALESCE(
                        (SELECT gd.default_name FROM geo_districts gd
                            JOIN geo_cities gc ON gc.slug = gd.city_slug
                            WHERE gd.country_code = $2 AND normalize_search_text(gd.default_name) = normalize_search_text(l.district_raw)
                            ORDER BY (normalize_search_text(gc.default_name) = normalize_search_text(l.city_raw)) DESC
                            LIMIT 1),
                        l.district_raw
                    ) AS district
                FROM located l
                WHERE l.in_country OR NOT $5::boolean
            )
            INSERT INTO places (
                source, osm_type, osm_id, default_name, name_translations, location,
                country_code, city, district, osm_tags, wikidata_id, wikidata_sitelinks, deck_categories,
                ui_category, category_label, estimated_duration_minutes, opening_hours,
                osm_last_seen_at, status, last_synced_at
            )
            SELECT
                'osm', n.osm_type, n.osm_id, n.name, n.name_translations, n.pt::geography,
                $2, n.city, n.district, n.tags, n.wikidata_id, n.sitelinks, n.deck_categories,
                n.ui_category, n.category_label, n.duration, n.opening_hours,
                $6::timestamptz, 'ACTIVE', $6::timestamptz
            FROM named n
            ON CONFLICT (osm_type, osm_id) DO UPDATE SET
                default_name = EXCLUDED.default_name,
                name_translations = EXCLUDED.name_translations,
                location = EXCLUDED.location,
                country_code = EXCLUDED.country_code,
                city = EXCLUDED.city,
                district = EXCLUDED.district,
                osm_tags = EXCLUDED.osm_tags,
                photos_checked_at = CASE
                    WHEN places.wikidata_id IS DISTINCT FROM EXCLUDED.wikidata_id
                      OR places.osm_tags->>'wikimedia_commons' IS DISTINCT FROM EXCLUDED.osm_tags->>'wikimedia_commons'
                      OR places.osm_tags->>'image' IS DISTINCT FROM EXCLUDED.osm_tags->>'image'
                    THEN NULL ELSE places.photos_checked_at END,
                wikidata_id = EXCLUDED.wikidata_id,
                wikidata_sitelinks = EXCLUDED.wikidata_sitelinks,
                deck_categories = EXCLUDED.deck_categories,
                ui_category = EXCLUDED.ui_category,
                category_label = EXCLUDED.category_label,
                estimated_duration_minutes = EXCLUDED.estimated_duration_minutes,
                opening_hours = EXCLUDED.opening_hours,
                osm_last_seen_at = EXCLUDED.osm_last_seen_at,
                status = 'ACTIVE',
                last_synced_at = EXCLUDED.last_synced_at,
                updated_at = now()
            WHERE places.source = 'osm'
            RETURNING 1`,
            [
                JSON.stringify(rows),
                country.code,
                country.cityAdminLevel,
                country.districtAdminLevel,
                requireInCountry,
                seenAt.toISOString(),
            ],
        );
        return Array.isArray(result) ? result.length : 0;
    }

    /**
     * Bu koşuda görülmeyen (OSM'den silinmiş ya da artık küratörlük
     * kurallarına uymayan) OSM mekanlarını temizler:
     * - Hiçbir rota durağında, konaklamada veya listede geçmiyorsa silinir
     *   (aksi halde aramada "kapalı" olarak kalabalık yapardı).
     * - Bir kullanıcı içeriğinde geçiyorsa bağ kopmasın diye silinmez,
     *   kalıcı kapalıya (`CLOSED_PERMANENTLY`) çekilir.
     * osmium'dan gelen ham eleman sayısı aktif mekan sayısının yarısından
     * azsa (bozuk/eksik dosya) temizlik yapılmaz.
     */
    private async retireMissingPlaces(
        country: OsmImportCountry,
        seenAt: Date,
        featuresRead: number,
    ): Promise<{ deleted: number; deactivated: number; skipped: boolean }> {
        const counts: Array<{ active: string }> = await this.dataSource.query(
            `SELECT COUNT(*)::text AS active FROM places WHERE source = 'osm' AND country_code = $1 AND status = 'ACTIVE'`,
            [country.code],
        );
        const active = Number(counts[0]?.active ?? 0);
        if (active > 0 && featuresRead < active * MIN_SEEN_RATIO_FOR_CLEANUP) {
            this.logger.warn(
                `${country.code}: dosyada yalnızca ${featuresRead} eleman var (aktif ${active}); temizlik atlandı.`,
            );
            return { deleted: 0, deactivated: 0, skipped: true };
        }
        const unseen = `source = 'osm' AND country_code = $1
               AND (osm_last_seen_at IS NULL OR osm_last_seen_at < $2::timestamptz)`;
        const referenced = `(
                EXISTS (SELECT 1 FROM route_stops rs WHERE rs.place_id = places.id)
                OR EXISTS (SELECT 1 FROM route_stays st WHERE st.place_id = places.id)
                OR EXISTS (SELECT 1 FROM place_list_items li WHERE li.place_id = places.id)
            )`;
        const params = [country.code, seenAt.toISOString()];
        const deletedRows: unknown[] = await this.dataSource.query(
            `DELETE FROM places WHERE ${unseen} AND NOT ${referenced} RETURNING 1`,
            params,
        );
        const deactivatedRows: unknown[] = await this.dataSource.query(
            `UPDATE places SET status = 'CLOSED_PERMANENTLY', updated_at = now()
             WHERE ${unseen} AND status = 'ACTIVE' AND ${referenced}
             RETURNING 1`,
            params,
        );
        return {
            deleted: this.affectedCount(deletedRows),
            deactivated: this.affectedCount(deactivatedRows),
            skipped: false,
        };
    }

    /** TypeORM UPDATE/DELETE ... RETURNING sonucu `[rows, count]` olabilir. */
    private affectedCount(rows: unknown[]): number {
        if (!Array.isArray(rows)) return 0;
        return Array.isArray(rows[0])
            ? (rows[0] as unknown[]).length
            : rows.length;
    }

    private userAgent(): string {
        return (
            this.configService.get<string>(
                'placeOverview.wikipediaUserAgent',
            ) || 'BeenHere/1.0 (OSM import)'
        );
    }

    private describe(error: unknown): string {
        return error instanceof Error ? error.message : String(error);
    }
}
