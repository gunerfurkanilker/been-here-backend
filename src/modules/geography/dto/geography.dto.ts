import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsIn,
    IsInt,
    IsOptional,
    IsString,
    Max,
    MaxLength,
    Min,
} from 'class-validator';

export class GeographyTreeQueryDto {
    @ApiPropertyOptional({
        description: 'Dil kodu (örn. tr, en)',
        default: 'tr',
        example: 'tr',
    })
    @IsOptional()
    @IsString()
    @MaxLength(16)
    lang?: string = 'tr';

    @ApiPropertyOptional({
        description:
            'Kıta, bölge, ülke veya şehir adı/kodu araması (çoklu dil uyumlu)',
        example: 'Balkans',
    })
    @IsOptional()
    @IsString()
    @MaxLength(120)
    q?: string;

    @ApiPropertyOptional({
        description: 'Sayımlarda odaklanılacak kapsam',
        enum: ['all', 'places', 'routes'],
        default: 'all',
    })
    @IsOptional()
    @IsIn(['all', 'places', 'routes'])
    scope?: 'all' | 'places' | 'routes' = 'all';
}

export class SearchGeographyQueryDto {
    @ApiPropertyOptional({
        description:
            'Aranacak coğrafi terim (örn. Balkanlar, Balkans, Rome, Roma, İstanbul)',
        example: 'Balkanlar',
    })
    @IsOptional()
    @IsString()
    @MaxLength(120)
    q?: string;

    @ApiPropertyOptional({
        description: 'Sonuç isimlerinin döndürüleceği dil kodu (örn. tr, en)',
        default: 'tr',
        example: 'tr',
    })
    @IsOptional()
    @IsString()
    @MaxLength(16)
    lang?: string = 'tr';

    @ApiPropertyOptional({
        description: 'Maksimum sonuç sayısı',
        default: 30,
        minimum: 1,
        maximum: 100,
    })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    limit?: number = 30;
}

export class ListContinentsQueryDto {
    @ApiPropertyOptional({
        description: 'Dil kodu (örn. tr, en)',
        default: 'tr',
        example: 'tr',
    })
    @IsOptional()
    @IsString()
    @MaxLength(16)
    lang?: string = 'tr';
}

export class ListRegionsQueryDto {
    @ApiPropertyOptional({
        description:
            'Virgülle ayrılmış çoklu kıta kodları veya adları (örn. EUROPE,ASIA veya europe,Avrupa)',
        example: 'EUROPE,ASIA',
    })
    @IsOptional()
    @IsString()
    @MaxLength(256)
    continents?: string;

    @ApiPropertyOptional({
        description: 'Dil kodu (örn. tr, en)',
        default: 'tr',
        example: 'tr',
    })
    @IsOptional()
    @IsString()
    @MaxLength(16)
    lang?: string = 'tr';

    @ApiPropertyOptional({
        description: 'Bölge adı veya kodu araması (çoklu dil uyumlu)',
        example: 'Balkanlar',
    })
    @IsOptional()
    @IsString()
    @MaxLength(120)
    q?: string;
}

export class ListCountriesQueryDto {
    @ApiPropertyOptional({
        description: 'Kıta kodu veya adı (örn. EUROPE, Avrupa, ASIA)',
        example: 'EUROPE',
    })
    @IsOptional()
    @IsString()
    @MaxLength(64)
    continent?: string;

    @ApiPropertyOptional({
        description:
            'Virgülle ayrılmış çoklu kıta kodları veya adları (örn. EUROPE,ASIA)',
        example: 'EUROPE,ASIA',
    })
    @IsOptional()
    @IsString()
    @MaxLength(256)
    continents?: string;

    @ApiPropertyOptional({
        description:
            'Virgülle ayrılmış çoklu bölge id/code değerleri (örn. western_europe,east_asia)',
        example: 'western_europe,east_asia',
    })
    @IsOptional()
    @IsString()
    @MaxLength(512)
    regions?: string;

    @ApiPropertyOptional({
        description:
            "'true' gönderilirse her ülkenin yerelleştirilmiş cities dizisi de döner",
        enum: ['true', 'false'],
        example: 'true',
    })
    @IsOptional()
    @IsIn(['true', 'false'])
    include_cities?: string;

    @ApiPropertyOptional({
        description: 'Dil kodu (örn. tr, en)',
        default: 'tr',
        example: 'tr',
    })
    @IsOptional()
    @IsString()
    @MaxLength(16)
    lang?: string = 'tr';

    @ApiPropertyOptional({
        description:
            'Ülke adı, kodu, alias veya (include_cities=true ise) şehir adı araması',
        example: 'İtalya',
    })
    @IsOptional()
    @IsString()
    @MaxLength(120)
    q?: string;
}

export class ListCitiesQueryDto {
    @ApiPropertyOptional({
        description: 'ISO-2 ülke kodu (örn. TR, IT, GR)',
        example: 'TR',
    })
    @IsOptional()
    @IsString()
    @MaxLength(32)
    country_code?: string;

    @ApiPropertyOptional({
        description:
            'Virgülle ayrılmış çoklu ISO-2 ülke kodları (örn. TR,ES,IT)',
        example: 'TR,ES,IT',
    })
    @IsOptional()
    @IsString()
    @MaxLength(512)
    country_codes?: string;

    @ApiPropertyOptional({
        description:
            'Virgülle ayrılmış çoklu bölge id/code değerleri (örn. western_europe,east_asia)',
        example: 'western_europe,east_asia',
    })
    @IsOptional()
    @IsString()
    @MaxLength(512)
    regions?: string;

    @ApiPropertyOptional({
        description:
            'Virgülle ayrılmış çoklu kıta kodları veya adları (örn. EUROPE,ASIA)',
        example: 'EUROPE,ASIA',
    })
    @IsOptional()
    @IsString()
    @MaxLength(256)
    continents?: string;

    @ApiPropertyOptional({
        description: 'Dil kodu (örn. tr, en)',
        default: 'tr',
        example: 'tr',
    })
    @IsOptional()
    @IsString()
    @MaxLength(16)
    lang?: string = 'tr';

    @ApiPropertyOptional({
        description: 'Şehir adı araması (çoklu dil uyumlu)',
        example: 'Rome',
    })
    @IsOptional()
    @IsString()
    @MaxLength(120)
    q?: string;
}

export class ListDistrictsQueryDto {
    @ApiPropertyOptional({
        description: 'ISO-2 ülke kodu (örn. TR, ES)',
        example: 'TR',
    })
    @IsOptional()
    @IsString()
    @MaxLength(32)
    country_code?: string;

    @ApiPropertyOptional({
        description: 'Şehir slug (örn. tr:izmir, tr:aydin)',
        example: 'tr:izmir',
    })
    @IsOptional()
    @IsString()
    @MaxLength(128)
    city_slug?: string;

    @ApiPropertyOptional({
        description: 'İlçe adı araması (çoklu dil uyumlu)',
        example: 'Selçuk',
    })
    @IsOptional()
    @IsString()
    @MaxLength(120)
    q?: string;

    @ApiPropertyOptional({
        description: 'Dil kodu (örn. tr, en)',
        default: 'tr',
        example: 'tr',
    })
    @IsOptional()
    @IsString()
    @MaxLength(16)
    lang?: string = 'tr';
}
