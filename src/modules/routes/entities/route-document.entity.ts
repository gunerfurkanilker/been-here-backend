import {
    Column,
    CreateDateColumn,
    Entity,
    Index,
    PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Rota sahibine özel (private) seyahat evrakları (uçak bileti, otel rezervasyonu, vize/sigorta PDF veya görseli).
 * Hiçbir koşulda başka kullanıcılara, public keşif akışına veya fork edilen rotalara açılmaz.
 */
@Entity('route_documents')
export class RouteDocument {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column('uuid')
    @Index()
    route_id!: string;

    @Column('uuid')
    @Index()
    user_id!: string;

    @Column({ type: 'varchar', length: 150 })
    title!: string;

    @Column({ type: 'varchar', length: 255 })
    file_name!: string;

    @Column({ type: 'varchar', length: 100 })
    mime_type!: string;

    @Column({ type: 'int', nullable: true })
    file_size_bytes!: number | null;

    @Column({ type: 'varchar', length: 500 })
    storage_key!: string;

    @Column({ type: 'boolean', default: true })
    is_private!: boolean;

    @CreateDateColumn({ type: 'timestamptz' })
    created_at!: Date;
}
