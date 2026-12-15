import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Google Maps Platform şartları Places içeriğinin kalıcı saklanmasına izin vermez
 * (yalnızca `place_id` süresiz saklanabilir). Bu migration Google'dan gelen tüm mekan
 * içeriğini siler; yalnızca `google_place_id` ve kendi verimiz (hype skoru, topluluk
 * etiketleri, rota/liste ilişkileri, Wikipedia özetleri) kalır.
 *
 * - `places.location` nullable olur ve silinir; ad boş metne çekilir.
 * - Puan, açılış saatleri, adres kaynaklı şehir/ilçe/ülke, türler ve türetilmiş
 *   kategori/süre, Google özeti, fotoğraflar ve ham payload sıfırlanır.
 * - Gemini (Google Search grounding) ile üretilmiş mekan özetleri silinir; Wikipedia
 *   kaynaklı özetler kalır.
 * - Coğrafya görselleri ve rota medya listelerindeki Google fotoğraf URL'leri temizlenir.
 *
 * Geri alınamaz: `down` yalnızca şemayı olduğu gibi bırakır, silinen veri geri gelmez.
 */
const GOOGLE_URL_PATTERN = `'%(googleusercontent\\.com|googleapis\\.com|gstatic\\.com|maps\\.google\\.)%'`;

export class PurgeGooglePlacesContent1796663962296 implements MigrationInterface {
    name = 'PurgeGooglePlacesContent1796663962296';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "places" ALTER COLUMN "location" DROP NOT NULL`,
        );

        await queryRunner.query(`
            UPDATE "places" SET
                "default_name" = '',
                "name_translations" = '{}'::jsonb,
                "location" = NULL,
                "country_code" = NULL,
                "city" = NULL,
                "district" = NULL,
                "google_types" = '[]'::jsonb,
                "ui_category" = 'DESTINATION',
                "category_label" = NULL,
                "short_summary" = NULL,
                "average_rating" = 0,
                "estimated_duration_minutes" = 90,
                "photo_urls" = '[]'::jsonb,
                "media_gallery" = '[]'::jsonb,
                "status" = 'ACTIVE',
                "opening_hours" = NULL,
                "raw_google_payload" = NULL,
                "ai_overview_translations" = COALESCE(
                    (
                        SELECT jsonb_object_agg(entry.key, entry.value)
                        FROM jsonb_each(COALESCE("places"."ai_overview_translations", '{}'::jsonb)) AS entry
                        WHERE entry.value->>'model' LIKE 'wikipedia%'
                    ),
                    '{}'::jsonb
                )
        `);

        for (const table of [
            'geo_continents',
            'geo_regions',
            'geo_countries',
            'geo_cities',
            'geo_districts',
        ]) {
            await queryRunner.query(
                `UPDATE "${table}" SET "image_url" = NULL WHERE "image_url" SIMILAR TO ${GOOGLE_URL_PATTERN}`,
            );
        }

        await queryRunner.query(`
            UPDATE "routes" SET "featured_media_urls" = COALESCE(
                (
                    SELECT jsonb_agg(url)
                    FROM jsonb_array_elements_text("routes"."featured_media_urls") AS url
                    WHERE url NOT SIMILAR TO ${GOOGLE_URL_PATTERN}
                ),
                '[]'::jsonb
            )
            WHERE jsonb_typeof("featured_media_urls") = 'array'
        `);
        await queryRunner.query(`
            UPDATE "route_stops" SET "media_urls" = COALESCE(
                (
                    SELECT jsonb_agg(url)
                    FROM jsonb_array_elements_text("route_stops"."media_urls") AS url
                    WHERE url NOT SIMILAR TO ${GOOGLE_URL_PATTERN}
                ),
                '[]'::jsonb
            )
            WHERE jsonb_typeof("media_urls") = 'array'
        `);
    }

    public async down(): Promise<void> {
        // Silinen Google içeriği geri getirilemez; `location` nullable kalır.
    }
}
