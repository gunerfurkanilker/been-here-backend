import { Transform } from 'class-transformer';
import {
    deduplicateArray,
    normalizeNullableText,
} from '../utils/normalization.util';

/**
 * Metin alanını kırpar ve boşsa `null` değerine çevirir.
 * Kısmi PATCH güvenliği için `undefined` alanları korur;
 * string olmayan değerleri ise `class-validator` (`400 Bad Request`) yakalasın diye olduğu gibi geçirir.
 */
export function TrimToNull(): PropertyDecorator {
    return Transform(({ value }: { value: unknown }) => {
        if (value === undefined) return undefined;
        if (value === null) return null;
        if (typeof value !== 'string') return value;
        return normalizeNullableText(value);
    });
}

/**
 * Metin kodunu kırpar, büyük harfe çevirir ve boşsa `null` değerine çevirir.
 * Kısmi PATCH güvenliği için `undefined` alanları korur;
 * string olmayan değerleri ise `class-validator` (`400 Bad Request`) yakalasın diye olduğu gibi geçirir.
 */
export function UppercaseCode(): PropertyDecorator {
    return Transform(({ value }: { value: unknown }) => {
        if (value === undefined) return undefined;
        if (value === null) return null;
        if (typeof value !== 'string') return value;
        return normalizeNullableText(value, { uppercase: true });
    });
}

/**
 * Dizi içindeki tekrar eden öğeleri eklenme sırasını koruyarak temizler.
 * Kısmi PATCH güvenliği için `undefined` alanları korur;
 * dizi olmayan değerleri ise `class-validator` (`400 Bad Request`) yakalasın diye olduğu gibi geçirir.
 */
export function DeduplicateArray(): PropertyDecorator {
    return Transform(({ value }: { value: unknown }) => {
        if (value === undefined) return undefined;
        if (!Array.isArray(value)) return value;
        return deduplicateArray<unknown>(value as readonly unknown[]);
    });
}
