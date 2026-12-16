import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Popülerlik tabanlı mekan seti (2026-12-16, İlker onayı):
 * - `places` tablosu sıfırlanır: eski (Google'dan kalan) ve OSM kayıtları ile
 *   onlara bağlı test verisi (rota durakları, mekan sabitli konaklamalar, liste
 *   öğeleri) silinir. Uygulama geliştirme aşamasında; sonraki OSM aktarımı
 *   tabloyu Wikidata sitelink eşiğine göre yeniden doldurur.
 * - `wikidata_sitelinks`: mekanın Wikidata öğesinin sitelink sayısı (popülerlik).
 *
 * Geri alınamaz: `down` yalnızca kolonu kaldırır, silinen veri geri gelmez.
 */

export class PopularOsmPlaces1797415913238 implements MigrationInterface {
    name = 'PopularOsmPlaces1797415913238';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DELETE FROM "route_stops"`);
        await queryRunner.query(
            `DELETE FROM "route_stays" WHERE "place_id" IS NOT NULL`,
        );
        await queryRunner.query(`DELETE FROM "place_list_items"`);
        await queryRunner.query(`DELETE FROM "places"`);
        await queryRunner.query(
            `ALTER TABLE "places" ADD "wikidata_sitelinks" integer NOT NULL DEFAULT '0'`,
        );
        await queryRunner.query(
            `CREATE INDEX "IDX_6fa42f9ca3944e7bda86447191" ON "places" ("wikidata_sitelinks") `,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `DROP INDEX "public"."IDX_6fa42f9ca3944e7bda86447191"`,
        );
        await queryRunner.query(
            `ALTER TABLE "places" DROP COLUMN "wikidata_sitelinks"`,
        );
    }
}
