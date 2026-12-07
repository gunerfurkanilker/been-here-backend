import {
    Column,
    Entity,
    Index,
    JoinColumn,
    OneToOne,
    PrimaryColumn,
} from 'typeorm';
import { Route } from './route.entity';

@Entity('route_stats')
export class RouteStats {
    @PrimaryColumn('uuid')
    route_id!: string;

    @OneToOne(() => Route, (route) => route.stats, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'route_id' })
    route?: Route;

    // İstatistikler (Gamification çarpanları için)
    @Index()
    @Column({ type: 'int', default: 0 })
    fork_count!: number;

    @Column({ type: 'int', default: 0 })
    swipe_right_count!: number;

    @Column({ type: 'int', default: 0 })
    swipe_left_count!: number;
}
