import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity('exchange_rates')
export class GeoExchangeRate {
    @PrimaryColumn({ type: 'varchar', length: 8 })
    code!: string;

    @Column({ type: 'varchar', length: 12 })
    symbol!: string;

    @Column({ type: 'varchar', length: 80 })
    name_tr!: string;

    @Column({
        type: 'decimal',
        precision: 18,
        scale: 6,
        transformer: {
            to: (value: number) => value,
            from: (value: string | number | null) =>
                value === null || value === undefined ? 0 : Number(value),
        },
    })
    rate_per_usd!: number;

    @Column({ type: 'varchar', length: 40, default: 'seed' })
    source!: string;

    @Column({ type: 'timestamptz' })
    fetched_at!: Date;

    @UpdateDateColumn({ type: 'timestamptz' })
    updated_at!: Date;
}
