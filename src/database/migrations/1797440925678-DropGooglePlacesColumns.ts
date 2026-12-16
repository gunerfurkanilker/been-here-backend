import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Google Places kodu kaldırıldı: `places` tablosundan Google kolonları
 * (`google_place_id`, `google_types`, `raw_google_payload`,
 * `is_from_google_fallback`) ve yalnızca 30 günlük Google yenilemesinde
 * kullanılan `last_synced_at` silinir; `source` varsayılanı `osm` olur.
 * `down` kolonları boş olarak geri ekler (veri geri gelmez).
 */
export class DropGooglePlacesColumns1797440925678 implements MigrationInterface {
    name = 'DropGooglePlacesColumns1797440925678';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `DROP INDEX "public"."IDX_4e6aaf8621685d69f3ae57e792"`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" DROP CONSTRAINT "UQ_4e6aaf8621685d69f3ae57e7923"`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" DROP COLUMN "google_place_id"`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" DROP COLUMN "google_types"`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" DROP COLUMN "is_from_google_fallback"`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" DROP COLUMN "raw_google_payload"`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" DROP COLUMN "last_synced_at"`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" ALTER COLUMN "source" SET DEFAULT 'osm'`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "places" ALTER COLUMN "source" SET DEFAULT 'google'`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" ADD "last_synced_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" ADD "raw_google_payload" jsonb`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" ADD "is_from_google_fallback" boolean NOT NULL DEFAULT false`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" ADD "google_types" jsonb NOT NULL DEFAULT '[]'`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" ADD "google_place_id" character varying`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" ADD CONSTRAINT "UQ_4e6aaf8621685d69f3ae57e7923" UNIQUE ("google_place_id")`,
        );
        await queryRunner.query(
            `CREATE INDEX "IDX_4e6aaf8621685d69f3ae57e792" ON "places" ("google_place_id") `,
        );
    }
}
