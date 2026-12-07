import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    UpdateDateColumn,
    Index,
    ManyToOne,
    OneToMany,
    JoinColumn,
} from 'typeorm';
import { GeoCountry } from './geo-country.entity';
import { GeoDistrict } from './geo-district.entity';

@Entity('geo_cities')
export class GeoCity {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 128, unique: true })
    slug!: string;

    @Column({ type: 'varchar', length: 8 })
    @Index()
    country_code!: string;

    @ManyToOne(() => GeoCountry, (country) => country.cities, {
        onDelete: 'CASCADE',
    })
    @JoinColumn({ name: 'country_code', referencedColumnName: 'code' })
    country!: GeoCountry;

    @Column({ type: 'varchar', length: 160 })
    default_name!: string;

    // GIN indeksi migration ile yönetilir; synchronize:false TypeORM'un onu silmesini engeller
    @Index('IDX_GEO_CITIES_NAME_TRANSLATIONS', { synchronize: false })
    @Column({ type: 'jsonb', default: {} })
    name_translations!: Record<string, string>;

    @Column({ type: 'text', nullable: true })
    image_url!: string | null;

    @Column({ type: 'boolean', default: false })
    is_popular!: boolean;

    @Column({ type: 'int', default: 0 })
    display_order!: number;

    @CreateDateColumn()
    created_at!: Date;

    @UpdateDateColumn()
    updated_at!: Date;

    @OneToMany(() => GeoDistrict, (d) => d.city)
    districts!: GeoDistrict[];
}
