/**
 * Metin normalizasyon seçenekleri.
 */
export interface NormalizeTextOptions {
    /** Metni büyük harfe dönüştürür. */
    uppercase?: boolean;
    /** Metni küçük harfe dönüştürür. */
    lowercase?: boolean;
}

/**
 * Metni kırpar; boş, `null` veya `undefined` ise `null` döndürür.
 * İsteğe bağlı olarak büyük veya küçük harfe dönüştürür.
 */
export function normalizeNullableText(
    value?: string | null,
    options?: NormalizeTextOptions,
): string | null {
    if (value === null || value === undefined) {
        return null;
    }

    const trimmed = value.trim();
    if (trimmed.length === 0) {
        return null;
    }

    if (options?.uppercase) {
        return trimmed.toUpperCase();
    }

    if (options?.lowercase) {
        return trimmed.toLowerCase();
    }

    return trimmed;
}

/**
 * Dizi içindeki tekrar eden öğeleri eklenme sırasını koruyarak temizler.
 * Dizi değilse veya boşsa boş dizi döndürür.
 */
export function deduplicateArray<T>(values?: readonly T[] | null): T[] {
    if (!Array.isArray(values) || values.length === 0) {
        return [];
    }

    return Array.from(new Set<T>(values as readonly T[]));
}
