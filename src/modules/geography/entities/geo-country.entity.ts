import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    UpdateDateColumn,
    Index,
    ManyToOne,
    ManyToMany,
    OneToMany,
    JoinColumn,
} from 'typeorm';
import { Hemisphere } from '../../../common/enums';
import { GeoContinent } from './geo-continent.entity';
import { GeoRegion } from './geo-region.entity';
import { GeoCity } from './geo-city.entity';

@Entity('geo_countries')
export class GeoCountry {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 8, unique: true })
    code!: string;

    @Column({ type: 'varchar', length: 32 })
    @Index()
    continent_code!: string;

    @Column({ type: 'varchar', length: 16, default: Hemisphere.NORTHERN })
    hemisphere!: Hemisphere;

    @ManyToOne(() => GeoContinent, (continent) => continent.countries, {
        onDelete: 'CASCADE',
    })
    @JoinColumn({ name: 'continent_code', referencedColumnName: 'code' })
    continent!: GeoContinent;

    @Column({ type: 'varchar', length: 160 })
    default_name!: string;

    // GIN indeksi migration ile yönetilir; synchronize:false TypeORM'un onu silmesini engeller
    @Index('IDX_GEO_COUNTRIES_NAME_TRANSLATIONS', { synchronize: false })
    @Column({ type: 'jsonb', default: {} })
    name_translations!: Record<string, string>;

    @Column({ type: 'jsonb', default: [] })
    aliases!: string[];

    @Column({ type: 'varchar', length: 16 })
    flag_emoji!: string;

    @Column({ type: 'varchar', length: 8, default: 'USD' })
    currency_code!: string;

    @Column({ type: 'varchar', length: 12, default: '$' })
    currency_symbol!: string;

    @Column({ type: 'varchar', length: 80, default: 'ABD Doları' })
    currency_name_tr!: string;

    @Column({ type: 'text', nullable: true })
    image_url!: string | null;

    @Column({ type: 'int', default: 0 })
    display_order!: number;

    @CreateDateColumn()
    created_at!: Date;

    @UpdateDateColumn()
    updated_at!: Date;

    @ManyToMany(() => GeoRegion, (region) => region.countries)
    regions!: GeoRegion[];

    @OneToMany(() => GeoCity, (city) => city.country)
    cities!: GeoCity[];
}
