import {
    Column,
    Entity,
    Index,
    JoinColumn,
    OneToOne,
    PrimaryColumn,
} from 'typeorm';
import {
    RouteAccommodationType,
    RouteTransportType,
} from '../../../common/enums';
import { Route } from './route.entity';

@Entity('route_requirements')
export class RouteRequirements {
    @PrimaryColumn('uuid')
    route_id!: string;

    @OneToOne(() => Route, (route) => route.requirements, {
        onDelete: 'CASCADE',
    })
    @JoinColumn({ name: 'route_id' })
    route?: Route;

    // Yolculuk başlangıç noktası (ISO ülke kodu ve şehir adı — Örn: "TR", "İstanbul")
    @Column({ type: 'varchar', length: 10, nullable: true })
    departure_country_code!: string | null;

    @Column({ type: 'varchar', length: 120, nullable: true })
    departure_city!: string | null;

    // Seyahatin kaç yetişkin ve kaç çocuk ile yapıldığı + toplam kişi sayısı
    @Column({ type: 'int', default: 1 })
    adults_count!: number;

    @Column({ type: 'int', default: 0 })
    children_count!: number;

    @Column({ type: 'int', default: 1 })
    travelers_count!: number;

    // 3 aşamalı rota akışında seçilen çoklu konaklama ve ulaşım türleri
    @Column({ type: 'jsonb', default: [] })
    accommodation_types!: RouteAccommodationType[];

    @Column({ type: 'jsonb', default: [] })
    transport_types!: RouteTransportType[];

    // Hızlı Yayınlama Modalı (Smart Expense) ve Rota Planlama bütçe verileri
    @Column({ type: 'boolean', default: true })
    is_budget_enabled!: boolean;

    @Column({ type: 'varchar', length: 3, default: 'TRY' })
    currency!: string;

    @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
    estimated_min_budget!: number | null;

    @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
    estimated_min_budget_usd!: number | null;

    @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
    estimated_total_budget!: number | null;

    // Global karşılaştırma ve çoklu döviz gösterimi için USD bazlı karşılık
    @Index()
    @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
    estimated_total_budget_usd!: number | null;

    // Kategori bazlı yuvarlak bütçe: { "food": 1500, "activity": 500, "stay": 3000 }
    @Column({ type: 'jsonb', default: {} })
    budget_breakdown!: Record<string, number>;
}
