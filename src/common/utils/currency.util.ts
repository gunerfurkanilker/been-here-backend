import { BASELINE_USD_EXCHANGE_RATES } from '../constants/geography.constants';

/**
 * Veritabanı veya harici kur kaynağından USD bazlı döviz kuru sağlayan yapısal arayüz.
 * `common` katmanının özellik modüllerine (`GeographyModule` vb.) bağımlı kalmaması için kullanılır.
 */
export interface UsdRateProvider {
    getRatePerUsd(currencyCode: string): Promise<number | null>;
}

/**
 * Baz kur tablosunda (`BASELINE_USD_EXCHANGE_RATES`) bulunmayan para birimleri
 * veya acil durumlar için kullanılan geriye dönük (fallback) USD çarpanları.
 */
export const FALLBACK_RATES_TO_USD: Record<string, number> = {
    USD: 1,
    EUR: 1.08,
    GBP: 1.27,
    TRY: 0.029,
};

/**
 * Verilen tutarı senkron olarak USD cinsine dönüştürür.
 *
 * Öncelik sırası:
 * 1. `options.explicitUsd` (açıkça belirtilmiş USD tutarı varsa doğrudan döndürülür)
 * 2. `options.ratePerUsd` (dışarıdan geçilen güncel `1 USD = X birim` kuru)
 * 3. `BASELINE_USD_EXCHANGE_RATES[code].rate_per_usd` (statik coğrafya baz kur kataloğu)
 * 4. `FALLBACK_RATES_TO_USD` (son çare çarpanı; bilinmeyen kodlarda `0.029`)
 */
export function convertAmountToUsd(
    amount: number | null,
    currency: string,
    options?: { explicitUsd?: number; ratePerUsd?: number | null },
): number | null {
    if (options?.explicitUsd !== undefined && options?.explicitUsd !== null) {
        return options.explicitUsd;
    }

    if (amount === null || amount === undefined) {
        return null;
    }

    const code = (currency ?? 'USD').trim().toUpperCase();
    if (code === 'USD') {
        return Number(Number(amount).toFixed(2));
    }

    const ratePerUsd =
        options?.ratePerUsd && options.ratePerUsd > 0
            ? options.ratePerUsd
            : (BASELINE_USD_EXCHANGE_RATES[code]?.rate_per_usd ?? null);

    if (ratePerUsd && ratePerUsd > 0) {
        return Number((Number(amount) / ratePerUsd).toFixed(2));
    }

    const factor = FALLBACK_RATES_TO_USD[code] ?? 0.029;
    return Number((Number(amount) * factor).toFixed(2));
}

/**
 * Opsiyonel asenkron kur sağlayıcısı (`rateProvider`) kullanarak tutarı USD cinsine çözümler.
 *
 * Öncelik sırası:
 * `explicitUsd -> rateProvider (DB exchange_rates / baseline) -> BASELINE_USD_EXCHANGE_RATES -> fallback`
 *
 * `explicitUsd` mevcutsa, `amount` null/undefined ise veya para birimi `USD` ise
 * `rateProvider.getRatePerUsd` çağrılmadan kısa devre (short-circuit) yapılır.
 */
export async function resolveAmountToUsd(
    amount: number | null,
    currency: string,
    options?: { explicitUsd?: number; rateProvider?: UsdRateProvider | null },
): Promise<number | null> {
    if (options?.explicitUsd !== undefined && options?.explicitUsd !== null) {
        return options.explicitUsd;
    }

    if (amount === null || amount === undefined) {
        return null;
    }

    const code = (currency ?? 'USD').trim().toUpperCase();
    if (code === 'USD') {
        return Number(Number(amount).toFixed(2));
    }

    const ratePerUsd = options?.rateProvider
        ? await options.rateProvider.getRatePerUsd(code)
        : null;

    return convertAmountToUsd(amount, code, { ratePerUsd });
}
