import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OpenStreetMap mekan aktarımı için şema:
 * - `places`: kaynak (`source`), OSM eleman anahtarı (`osm_type` + `osm_id`, tekil),
 *   ham OSM etiketleri, Wikidata kimliği, deste kategorileri, son görülme ve
 *   fotoğraf kontrol zamanları. OSM mekanlarında Google kimliği olmadığı için
 *   `google_place_id` nullable olur.
 * - `osm_admin_boundaries`: il/ilçe bulmak için OSM idari sınır poligonları.
 */

export class OsmPlacesImport1797348600659 implements MigrationInterface {
    name = 'OsmPlacesImport1797348600659';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `CREATE TABLE "osm_admin_boundaries" ("id" BIGSERIAL NOT NULL, "country_code" character varying(8) NOT NULL, "admin_level" smallint NOT NULL, "osm_id" bigint NOT NULL, "name" character varying(255) NOT NULL, "iso_code" character varying(16), "geom" geometry(Geometry,4326) NOT NULL, CONSTRAINT "PK_ab401758ddb4edb0d3f598fadfa" PRIMARY KEY ("id"))`,
        );
        await queryRunner.query(
            `CREATE INDEX "IDX_4ebad15e2171b9ec162c6a5eda" ON "osm_admin_boundaries" USING GiST ("geom") `,
        );
        await queryRunner.query(
            `CREATE INDEX "IDX_fe76e54b968c3974324b330434" ON "osm_admin_boundaries" ("country_code", "admin_level") `,
        );
        await queryRunner.query(
            `ALTER TABLE "places" ADD "source" character varying(16) NOT NULL DEFAULT 'google'`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" ADD "osm_type" character varying(8)`,
        );
        await queryRunner.query(`ALTER TABLE "places" ADD "osm_id" bigint`);
        await queryRunner.query(`ALTER TABLE "places" ADD "osm_tags" jsonb`);
        await queryRunner.query(
            `ALTER TABLE "places" ADD "wikidata_id" character varying(32)`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" ADD "deck_categories" jsonb NOT NULL DEFAULT '[]'`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" ADD "osm_last_seen_at" TIMESTAMP WITH TIME ZONE`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" ADD "photos_checked_at" TIMESTAMP WITH TIME ZONE`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" ALTER COLUMN "google_place_id" DROP NOT NULL`,
        );
        await queryRunner.query(
            `CREATE INDEX "IDX_c1b6a9bdf0554a1defdb4c683d" ON "places" ("source") `,
        );
        await queryRunner.query(
            `CREATE INDEX "IDX_2acb024648ec28e52fc487d791" ON "places" ("wikidata_id") `,
        );
        await queryRunner.query(
            `CREATE UNIQUE INDEX "UQ_PLACES_OSM_ELEMENT" ON "places" ("osm_type", "osm_id") `,
        );
        // Deste kategori filtresi (`deck_categories ?| array[...]`) için
        await queryRunner.query(
            `CREATE INDEX "IDX_PLACES_DECK_CATEGORIES" ON "places" USING GIN ("deck_categories")`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `DROP INDEX "public"."IDX_PLACES_DECK_CATEGORIES"`,
        );
        await queryRunner.query(`DROP INDEX "public"."UQ_PLACES_OSM_ELEMENT"`);
        await queryRunner.query(
            `DROP INDEX "public"."IDX_2acb024648ec28e52fc487d791"`,
        );
        await queryRunner.query(
            `DROP INDEX "public"."IDX_c1b6a9bdf0554a1defdb4c683d"`,
        );
        // OSM mekanları silinmez; NOT NULL kısıtı için yer tutucu kimlik alır.
        await queryRunner.query(
            `UPDATE "places" SET "google_place_id" = 'osm:' || "osm_type" || ':' || "osm_id" WHERE "google_place_id" IS NULL`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" ALTER COLUMN "google_place_id" SET NOT NULL`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" DROP COLUMN "photos_checked_at"`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" DROP COLUMN "osm_last_seen_at"`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" DROP COLUMN "deck_categories"`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" DROP COLUMN "wikidata_id"`,
        );
        await queryRunner.query(`ALTER TABLE "places" DROP COLUMN "osm_tags"`);
        await queryRunner.query(`ALTER TABLE "places" DROP COLUMN "osm_id"`);
        await queryRunner.query(`ALTER TABLE "places" DROP COLUMN "osm_type"`);
        await queryRunner.query(`ALTER TABLE "places" DROP COLUMN "source"`);
        await queryRunner.query(
            `DROP INDEX "public"."IDX_fe76e54b968c3974324b330434"`,
        );
        await queryRunner.query(
            `DROP INDEX "public"."IDX_4ebad15e2171b9ec162c6a5eda"`,
        );
        await queryRunner.query(`DROP TABLE "osm_admin_boundaries"`);
    }
}
