import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    Index,
    OneToOne,
} from 'typeorm';
import {
    RouteDateMode,
    RoutePlanningMode,
    RouteStatus,
} from '../../../common/enums';
import { RouteRequirements } from './route-requirements.entity';
import { RouteStats } from './route-stats.entity';

@Entity('routes')
export class Route {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column('uuid')
    @Index()
    user_id!: string;

    // Eğer başka bir gezginin rotası kopyalandıysa (Forking), orijinal rotanın ID'si
    @Column({ type: 'uuid', nullable: true })
    forked_from_route_id!: string | null;

    @Column({ length: 150 })
    title!: string;

    @Column({ type: 'text', nullable: true })
    description!: string | null;

    @Column({
        type: 'enum',
        enum: RouteStatus,
        default: RouteStatus.DRAFT,
    })
    @Index()
    status!: RouteStatus;

    // Planlama modu: Günlük (DAILY) veya Esnek (FLEXIBLE)
    @Column({
        type: 'enum',
        enum: RoutePlanningMode,
        default: RoutePlanningMode.DAILY,
    })
    planning_mode!: RoutePlanningMode;

    // Esnek tarih yapısı: Tarih modu, kesin tarih aralığı veya esnek dönem ("İlkbahar / Sonbahar", "ALL_YEAR")
    @Column({
        type: 'enum',
        enum: RouteDateMode,
        default: RouteDateMode.FLEXIBLE,
    })
    date_mode!: RouteDateMode;

    @Column({ type: 'date', nullable: true })
    start_date!: Date | null;

    @Column({ type: 'date', nullable: true })
    end_date!: Date | null;

    @Column({ type: 'varchar', length: 120, nullable: true })
    flexible_period!: string | null;

    @Column({ type: 'varchar', length: 140, nullable: true })
    date_range_label!: string | null;

    @Column({ type: 'int', default: 1 })
    duration_days!: number;

    // Yayınlanan/kaydedilen rotanın ana kıtası (Örn: "EUROPE", "ASIA")
    @Column({ type: 'varchar', length: 30, nullable: true })
    @Index()
    continent!: string | null;

    // Çoklu ülke ve şehir seçimi (Örn: ["IT"], ["Roma", "Floransa", "Venedik"])
    @Column({ type: 'jsonb', default: [] })
    countries!: string[];

    @Column({ type: 'jsonb', default: [] })
    cities!: string[];

    // Anasayfa kartı slider'ı için öne çıkarılan maksimum 5 görsel
    @Column({ type: 'jsonb', default: [] })
    featured_media_urls!: string[];

    @Column({ type: 'boolean', default: false })
    is_boosted!: boolean;

    // Daha önce PUBLISHED olmuş bir rotanın düzenleme için tekrar DRAFT'a çekildiğini (3 + 1 ek kontenjan) izler
    @Column({ type: 'boolean', default: false })
    was_published!: boolean;

    // Rota sahibi bu rota için Soru & Cevap (Q&A) özelliğini kendi profilinden açıp kapatabilir
    @Column({ type: 'boolean', default: true })
    is_qa_enabled!: boolean;

    @CreateDateColumn({ type: 'timestamptz' })
    created_at!: Date;

    @OneToOne(() => RouteRequirements, (req) => req.route)
    requirements?: RouteRequirements;

    @OneToOne(() => RouteStats, (stats) => stats.route)
    stats?: RouteStats;
}
