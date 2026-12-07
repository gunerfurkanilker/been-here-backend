import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    UpdateDateColumn,
    Index,
    ManyToOne,
    ManyToMany,
    JoinColumn,
    JoinTable,
} from 'typeorm';
import { GeoContinent } from './geo-continent.entity';
import { GeoCountry } from './geo-country.entity';

@Entity('geo_regions')
export class GeoRegion {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 64, unique: true })
    code!: string;

    @Column({ type: 'varchar', length: 32 })
    @Index()
    continent_code!: string;

    @ManyToOne(() => GeoContinent, (continent) => continent.regions, {
        onDelete: 'CASCADE',
    })
    @JoinColumn({ name: 'continent_code', referencedColumnName: 'code' })
    continent!: GeoContinent;

    @Column({ type: 'varchar', length: 160 })
    default_name!: string;

    // GIN indeksi migration ile yönetilir; synchronize:false TypeORM'un onu silmesini engeller
    @Index('IDX_GEO_REGIONS_NAME_TRANSLATIONS', { synchronize: false })
    @Column({ type: 'jsonb', default: {} })
    name_translations!: Record<string, string>;

    @Column({ type: 'text', nullable: true })
    image_url!: string | null;

    @Column({ type: 'int', default: 0 })
    display_order!: number;

    @CreateDateColumn()
    created_at!: Date;

    @UpdateDateColumn()
    updated_at!: Date;

    @ManyToMany(() => GeoCountry, (country) => country.regions)
    @JoinTable({
        name: 'geo_region_countries',
        joinColumn: { name: 'region_id', referencedColumnName: 'id' },
        inverseJoinColumn: { name: 'country_id', referencedColumnName: 'id' },
    })
    countries!: GeoCountry[];
}
