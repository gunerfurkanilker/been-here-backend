import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import {
    IsArray,
    IsOptional,
    IsString,
    ValidateIf,
    validate,
} from 'class-validator';
import {
    DeduplicateArray,
    TrimToNull,
    UppercaseCode,
} from '../decorators/transform.decorators';
import { deduplicateArray, normalizeNullableText } from './normalization.util';

class SamplePatchDto {
    @TrimToNull()
    @ValidateIf((_, v) => v !== null)
    @IsOptional()
    @IsString()
    title?: string | null;

    @UppercaseCode()
    @ValidateIf((_, v) => v !== null)
    @IsOptional()
    @IsString()
    countryCode?: string | null;

    @DeduplicateArray()
    @IsOptional()
    @IsArray()
    tags?: string[];
}

describe('normalization.util', () => {
    describe('normalizeNullableText', () => {
        it('returns null for null, undefined, and whitespace-only strings', () => {
            expect(normalizeNullableText(null)).toBeNull();
            expect(normalizeNullableText(undefined)).toBeNull();
            expect(normalizeNullableText('   ')).toBeNull();
        });

        it('trims whitespace by default', () => {
            expect(normalizeNullableText('  İstanbul  ')).toBe('İstanbul');
        });

        it('supports uppercase and lowercase options', () => {
            expect(
                normalizeNullableText('  İstanbul  ', { uppercase: true }),
            ).toBe('İSTANBUL');
            expect(
                normalizeNullableText('  İstanbul  ', { lowercase: true }),
            ).toBe('i̇stanbul');
        });
    });

    describe('deduplicateArray', () => {
        it('returns empty array for null, undefined, and empty arrays', () => {
            expect(deduplicateArray(null)).toEqual([]);
            expect(deduplicateArray(undefined)).toEqual([]);
            expect(deduplicateArray([])).toEqual([]);
        });

        it('removes duplicates while preserving insertion order', () => {
            expect(deduplicateArray(['b', 'a', 'b', 'c', 'a'])).toEqual([
                'b',
                'a',
                'c',
            ]);
        });
    });
});

describe('transform.decorators', () => {
    it('preserves undefined for omitted fields during partial PATCH', async () => {
        const dto = plainToInstance(SamplePatchDto, {});
        const errors = await validate(dto);

        expect(errors).toHaveLength(0);
        expect(dto.title).toBeUndefined();
        expect(dto.countryCode).toBeUndefined();
        expect(dto.tags).toBeUndefined();
    });

    it('normalizes whitespace strings to null and uppercases countryCode', async () => {
        const dto = plainToInstance(SamplePatchDto, {
            title: '   ',
            countryCode: '  tr  ',
            tags: ['nature', 'food', 'nature', 'history', 'food'],
        });
        const errors = await validate(dto);

        expect(errors).toHaveLength(0);
        expect(dto.title).toBeNull();
        expect(dto.countryCode).toBe('TR');
        expect(dto.tags).toEqual(['nature', 'food', 'history']);
    });

    it('normalizes whitespace-only uppercase code to null and passes validation', async () => {
        const dto = plainToInstance(SamplePatchDto, {
            title: '  Kapadokya  ',
            countryCode: '   ',
        });
        const errors = await validate(dto);

        expect(errors).toHaveLength(0);
        expect(dto.title).toBe('Kapadokya');
        expect(dto.countryCode).toBeNull();
    });

    it('passes invalid non-string and non-array types through to class-validator', async () => {
        const dto = plainToInstance(SamplePatchDto, {
            title: 123,
            countryCode: 456,
            tags: 'oops',
        });
        const errors = await validate(dto);

        expect(errors).toHaveLength(3);

        const titleError = errors.find((e) => e.property === 'title');
        const countryCodeError = errors.find(
            (e) => e.property === 'countryCode',
        );
        const tagsError = errors.find((e) => e.property === 'tags');

        expect(titleError?.constraints).toHaveProperty('isString');
        expect(countryCodeError?.constraints).toHaveProperty('isString');
        expect(tagsError?.constraints).toHaveProperty('isArray');
    });
});
