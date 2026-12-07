import {
    Index,
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    UpdateDateColumn,
    OneToMany,
} from 'typeorm';
import { GeoRegion } from './geo-region.entity';
import { GeoCountry } from './geo-country.entity';

@Entity('geo_continents')
export class GeoContinent {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 32, unique: true })
    code!: string;

    @Column({ type: 'varchar', length: 120 })
    default_name!: string;

    // GIN indeksi migration ile yönetilir; synchronize:false TypeORM'un onu silmesini engeller
    @Index('IDX_GEO_CONTINENTS_NAME_TRANSLATIONS', { synchronize: false })
    @Column({ type: 'jsonb', default: {} })
    name_translations!: Record<string, string>;

    @Column({ type: 'text', nullable: true })
    image_url!: string | null;

    @Column({ type: 'int', default: 0 })
    display_order!: number;

    @Column({ type: 'boolean', default: true })
    is_selectable!: boolean;

    @CreateDateColumn()
    created_at!: Date;

    @UpdateDateColumn()
    updated_at!: Date;

    @OneToMany(() => GeoRegion, (region) => region.continent)
    regions!: GeoRegion[];

    @OneToMany(() => GeoCountry, (country) => country.continent)
    countries!: GeoCountry[];
}
