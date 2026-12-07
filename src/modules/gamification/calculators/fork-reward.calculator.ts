/**
 * Kaynak rotadan kopyalanan (fork) durak sayısına göre ödül puanı kademe yapılandırması.
 */
export interface ForkRewardTiers {
    tier1Points?: number;
    tier2Points?: number;
    tier3Points?: number;
    bonusPerExtraStop?: number;
}

/**
 * Kaynak rotadan kopyalanan toplam durak sayısına göre fork ödül puanını hesaplar.
 *
 * Varsayılan kademeler:
 * - `0` ve altı: `0`
 * - `1-3` durak: `+5`
 * - `4-6` durak: `+15`
 * - `7-9` durak: `+25`
 * - `10+` durak: `+25 + (n - 9) * 2`
 */
export function calculateForkRewardPoints(
    totalForkedStopsFromSource: number,
    tiers?: ForkRewardTiers,
): number {
    if (totalForkedStopsFromSource <= 0) {
        return 0;
    }

    const tier1 = tiers?.tier1Points ?? 5;
    const tier2 = tiers?.tier2Points ?? 15;
    const tier3 = tiers?.tier3Points ?? 25;
    const bonusPerExtra = tiers?.bonusPerExtraStop ?? 2;

    if (totalForkedStopsFromSource <= 3) {
        return tier1;
    }
    if (totalForkedStopsFromSource <= 6) {
        return tier2;
    }
    if (totalForkedStopsFromSource <= 9) {
        return tier3;
    }

    return tier3 + (totalForkedStopsFromSource - 9) * bonusPerExtra;
}
