import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    UpdateDateColumn,
    Index,
    ManyToOne,
    JoinColumn,
} from 'typeorm';
import { GeoCity } from './geo-city.entity';

@Entity('geo_districts')
export class GeoDistrict {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 160, unique: true })
    slug!: string;

    @Column({ type: 'varchar', length: 128 })
    @Index()
    city_slug!: string;

    @ManyToOne(() => GeoCity, (city) => city.districts, {
        onDelete: 'CASCADE',
    })
    @JoinColumn({ name: 'city_slug', referencedColumnName: 'slug' })
    city!: GeoCity;

    @Column({ type: 'varchar', length: 8 })
    @Index()
    country_code!: string;

    @Column({ type: 'varchar', length: 160 })
    default_name!: string;

    // GIN indeksi migration ile yönetilir; synchronize:false TypeORM'un onu silmesini engeller
    @Index('IDX_GEO_DISTRICT_NAME_TRANSLATIONS', { synchronize: false })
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
}
