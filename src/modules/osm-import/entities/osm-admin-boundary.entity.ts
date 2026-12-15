import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { Geometry } from 'geojson';

/**
 * OSM idari sınırları (`boundary=administrative`), her aktarımda ülke bazında
 * yeniden yüklenir. Mekanların il/ilçe bilgisi bu poligonlarla nokta-içinde
 * sorgusuyla bulunur. Hızlı sorgu için her sınır `ST_Subdivide` ile küçük
 * parçalara bölünür; bu yüzden aynı `osm_id` birden fazla satırda bulunabilir.
 */
@Entity('osm_admin_boundaries')
@Index(['country_code', 'admin_level'])
export class OsmAdminBoundary {
    @PrimaryGeneratedColumn('increment', { type: 'bigint' })
    id!: string;

    // Aktarımın yapıldığı ülke (örn. 'TR'); sınırlar bu koda göre değiştirilir.
    @Column({ type: 'varchar', length: 8 })
    country_code!: string;

    // OSM admin_level: Türkiye'de 2 = ülke, 4 = il, 6 = ilçe
    @Column({ type: 'smallint' })
    admin_level!: number;

    @Column({ type: 'bigint' })
    osm_id!: string;

    @Column({ type: 'varchar', length: 255 })
    name!: string;

    // `ISO3166-1` / `ISO3166-2` etiketi (ülke ve il eşleşmesi için)
    @Column({ type: 'varchar', length: 16, nullable: true })
    iso_code!: string | null;

    @Column({
        type: 'geometry',
        spatialFeatureType: 'Geometry',
        srid: 4326,
    })
    @Index({ spatial: true })
    geom!: Geometry;
}
