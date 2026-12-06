import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
    BASELINE_USD_EXCHANGE_RATES,
    CONTINENT_LABELS,
    COUNTRIES_CATALOG,
    ContinentCode,
    DEFAULT_CURRENCY,
    SUB_REGIONS_CATALOG,
    SelectableContinentCode,
    parseMultiContinentFilter,
    resolveCountryCurrency,
    resolveCountryHemisphere,
    resolveCountryMetadata,
    resolveRegionMetadata,
} from '../../common/constants/geography.constants';
import { Hemisphere, PlaceStatus, RouteStatus } from '../../common/enums';
import { Place } from '../places/entities/place.entity';
import { Route } from '../routes/entities/route.entity';
import {
    GeographyTreeQueryDto,
    ListCitiesQueryDto,
    ListContinentsQueryDto,
    ListCountriesQueryDto,
    ListDistrictsQueryDto,
    ListRegionsQueryDto,
    SearchGeographyQueryDto,
} from './dto/geography.dto';
import { GeoCity } from './entities/geo-city.entity';
import { GeoContinent } from './entities/geo-continent.entity';
import { GeoCountry } from './entities/geo-country.entity';
import { GeoDistrict } from './entities/geo-district.entity';
import { GeoExchangeRate } from './entities/geo-exchange-rate.entity';
import { GeoRegion } from './entities/geo-region.entity';

export interface GeographyDistrictDto {
    id: string;
    slug: string;
    city_slug: string;
    country_code: string;
    name: string;
    default_name: string;
    name_translations: Record<string, string>;
    image_url: string | null;
    is_popular: boolean;
    places_count: number;
}

export interface GeographyCityDto {
    id: string;
    slug: string;
    country_code: string;
    name: string;
    default_name: string;
    name_translations: Record<string, string>;
    image_url: string | null;
    is_popular: boolean;
    places_count: number;
    routes_count: number;
    districts?: GeographyDistrictDto[];
}

export interface GeographyCountryDto {
    id: string;
    code: string;
    continent_code: string;
    hemisphere: Hemisphere;
    name: string;
    default_name: string;
    name_translations: Record<string, string>;
    aliases: string[];
    flag_emoji: string;
    currency_code: string;
    currency_symbol: string;
    currency_name_tr: string;
    image_url: string | null;
    places_count: number;
    routes_count: number;
    cities: GeographyCityDto[];
}

export interface GeographyRegionDto {
    id: string;
    uuid: string;
    code: string;
    continent_code: string;
    name: string;
    default_name: string;
    name_translations: Record<string, string>;
    image_url: string | null;
    country_codes: string[];
    country_names: string[];
    places_count: number;
    routes_count: number;
}

export interface GeographyContinentDto {
    id: string;
    code: string;
    name: string;
    default_name: string;
    name_translations: Record<string, string>;
    image_url: string | null;
    places_count: number;
    routes_count: number;
    regions: GeographyRegionDto[];
    countries: GeographyCountryDto[];
}

export interface GeographyContinentSummaryDto {
    id: string;
    code: string;
    name: string;
    default_name: string;
    name_translations: Record<string, string>;
    image_url: string | null;
    regions_count: number;
    countries_count: number;
    places_count: number;
    routes_count: number;
}

export interface GeographyEnrichedRegionDto extends GeographyRegionDto {
    continent_name: string;
}

export interface GeographyRegionsGroupDto {
    continent_code: string;
    continent_name: string;
    regions: GeographyEnrichedRegionDto[];
}

export interface GeographyCountryCitySummaryDto {
    id: string;
    slug: string;
    country_code: string;
    name: string;
    localized_name: string;
    default_name: string;
    name_translations: Record<string, string>;
    image_url: string | null;
    is_popular: boolean;
    places_count: number;
    routes_count: number;
}

export interface GeographyListedCountryDto extends Omit<
    GeographyCountryDto,
    'cities'
> {
    region_ids: string[];
    region_names: string[];
    cities?: GeographyCountryCitySummaryDto[];
}

export interface GeographyCountriesGroupDto {
    region_id: string;
    region_code: string;
    region_name: string;
    continent_code: string;
    continent_name: string;
    countries: GeographyListedCountryDto[];
}

export interface GeographySearchResultItem {
    type: 'district' | 'city' | 'country' | 'region' | 'continent';
    id: string;
    code: string;
    name: string;
    default_name: string;
    name_translations: Record<string, string>;
    subtitle: string;
    continent_code: string | null;
    country_code: string | null;
    region_code: string | null;
    city_name: string | null;
    city_slug?: string | null;
    district_name?: string | null;
    hemisphere?: Hemisphere | null;
    flag_emoji: string | null;
    currency_code?: string | null;
    currency_symbol?: string | null;
    currency_name_tr?: string | null;
    image_url: string | null;
}

export interface ExchangeRateDto {
    code: string;
    symbol: string;
    name_tr: string;
    rate_per_usd: number;
    source: string;
    fetched_at: Date;
}

export interface ExchangeRatesResponseDto {
    base: 'USD';
    fetched_at: Date;
    source: string;
    rates: ExchangeRateDto[];
}

interface AggregatedStats {
    totalPlaces: number;
    totalRoutes: number;
    countryPlacesCount: Map<string, number>;
    countryRoutesCount: Map<string, number>;
    continentRoutesCount: Map<string, number>;
    cityPlacesCount: Map<string, number>;
    cityRoutesCount: Map<string, number>;
    districtPlacesCount: Map<string, number>;
    cityPhotoBySlug: Map<string, string>;
    districtPhotoBySlug: Map<string, string>;
    countryPhotoFallbackByCode: Map<string, string>;
    dynamicCitiesByCountry: Map<
        string,
        Map<
            string,
            { name: string; places_count: number; routes_count: number }
        >
    >;
}

const CONTINENT_ORDER: ContinentCode[] = [
    'GLOBAL',
    'EUROPE',
    'ASIA',
    'NORTH_AMERICA',
    'SOUTH_AMERICA',
    'AFRICA',
    'OCEANIA',
];

const EXCHANGE_RATE_FETCH_TIMEOUT_MS = 4000;
const PRIMARY_EXCHANGE_RATE_API_URL = 'https://open.er-api.com/v6/latest/USD';
const FALLBACK_EXCHANGE_RATE_API_URL =
    'https://api.frankfurter.app/latest?from=USD';

@Injectable()
export class GeographyService implements OnModuleInit {
    private readonly logger = new Logger(GeographyService.name);
    private refreshRatesPromise: Promise<boolean> | null = null;

    constructor(
        @InjectRepository(GeoContinent)
        private readonly continentRepo: Repository<GeoContinent>,
        @InjectRepository(GeoRegion)
        private readonly regionRepo: Repository<GeoRegion>,
        @InjectRepository(GeoCountry)
        private readonly countryRepo: Repository<GeoCountry>,
        @InjectRepository(GeoCity)
        private readonly cityRepo: Repository<GeoCity>,
        @InjectRepository(GeoDistrict)
        private readonly districtRepo: Repository<GeoDistrict>,
        @InjectRepository(Place)
        private readonly placeRepo: Repository<Place>,
        @InjectRepository(Route)
        private readonly routeRepo: Repository<Route>,
        @Optional()
        @InjectRepository(GeoExchangeRate)
        private readonly exchangeRateRepo?: Repository<GeoExchangeRate>,
    ) {}

    async onModuleInit(): Promise<void> {
        const isDbConnected = Boolean(
            this.continentRepo?.manager?.connection?.isInitialized,
        );
        if (!isDbConnected) {
            return;
        }

        try {
            await this.seedGeographyCatalog();
            await this.seedBaselineExchangeRates();
            await this.backfillGeographyFromExistingPlaces();
        } catch (error) {
            this.logger.warn(
                `Geography catalog seed/backfill skipped on startup: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
        }

        if (!this.isTestEnvironment() && typeof fetch === 'function') {
            void this.refreshExchangeRatesIfStale().catch((error) => {
                this.logger.warn(
                    `Background exchange rate refresh failed: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
            });
        }
    }

    /**
     * Katalogdaki kıta, alt bölge, ülke, şehir ve ilçeleri idempotent şekilde PostgreSQL'e yazar/günceller.
     */
    async seedGeographyCatalog(): Promise<{
        continents: number;
        countries: number;
        regions: number;
        cities: number;
        districts: number;
    }> {
        // 1. Kıtalar
        const existingContinents = await this.continentRepo.find();
        const continentMap = new Map<string, GeoContinent>(
            existingContinents.map((c) => [c.code.toUpperCase(), c]),
        );

        const continentEntitiesToSave: GeoContinent[] = [];
        const seenContinentCodes = new Set<string>();
        for (let i = 0; i < CONTINENT_ORDER.length; i++) {
            const code = CONTINENT_ORDER[i];
            seenContinentCodes.add(code);
            const meta = CONTINENT_LABELS[code];
            const existing = continentMap.get(code);
            const entity = existing ?? this.continentRepo.create({ code });
            entity.code = code;
            entity.default_name = meta.name_tr;
            entity.name_translations = {
                ...(existing?.name_translations ?? {}),
                tr: meta.name_tr,
                en: meta.name_en,
            };
            entity.image_url =
                this.sanitizeDynamicImageUrl(existing?.image_url) ??
                this.sanitizeDynamicImageUrl(meta.image_url);
            entity.display_order = i;
            entity.is_selectable = code !== 'GLOBAL';
            continentEntitiesToSave.push(entity);
        }
        for (const existing of existingContinents) {
            const code = existing.code.toUpperCase();
            if (
                !seenContinentCodes.has(code) &&
                this.isStaticPlaceholderImageUrl(existing.image_url)
            ) {
                existing.image_url = null;
                continentEntitiesToSave.push(existing);
            }
        }
        const savedContinents = await this.continentRepo.save(
            continentEntitiesToSave,
        );
        for (const c of savedContinents) {
            continentMap.set(c.code.toUpperCase(), c);
        }

        // 2. Ülkeler
        const existingCountries = await this.countryRepo.find();
        const countryMap = new Map<string, GeoCountry>(
            existingCountries.map((c) => [c.code.toUpperCase(), c]),
        );

        const countryEntitiesToSave: GeoCountry[] = [];
        const seenCountryCodes = new Set<string>();
        for (let i = 0; i < COUNTRIES_CATALOG.length; i++) {
            const meta = COUNTRIES_CATALOG[i];
            const code = meta.code.toUpperCase();
            seenCountryCodes.add(code);
            const existing = countryMap.get(code);
            const entity = existing ?? this.countryRepo.create({ code });
            entity.code = code;
            entity.continent_code = meta.continent;
            entity.hemisphere = resolveCountryHemisphere(code, meta.continent);
            entity.default_name = meta.name_tr;
            entity.name_translations = {
                ...(existing?.name_translations ?? {}),
                tr: meta.name_tr,
                en: meta.name_en,
            };
            entity.aliases = meta.aliases ?? [];
            entity.flag_emoji = meta.flag_emoji;
            entity.currency_code = meta.currency_code;
            entity.currency_symbol = meta.currency_symbol;
            entity.currency_name_tr = meta.currency_name_tr;
            entity.image_url =
                this.sanitizeDynamicImageUrl(existing?.image_url) ??
                this.sanitizeDynamicImageUrl(meta.image_url);
            entity.display_order = i;
            countryEntitiesToSave.push(entity);
        }
        for (const existing of existingCountries) {
            const code = existing.code.toUpperCase();
            if (
                !seenCountryCodes.has(code) &&
                this.isStaticPlaceholderImageUrl(existing.image_url)
            ) {
                existing.image_url = null;
                countryEntitiesToSave.push(existing);
            }
        }
        const savedCountries = await this.countryRepo.save(
            countryEntitiesToSave,
        );
        for (const c of savedCountries) {
            countryMap.set(c.code.toUpperCase(), c);
        }

        // 3. Alt Bölgeler + geo_region_countries ara tablosu
        const existingRegions = await this.regionRepo.find({
            relations: ['countries'],
        });
        const regionMap = new Map<string, GeoRegion>(
            existingRegions.map((r) => [r.code, r]),
        );

        const regionEntitiesToSave: GeoRegion[] = [];
        const seenRegionCodes = new Set<string>();
        for (let i = 0; i < SUB_REGIONS_CATALOG.length; i++) {
            const meta = SUB_REGIONS_CATALOG[i];
            seenRegionCodes.add(meta.id);
            const existing = regionMap.get(meta.id);
            const entity =
                existing ?? this.regionRepo.create({ code: meta.id });
            entity.code = meta.id;
            entity.continent_code = meta.continent;
            entity.default_name = meta.name_tr;
            entity.name_translations = {
                ...(existing?.name_translations ?? {}),
                tr: meta.name_tr,
                en: meta.name_en,
            };
            entity.image_url =
                this.sanitizeDynamicImageUrl(existing?.image_url) ??
                this.sanitizeDynamicImageUrl(meta.image_url);
            entity.display_order = i;
            entity.countries = meta.country_codes
                .map((code) => countryMap.get(code.toUpperCase()))
                .filter((c): c is GeoCountry => Boolean(c));
            regionEntitiesToSave.push(entity);
        }
        for (const existing of existingRegions) {
            if (
                !seenRegionCodes.has(existing.code) &&
                this.isStaticPlaceholderImageUrl(existing.image_url)
            ) {
                existing.image_url = null;
                regionEntitiesToSave.push(existing);
            }
        }
        const savedRegions = await this.regionRepo.save(regionEntitiesToSave);

        // 4. Şehirler
        const existingCities = await this.cityRepo.find();
        const cityMap = new Map<string, GeoCity>(
            existingCities.map((c) => [c.slug, c]),
        );

        const cityEntitiesToSave: GeoCity[] = [];
        const seenSlugs = new Set<string>();
        for (const countryMeta of COUNTRIES_CATALOG) {
            const countryCode = countryMeta.code.toUpperCase();
            const cities = countryMeta.cities ?? [];
            for (let i = 0; i < cities.length; i++) {
                const cityMeta = cities[i];
                const slug = `${countryCode.toLowerCase()}:${this.normalizeKey(cityMeta.name)}`;
                if (seenSlugs.has(slug)) {
                    continue;
                }
                seenSlugs.add(slug);

                const existing = cityMap.get(slug);
                const entity = existing ?? this.cityRepo.create({ slug });
                const trName = cityMeta.name_translations?.tr ?? cityMeta.name;
                const enName = cityMeta.name_translations?.en ?? cityMeta.name;

                entity.slug = slug;
                entity.country_code = countryCode;
                entity.default_name = trName;
                entity.name_translations = {
                    ...(existing?.name_translations ?? {}),
                    ...(cityMeta.name_translations ?? {}),
                    tr: trName,
                    en: enName,
                };
                entity.image_url =
                    this.sanitizeDynamicImageUrl(existing?.image_url) ??
                    this.sanitizeDynamicImageUrl(cityMeta.image_url);
                entity.is_popular = Boolean(cityMeta.is_popular);
                entity.display_order = i;
                cityEntitiesToSave.push(entity);
            }
        }
        for (const existing of existingCities) {
            if (
                !seenSlugs.has(existing.slug) &&
                this.isStaticPlaceholderImageUrl(existing.image_url)
            ) {
                existing.image_url = null;
                cityEntitiesToSave.push(existing);
            }
        }
        const savedCities = await this.cityRepo.save(cityEntitiesToSave);

        // 5. Başlangıç İlçeleri (TR şehirlerinin popüler ilçeleri vb.)
        const existingDistricts = await this.districtRepo.find();
        const districtMap = new Map<string, GeoDistrict>(
            existingDistricts.map((d) => [d.slug, d]),
        );

        const districtEntitiesToSave: GeoDistrict[] = [];
        const seenDistrictSlugs = new Set<string>();
        for (const countryMeta of COUNTRIES_CATALOG) {
            const countryCode = countryMeta.code.toUpperCase();
            for (const cityMeta of countryMeta.cities ?? []) {
                const citySlug = `${countryCode.toLowerCase()}:${this.normalizeKey(cityMeta.name)}`;
                const districts = cityMeta.districts ?? [];
                for (let j = 0; j < districts.length; j++) {
                    const districtMeta = districts[j];
                    const districtSlug = `${citySlug}:${this.normalizeKey(districtMeta.name)}`;
                    if (seenDistrictSlugs.has(districtSlug)) {
                        continue;
                    }
                    seenDistrictSlugs.add(districtSlug);

                    const existing = districtMap.get(districtSlug);
                    const entity =
                        existing ??
                        this.districtRepo.create({ slug: districtSlug });
                    const trName =
                        districtMeta.name_translations?.tr ?? districtMeta.name;
                    const enName =
                        districtMeta.name_translations?.en ?? districtMeta.name;

                    entity.slug = districtSlug;
                    entity.city_slug = citySlug;
                    entity.country_code = countryCode;
                    entity.default_name = trName;
                    entity.name_translations = {
                        ...(existing?.name_translations ?? {}),
                        ...(districtMeta.name_translations ?? {}),
                        tr: trName,
                        en: enName,
                    };
                    entity.image_url =
                        this.sanitizeDynamicImageUrl(existing?.image_url) ??
                        this.sanitizeDynamicImageUrl(districtMeta.image_url);
                    entity.is_popular = Boolean(districtMeta.is_popular);
                    entity.display_order = j;
                    districtEntitiesToSave.push(entity);
                }
            }
        }
        for (const existing of existingDistricts) {
            if (
                !seenDistrictSlugs.has(existing.slug) &&
                this.isStaticPlaceholderImageUrl(existing.image_url)
            ) {
                existing.image_url = null;
                districtEntitiesToSave.push(existing);
            }
        }
        const savedDistricts = await this.districtRepo.save(
            districtEntitiesToSave,
        );

        this.logger.log(
            `Geography catalog seeded: ${savedContinents.length} continents, ${savedRegions.length} regions, ${savedCountries.length} countries, ${savedCities.length} cities, ${savedDistricts.length} districts.`,
        );

        return {
            continents: savedContinents.length,
            countries: savedCountries.length,
            regions: savedRegions.length,
            cities: savedCities.length,
            districts: savedDistricts.length,
        };
    }

    /**
     * Google Places veya mekan kaydı sırasında gelen ülke, il/şehir ve ilçe bilgisini
     * otomatik olarak `geo_countries`, `geo_cities` ve `geo_districts` tablolarına kaydeder/zenginleştirir.
     * Hata durumunda mekan kaydını bloklamaz.
     */
    async ensureGeographyFromPlace(input: {
        country_code?: string | null;
        country_name?: string | null;
        city?: string | null;
        district?: string | null;
        lang?: string;
        image_url?: string | null;
    }): Promise<void> {
        if (this.continentRepo?.manager?.connection?.isInitialized === false) {
            return;
        }
        if (
            typeof this.countryRepo?.find !== 'function' ||
            typeof this.cityRepo?.find !== 'function' ||
            typeof this.districtRepo?.find !== 'function'
        ) {
            return;
        }

        try {
            const lang = this.normalizeLang(input.lang);
            const rawCountryName = input.country_name?.trim() || null;
            const catalogCountry = resolveCountryMetadata(
                input.country_code || rawCountryName,
            );
            const rawCountryCode =
                catalogCountry?.code ??
                (input.country_code?.trim().length === 2
                    ? input.country_code.trim().toUpperCase()
                    : null);

            if (!rawCountryCode) {
                return;
            }

            const sanitizedInputImageUrl = this.sanitizeDynamicImageUrl(
                input.image_url,
            );

            // 1. Ülke kontrolü
            const rawCity = input.city?.trim();
            const allCountries = await this.countryRepo.find();
            let countryEntity =
                allCountries.find(
                    (c) => c.code.toUpperCase() === rawCountryCode,
                ) ?? null;

            if (!countryEntity) {
                const defaultCountryName =
                    rawCountryName || catalogCountry?.name_tr || rawCountryCode;
                const translations: Record<string, string> = {
                    [lang]: defaultCountryName,
                };
                if (catalogCountry) {
                    translations.tr = catalogCountry.name_tr;
                    translations.en = catalogCountry.name_en;
                }
                countryEntity = this.countryRepo.create({
                    code: rawCountryCode,
                    continent_code: catalogCountry?.continent ?? 'EUROPE',
                    hemisphere: resolveCountryHemisphere(
                        rawCountryCode,
                        catalogCountry?.continent ?? 'EUROPE',
                    ),
                    default_name: defaultCountryName,
                    name_translations: translations,
                    aliases: catalogCountry?.aliases ?? [],
                    flag_emoji: catalogCountry?.flag_emoji ?? '🏳️',
                    image_url:
                        sanitizedInputImageUrl ??
                        this.sanitizeDynamicImageUrl(catalogCountry?.image_url),
                    display_order: allCountries.length,
                });
                countryEntity = await this.countryRepo.save(countryEntity);
            } else {
                let countryDirty = false;
                if (
                    rawCountryName &&
                    !countryEntity.name_translations?.[lang]
                ) {
                    countryEntity.name_translations = {
                        ...(countryEntity.name_translations ?? {}),
                        [lang]: rawCountryName,
                    };
                    countryDirty = true;
                }
                const sanitizedExistingCountryImg =
                    this.sanitizeDynamicImageUrl(countryEntity.image_url);
                if (countryEntity.image_url !== sanitizedExistingCountryImg) {
                    countryEntity.image_url = sanitizedExistingCountryImg;
                    countryDirty = true;
                }
                if (
                    !rawCity &&
                    !countryEntity.image_url &&
                    sanitizedInputImageUrl
                ) {
                    countryEntity.image_url = sanitizedInputImageUrl;
                    countryDirty = true;
                }
                if (countryDirty) {
                    countryEntity = await this.countryRepo.save(countryEntity);
                }
            }

            // 2. İl / Şehir kontrolü
            if (!rawCity) {
                return;
            }

            const cityKey = this.normalizeKey(rawCity);
            if (!cityKey) {
                return;
            }

            const normCity = this.normalizeSearch(rawCity);
            const citySlugCandidate = `${rawCountryCode.toLowerCase()}:${cityKey}`;
            const allCities = await this.cityRepo.find();
            const countryCities = allCities.filter(
                (c) => c.country_code.toUpperCase() === rawCountryCode,
            );

            let cityEntity =
                countryCities.find(
                    (c) =>
                        c.slug === citySlugCandidate ||
                        this.normalizeSearch(c.default_name) === normCity ||
                        Object.values(c.name_translations ?? {}).some(
                            (val) => this.normalizeSearch(val) === normCity,
                        ),
                ) ?? null;

            if (!cityEntity) {
                cityEntity = this.cityRepo.create({
                    slug: citySlugCandidate,
                    country_code: rawCountryCode,
                    default_name: rawCity,
                    name_translations: {
                        [lang]: rawCity,
                    },
                    image_url:
                        sanitizedInputImageUrl ??
                        this.sanitizeDynamicImageUrl(countryEntity.image_url),
                    is_popular: false,
                    display_order: countryCities.length,
                });
                cityEntity = await this.cityRepo.save(cityEntity);
            } else {
                let dirty = false;
                if (!cityEntity.name_translations?.[lang]) {
                    cityEntity.name_translations = {
                        ...(cityEntity.name_translations ?? {}),
                        [lang]: rawCity,
                    };
                    dirty = true;
                }
                const sanitizedExistingCityImg = this.sanitizeDynamicImageUrl(
                    cityEntity.image_url,
                );
                if (cityEntity.image_url !== sanitizedExistingCityImg) {
                    cityEntity.image_url = sanitizedExistingCityImg;
                    dirty = true;
                }
                if (!cityEntity.image_url && sanitizedInputImageUrl) {
                    cityEntity.image_url = sanitizedInputImageUrl;
                    dirty = true;
                }
                if (dirty) {
                    cityEntity = await this.cityRepo.save(cityEntity);
                }
            }

            // Ülke image_url boşsa şehir/mekan fotoğrafını varsayılan olarak kaydet (admin verisini ezme)
            if (!this.sanitizeDynamicImageUrl(countryEntity.image_url)) {
                const defaultCountryImg =
                    this.sanitizeDynamicImageUrl(cityEntity.image_url) ??
                    sanitizedInputImageUrl;
                if (defaultCountryImg) {
                    countryEntity.image_url = defaultCountryImg;
                    countryEntity = await this.countryRepo.save(countryEntity);
                }
            }

            // 3. İlçe kontrolü
            const rawDistrict = input.district?.trim();
            if (!rawDistrict) {
                return;
            }

            const normDistrict = this.normalizeSearch(rawDistrict);
            if (!normDistrict || normDistrict === normCity) {
                return;
            }

            const districtKey = this.normalizeKey(rawDistrict);
            if (!districtKey) {
                return;
            }

            const districtSlugCandidate = `${cityEntity.slug}:${districtKey}`;
            const allDistricts = await this.districtRepo.find();
            const cityDistricts = allDistricts.filter(
                (d) => d.city_slug === cityEntity.slug,
            );

            let districtEntity =
                cityDistricts.find(
                    (d) =>
                        d.slug === districtSlugCandidate ||
                        this.normalizeSearch(d.default_name) === normDistrict ||
                        Object.values(d.name_translations ?? {}).some(
                            (val) => this.normalizeSearch(val) === normDistrict,
                        ),
                ) ?? null;

            if (!districtEntity) {
                districtEntity = this.districtRepo.create({
                    slug: districtSlugCandidate,
                    city_slug: cityEntity.slug,
                    country_code: rawCountryCode,
                    default_name: rawDistrict,
                    name_translations: {
                        [lang]: rawDistrict,
                    },
                    image_url:
                        sanitizedInputImageUrl ??
                        this.sanitizeDynamicImageUrl(cityEntity.image_url),
                    is_popular: false,
                    display_order: cityDistricts.length,
                });
                await this.districtRepo.save(districtEntity);
            } else {
                let districtDirty = false;
                if (!districtEntity.name_translations?.[lang]) {
                    districtEntity.name_translations = {
                        ...(districtEntity.name_translations ?? {}),
                        [lang]: rawDistrict,
                    };
                    districtDirty = true;
                }
                const sanitizedExistingDistrictImg =
                    this.sanitizeDynamicImageUrl(districtEntity.image_url);
                if (districtEntity.image_url !== sanitizedExistingDistrictImg) {
                    districtEntity.image_url = sanitizedExistingDistrictImg;
                    districtDirty = true;
                }
                if (!districtEntity.image_url && sanitizedInputImageUrl) {
                    districtEntity.image_url = sanitizedInputImageUrl;
                    districtDirty = true;
                }
                if (districtDirty) {
                    await this.districtRepo.save(districtEntity);
                }
            }
        } catch (error) {
            this.logger.warn(
                `ensureGeographyFromPlace failed silently: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
        }
    }

    private isStaticPlaceholderImageUrl(url?: string | null): boolean {
        if (!url) return false;
        return url.toLowerCase().includes('images.unsplash.com');
    }

    private sanitizeDynamicImageUrl(url?: string | null): string | null {
        const trimmed = url?.trim();
        if (!trimmed) return null;
        if (this.isStaticPlaceholderImageUrl(trimmed)) return null;
        return trimmed;
    }

    private resolveFirstPlacePhotoUrl(
        place: Partial<Pick<Place, 'photo_urls' | 'media_gallery'>>,
    ): string | null {
        if (Array.isArray(place.photo_urls)) {
            const firstPhotoUrl = place.photo_urls.find(
                (url): url is string =>
                    typeof url === 'string' && url.trim().length > 0,
            );
            if (firstPhotoUrl) {
                return firstPhotoUrl.trim();
            }
        }

        if (Array.isArray(place.media_gallery)) {
            const firstMedia = place.media_gallery.find(
                (item) =>
                    Boolean(item) &&
                    typeof item.url === 'string' &&
                    item.url.trim().length > 0,
            );
            if (firstMedia?.url) {
                return firstMedia.url.trim();
            }
        }

        return null;
    }

    private hasPlacePhoto(
        place: Partial<Pick<Place, 'photo_urls' | 'media_gallery'>>,
    ): boolean {
        return this.resolveFirstPlacePhotoUrl(place) !== null;
    }

    /**
     * Veritabanında mevcut aktif mekanların (country_code, city, district) kayıtlarını
     * tarayarak eksik il/şehir ve ilçeleri geo_cities / geo_districts tablolarına tamamlar.
     */
    async backfillGeographyFromExistingPlaces(): Promise<number> {
        if (typeof this.placeRepo?.find !== 'function') {
            return 0;
        }

        const places = await this.placeRepo.find({
            where: { status: PlaceStatus.ACTIVE },
            select: [
                'id',
                'country_code',
                'city',
                'district',
                'photo_urls',
                'media_gallery',
                'verified_hype_score',
            ],
            order: { verified_hype_score: 'DESC' },
        });

        const sortedPlaces = [...places].sort(
            (a, b) =>
                (b.verified_hype_score ?? 0) - (a.verified_hype_score ?? 0),
        );

        const seenLocations = new Set<string>();
        const placePhotoFallbackByCountry = new Map<string, string>();
        let processed = 0;

        for (const place of sortedPlaces) {
            if (!this.hasPlacePhoto(place)) {
                continue;
            }

            const rawCountryCode = place.country_code?.trim() ?? '';
            const resolvedCountryCode = rawCountryCode
                ? (resolveCountryMetadata(rawCountryCode)?.code ??
                  (rawCountryCode.length === 2
                      ? rawCountryCode.toUpperCase()
                      : null))
                : null;
            const firstPhotoUrl = this.sanitizeDynamicImageUrl(
                this.resolveFirstPlacePhotoUrl(place),
            );
            if (
                resolvedCountryCode &&
                firstPhotoUrl &&
                !placePhotoFallbackByCountry.has(resolvedCountryCode)
            ) {
                placePhotoFallbackByCountry.set(
                    resolvedCountryCode,
                    firstPhotoUrl,
                );
            }

            const city = place.city?.trim() ?? '';
            const district = place.district?.trim() ?? '';
            if (!rawCountryCode || (!city && !district)) {
                continue;
            }

            const dedupeKey = `${rawCountryCode.toUpperCase()}|${this.normalizeSearch(city)}|${this.normalizeSearch(district)}`;
            if (seenLocations.has(dedupeKey)) {
                continue;
            }
            seenLocations.add(dedupeKey);

            await this.ensureGeographyFromPlace({
                country_code: rawCountryCode,
                city: city || null,
                district: district || null,
                lang: 'tr',
                image_url: this.resolveFirstPlacePhotoUrl(place),
            });
            processed += 1;
        }

        // Ülke image_url kolonu hala boş olan ülkeler için şehirlerden (veya ülke mekanlarından)
        // varsayılan fotoğrafı DB kolonuna kalıcı kaydet (mevcut admin/özel değerleri asla ezme)
        if (
            typeof this.countryRepo?.find === 'function' &&
            typeof this.cityRepo?.find === 'function'
        ) {
            const [allCountries, allCities] = await Promise.all([
                this.countryRepo.find(),
                this.cityRepo.find(),
            ]);

            const cityPhotoByCountry = new Map<string, string>();
            for (const city of allCities) {
                const cCode = city.country_code.toUpperCase();
                if (cityPhotoByCountry.has(cCode)) continue;
                const sanitizedCityImg = this.sanitizeDynamicImageUrl(
                    city.image_url,
                );
                if (sanitizedCityImg) {
                    cityPhotoByCountry.set(cCode, sanitizedCityImg);
                }
            }

            const countriesToSave: GeoCountry[] = [];
            for (const country of allCountries) {
                const code = country.code.toUpperCase();
                const sanitizedExisting = this.sanitizeDynamicImageUrl(
                    country.image_url,
                );
                if (sanitizedExisting) {
                    continue;
                }

                const defaultCountryPhoto =
                    cityPhotoByCountry.get(code) ??
                    placePhotoFallbackByCountry.get(code) ??
                    null;

                if (defaultCountryPhoto) {
                    country.image_url = defaultCountryPhoto;
                    countriesToSave.push(country);
                } else if (country.image_url !== null) {
                    country.image_url = null;
                    countriesToSave.push(country);
                }
            }

            if (countriesToSave.length > 0) {
                await this.countryRepo.save(countriesToSave);
            }
        }

        this.logger.log(
            `Backfilled geography from ${processed} unique existing place locations.`,
        );
        return processed;
    }

    /**
     * İstenen dil koduna göre yerelleştirilmiş ismi çözer.
     */
    resolveLocalizedName(
        defaultName: string,
        translations?: Record<string, string> | null,
        lang = 'tr',
    ): string {
        const normalizedLang = this.normalizeLang(lang);
        return (
            translations?.[normalizedLang] ||
            translations?.['tr'] ||
            translations?.['en'] ||
            defaultName
        );
    }

    /**
     * Kıta / Alt Bölge / Ülke / Şehir hiyerarşisini gerçek Place ve Route sayımlarıyla birlikte döner.
     */
    async getGeographyTree(query: GeographyTreeQueryDto = {}) {
        const lang = this.normalizeLang(query.lang);
        const searchTerm = this.normalizeSearch(query.q);
        const scope = query.scope ?? 'all';

        const [
            continents,
            regions,
            countries,
            cities,
            districts,
            places,
            routes,
        ] = await Promise.all([
            this.continentRepo.find({
                order: { display_order: 'ASC' },
            }),
            this.regionRepo.find({
                relations: ['countries'],
                order: { display_order: 'ASC' },
            }),
            this.countryRepo.find({
                order: { display_order: 'ASC' },
            }),
            this.cityRepo.find({
                order: { display_order: 'ASC' },
            }),
            this.districtRepo.find({
                order: { display_order: 'ASC' },
            }),
            this.placeRepo.find({
                where: { status: PlaceStatus.ACTIVE },
                select: [
                    'id',
                    'country_code',
                    'city',
                    'district',
                    'photo_urls',
                    'media_gallery',
                    'verified_hype_score',
                ],
                order: { verified_hype_score: 'DESC' },
            }),
            this.routeRepo.find({
                where: { status: RouteStatus.PUBLISHED },
                select: ['id', 'continent', 'countries', 'cities'],
            }),
        ]);

        const placesWithPhotos = places
            .filter((place) => this.hasPlacePhoto(place))
            .sort(
                (a, b) =>
                    (b.verified_hype_score ?? 0) - (a.verified_hype_score ?? 0),
            );

        const stats = this.buildAggregatedStats(
            countries,
            cities,
            districts,
            placesWithPhotos,
            routes,
        );

        // Şehir slug -> İlçeler haritası
        const districtsByCitySlug = new Map<string, GeographyDistrictDto[]>();
        for (const district of districts) {
            const list = districtsByCitySlug.get(district.city_slug) ?? [];
            list.push({
                id: district.id,
                slug: district.slug,
                city_slug: district.city_slug,
                country_code: district.country_code.toUpperCase(),
                name: this.resolveLocalizedName(
                    district.default_name,
                    district.name_translations,
                    lang,
                ),
                default_name: district.default_name,
                name_translations: district.name_translations ?? {},
                image_url:
                    this.sanitizeDynamicImageUrl(district.image_url) ??
                    stats.districtPhotoBySlug.get(district.slug) ??
                    null,
                is_popular: district.is_popular,
                places_count: stats.districtPlacesCount.get(district.slug) ?? 0,
            });
            districtsByCitySlug.set(district.city_slug, list);
        }

        for (const [citySlug, list] of districtsByCitySlug.entries()) {
            list.sort((a, b) => {
                if (b.places_count !== a.places_count) {
                    return b.places_count - a.places_count;
                }
                if (a.is_popular !== b.is_popular) {
                    return a.is_popular ? -1 : 1;
                }
                return a.name.localeCompare(b.name, 'tr');
            });
            districtsByCitySlug.set(citySlug, list);
        }

        // Ülke -> Şehirler haritası (katalog + dinamik keşfedilen şehirler)
        const citiesByCountry = new Map<string, GeographyCityDto[]>();
        for (const country of countries) {
            citiesByCountry.set(country.code.toUpperCase(), []);
        }

        for (const city of cities) {
            const countryCode = city.country_code.toUpperCase();
            const list = citiesByCountry.get(countryCode) ?? [];
            list.push({
                id: city.id,
                slug: city.slug,
                country_code: countryCode,
                name: this.resolveLocalizedName(
                    city.default_name,
                    city.name_translations,
                    lang,
                ),
                default_name: city.default_name,
                name_translations: city.name_translations ?? {},
                image_url:
                    this.sanitizeDynamicImageUrl(city.image_url) ??
                    stats.cityPhotoBySlug.get(city.slug) ??
                    null,
                is_popular: city.is_popular,
                places_count: stats.cityPlacesCount.get(city.slug) ?? 0,
                routes_count: stats.cityRoutesCount.get(city.slug) ?? 0,
                districts: districtsByCitySlug.get(city.slug) ?? [],
            });
            citiesByCountry.set(countryCode, list);
        }

        // Katalogda henüz bulunmayan ama places/routes tablosunda var olan gerçek şehirleri dahil et
        for (const [
            countryCode,
            dynamicMap,
        ] of stats.dynamicCitiesByCountry.entries()) {
            const list = citiesByCountry.get(countryCode) ?? [];
            for (const [slug, dyn] of dynamicMap.entries()) {
                list.push({
                    id: `dynamic:${slug}`,
                    slug,
                    country_code: countryCode,
                    name: dyn.name,
                    default_name: dyn.name,
                    name_translations: {
                        tr: dyn.name,
                        en: dyn.name,
                    },
                    image_url: stats.cityPhotoBySlug.get(slug) ?? null,
                    is_popular: false,
                    places_count: dyn.places_count,
                    routes_count: dyn.routes_count,
                });
            }
            citiesByCountry.set(countryCode, list);
        }

        // Şehirleri scope'a ve popülerliğe göre sırala
        for (const [countryCode, list] of citiesByCountry.entries()) {
            list.sort((a, b) =>
                this.compareGeoCounts(a, b, scope, a.is_popular, b.is_popular),
            );
            citiesByCountry.set(countryCode, list);
        }

        // Ülke DTO'ları
        const countryDtoMap = new Map<string, GeographyCountryDto>();
        for (const country of countries) {
            const code = country.code.toUpperCase();
            const countryCities = citiesByCountry.get(code) ?? [];
            const fallbackCurrency = resolveCountryCurrency(code);
            const resolvedCountryImageUrl =
                this.sanitizeDynamicImageUrl(country.image_url) ??
                countryCities.find((c) => Boolean(c.image_url))?.image_url ??
                stats.countryPhotoFallbackByCode.get(code) ??
                null;
            countryDtoMap.set(code, {
                id: country.id,
                code,
                continent_code: country.continent_code,
                hemisphere:
                    country.hemisphere ??
                    resolveCountryHemisphere(code, country.continent_code),
                name: this.resolveLocalizedName(
                    country.default_name,
                    country.name_translations,
                    lang,
                ),
                default_name: country.default_name,
                name_translations: country.name_translations ?? {},
                aliases: country.aliases ?? [],
                flag_emoji: country.flag_emoji,
                currency_code: country.currency_code || fallbackCurrency.code,
                currency_symbol:
                    country.currency_symbol || fallbackCurrency.symbol,
                currency_name_tr:
                    country.currency_name_tr || fallbackCurrency.name_tr,
                image_url: resolvedCountryImageUrl,
                places_count: stats.countryPlacesCount.get(code) ?? 0,
                routes_count: stats.countryRoutesCount.get(code) ?? 0,
                cities: countryCities,
            });
        }

        // Alt bölge DTO'ları
        const regionDtoByContinent = new Map<string, GeographyRegionDto[]>();
        const allRegions: GeographyRegionDto[] = [];
        for (const region of regions) {
            const memberCodes = (region.countries ?? []).map((c) =>
                c.code.toUpperCase(),
            );
            const resolvedCodes =
                memberCodes.length > 0
                    ? memberCodes
                    : (SUB_REGIONS_CATALOG.find((r) => r.id === region.code)
                          ?.country_codes ?? []);

            const countryNames = resolvedCodes
                .map((code) => countryDtoMap.get(code)?.name)
                .filter((name): name is string => Boolean(name));

            const placesCount = resolvedCodes.reduce(
                (sum, code) => sum + (stats.countryPlacesCount.get(code) ?? 0),
                0,
            );

            // Bölge içindeki ülkelerden en az birini içeren tekil rota sayısı
            const memberSet = new Set(resolvedCodes);
            const routesCount = this.countRoutesForCountries(
                routes,
                countries,
                memberSet,
            );

            const resolvedRegionImageUrl =
                this.sanitizeDynamicImageUrl(region.image_url) ??
                resolvedCodes
                    .map((code) => countryDtoMap.get(code)?.image_url)
                    .find((url): url is string => Boolean(url)) ??
                null;

            const regionDto: GeographyRegionDto = {
                id: region.code,
                uuid: region.id,
                code: region.code,
                continent_code: region.continent_code,
                name: this.resolveLocalizedName(
                    region.default_name,
                    region.name_translations,
                    lang,
                ),
                default_name: region.default_name,
                name_translations: region.name_translations ?? {},
                image_url: resolvedRegionImageUrl,
                country_codes: resolvedCodes,
                country_names: countryNames,
                places_count: placesCount,
                routes_count: routesCount,
            };

            allRegions.push(regionDto);
            const list = regionDtoByContinent.get(region.continent_code) ?? [];
            list.push(regionDto);
            regionDtoByContinent.set(region.continent_code, list);
        }

        const globalEntity = continents.find((c) => c.code === 'GLOBAL');
        const globalMeta = CONTINENT_LABELS.GLOBAL;
        const globalOption = {
            code: 'GLOBAL',
            name: globalEntity
                ? this.resolveLocalizedName(
                      globalEntity.default_name,
                      globalEntity.name_translations,
                      lang,
                  )
                : lang === 'en'
                  ? globalMeta.name_en
                  : globalMeta.name_tr,
            default_name: globalEntity?.default_name ?? globalMeta.name_tr,
            name_translations: globalEntity?.name_translations ?? {
                tr: globalMeta.name_tr,
                en: globalMeta.name_en,
            },
            image_url:
                this.sanitizeDynamicImageUrl(globalEntity?.image_url) ??
                this.sanitizeDynamicImageUrl(globalMeta.image_url) ??
                Array.from(countryDtoMap.values()).find((c) =>
                    Boolean(c.image_url),
                )?.image_url ??
                null,
            places_count: stats.totalPlaces,
            routes_count: stats.totalRoutes,
        };

        const selectableContinents = continents.filter(
            (c) => c.is_selectable && c.code !== 'GLOBAL',
        );

        const continentDtos: GeographyContinentDto[] = [];
        for (const continent of selectableContinents) {
            const continentCountries = Array.from(countryDtoMap.values())
                .filter((c) => c.continent_code === continent.code)
                .sort((a, b) => this.compareGeoCounts(a, b, scope));

            const continentRegions = (
                regionDtoByContinent.get(continent.code) ?? []
            ).sort((a, b) => this.compareGeoCounts(a, b, scope));

            const placesCount = continentCountries.reduce(
                (sum, c) => sum + c.places_count,
                0,
            );
            const routesCount =
                stats.continentRoutesCount.get(continent.code) ?? 0;
            const resolvedContinentImageUrl =
                this.sanitizeDynamicImageUrl(continent.image_url) ??
                continentCountries.find((c) => Boolean(c.image_url))
                    ?.image_url ??
                null;

            if (!searchTerm) {
                continentDtos.push({
                    id: continent.id,
                    code: continent.code,
                    name: this.resolveLocalizedName(
                        continent.default_name,
                        continent.name_translations,
                        lang,
                    ),
                    default_name: continent.default_name,
                    name_translations: continent.name_translations ?? {},
                    image_url: resolvedContinentImageUrl,
                    places_count: placesCount,
                    routes_count: routesCount,
                    regions: continentRegions,
                    countries: continentCountries,
                });
                continue;
            }

            const continentMatches = this.matchesSearchTerm(
                searchTerm,
                continent.code,
                continent.default_name,
                continent.name_translations,
            );

            const filteredCountries: GeographyCountryDto[] = [];
            for (const country of continentCountries) {
                const countryMatches = this.matchesCountrySearch(
                    searchTerm,
                    country,
                );
                const matchingCities: GeographyCityDto[] = [];
                for (const city of country.cities) {
                    const cityMatches = this.matchesSearchTerm(
                        searchTerm,
                        city.slug,
                        city.default_name,
                        city.name_translations,
                    );
                    const matchingDistricts = (city.districts ?? []).filter(
                        (district) =>
                            this.matchesSearchTerm(
                                searchTerm,
                                district.slug,
                                district.default_name,
                                district.name_translations,
                            ),
                    );
                    if (cityMatches) {
                        matchingCities.push(city);
                    } else if (matchingDistricts.length > 0) {
                        matchingCities.push({
                            ...city,
                            districts: matchingDistricts,
                        });
                    }
                }

                if (continentMatches || countryMatches) {
                    filteredCountries.push(country);
                } else if (matchingCities.length > 0) {
                    filteredCountries.push({
                        ...country,
                        cities: matchingCities,
                    });
                }
            }

            const matchedCountryCodes = new Set(
                filteredCountries.map((c) => c.code),
            );
            const filteredRegions = continentRegions.filter((region) => {
                if (continentMatches) return true;
                if (
                    this.matchesSearchTerm(
                        searchTerm,
                        region.code,
                        region.default_name,
                        region.name_translations,
                    )
                ) {
                    return true;
                }
                return region.country_codes.some((code) =>
                    matchedCountryCodes.has(code),
                );
            });

            if (
                continentMatches ||
                filteredCountries.length > 0 ||
                filteredRegions.length > 0
            ) {
                continentDtos.push({
                    id: continent.id,
                    code: continent.code,
                    name: this.resolveLocalizedName(
                        continent.default_name,
                        continent.name_translations,
                        lang,
                    ),
                    default_name: continent.default_name,
                    name_translations: continent.name_translations ?? {},
                    image_url: resolvedContinentImageUrl,
                    places_count: placesCount,
                    routes_count: routesCount,
                    regions: filteredRegions,
                    countries: filteredCountries,
                });
            }
        }

        // Popüler öneriler
        const allCities = continentDtos.flatMap((c) =>
            c.countries.flatMap((country) => country.cities),
        );
        const popularCities = allCities
            .filter(
                (city) =>
                    city.is_popular ||
                    city.places_count > 0 ||
                    city.routes_count > 0,
            )
            .sort((a, b) =>
                this.compareGeoCounts(a, b, scope, a.is_popular, b.is_popular),
            )
            .slice(0, 15);

        const popularRegions = [...allRegions]
            .sort((a, b) => this.compareGeoCounts(a, b, scope))
            .slice(0, 10);

        const popularContinents = continentDtos.map((c) => ({
            id: c.id,
            code: c.code,
            name: c.name,
            default_name: c.default_name,
            name_translations: c.name_translations,
            image_url: c.image_url,
            places_count: c.places_count,
            routes_count: c.routes_count,
        }));

        const exchangeRatesSnapshot = await this.getExchangeRates(false);

        return {
            lang,
            global_option: globalOption,
            continents: continentDtos,
            popular_suggestions: {
                cities: popularCities,
                regions: popularRegions,
                continents: popularContinents,
            },
            exchange_rates: exchangeRatesSnapshot.rates.map((r) => ({
                code: r.code,
                symbol: r.symbol,
                name_tr: r.name_tr,
                rate_per_usd: r.rate_per_usd,
                fetched_at: r.fetched_at,
            })),
        };
    }

    /**
     * Kıtalar, alt bölgeler, ülkeler ve şehirler üzerinde çoklu dil & alias araması yapar.
     */
    async searchGeography(query: SearchGeographyQueryDto = {}) {
        const lang = this.normalizeLang(query.lang);
        const rawQ = query.q?.trim() ?? '';
        const searchTerm = this.normalizeSearch(rawQ);
        const limit = query.limit ?? 30;

        if (!searchTerm) {
            return {
                lang,
                query: rawQ,
                results: [] as GeographySearchResultItem[],
            };
        }

        const [continents, regions, countries, cities, districts] =
            await Promise.all([
                this.findContinentsForSearch(rawQ),
                this.findRegionsForSearch(rawQ),
                this.findCountriesForSearch(rawQ),
                this.findCitiesForSearch(rawQ),
                this.findDistrictsForSearch(rawQ),
            ]);

        const [allCountries, allContinents, allCities, places] =
            await Promise.all([
                this.countryRepo.find(),
                this.continentRepo.find(),
                this.cityRepo.find(),
                typeof this.placeRepo?.find === 'function'
                    ? this.placeRepo.find({
                          where: { status: PlaceStatus.ACTIVE },
                          select: [
                              'id',
                              'country_code',
                              'city',
                              'district',
                              'photo_urls',
                              'media_gallery',
                              'verified_hype_score',
                          ],
                          order: { verified_hype_score: 'DESC' },
                      })
                    : Promise.resolve([] as Place[]),
            ]);

        const placesWithPhotos = places
            .filter((place) => this.hasPlacePhoto(place))
            .sort(
                (a, b) =>
                    (b.verified_hype_score ?? 0) - (a.verified_hype_score ?? 0),
            );
        const photoStats = this.buildAggregatedStats(
            allCountries,
            allCities,
            districts,
            placesWithPhotos,
            [],
        );

        const resolvedCityImageBySlug = new Map<string, string | null>();
        const firstCityImageByCountry = new Map<string, string>();
        const sortedCitiesForPhotos = [...allCities].sort(
            (a, b) =>
                (photoStats.cityPlacesCount.get(b.slug) ?? 0) -
                (photoStats.cityPlacesCount.get(a.slug) ?? 0),
        );
        for (const c of sortedCitiesForPhotos) {
            const img =
                this.sanitizeDynamicImageUrl(c.image_url) ??
                photoStats.cityPhotoBySlug.get(c.slug) ??
                null;
            resolvedCityImageBySlug.set(c.slug, img);
            const cCode = c.country_code.toUpperCase();
            if (img && !firstCityImageByCountry.has(cCode)) {
                firstCityImageByCountry.set(cCode, img);
            }
        }
        for (const [
            cCode,
            dynamicMap,
        ] of photoStats.dynamicCitiesByCountry.entries()) {
            if (firstCityImageByCountry.has(cCode)) continue;
            for (const slug of dynamicMap.keys()) {
                const img = photoStats.cityPhotoBySlug.get(slug);
                if (img) {
                    firstCityImageByCountry.set(cCode, img);
                    break;
                }
            }
        }

        const resolvedCountryImageByCode = new Map<string, string | null>();
        const firstCountryImageByContinent = new Map<string, string>();
        for (const c of allCountries) {
            const code = c.code.toUpperCase();
            const img =
                this.sanitizeDynamicImageUrl(c.image_url) ??
                firstCityImageByCountry.get(code) ??
                photoStats.countryPhotoFallbackByCode.get(code) ??
                null;
            resolvedCountryImageByCode.set(code, img);
            if (img && !firstCountryImageByContinent.has(c.continent_code)) {
                firstCountryImageByContinent.set(c.continent_code, img);
            }
        }

        const countryByCode = new Map<string, GeoCountry>(
            allCountries.map((c) => [c.code.toUpperCase(), c]),
        );
        const continentByCode = new Map<string, GeoContinent>(
            allContinents.map((c) => [c.code.toUpperCase(), c]),
        );
        const cityBySlug = new Map<string, GeoCity>(
            allCities.map((c) => [c.slug, c]),
        );

        const results: Array<GeographySearchResultItem & { _score: number }> =
            [];

        for (const continent of continents) {
            if (continent.code === 'GLOBAL') continue;
            const score = this.computeSearchScore(
                searchTerm,
                continent.code,
                continent.default_name,
                continent.name_translations,
            );
            if (score <= 0) continue;

            results.push({
                type: 'continent',
                id: continent.id,
                code: continent.code,
                name: this.resolveLocalizedName(
                    continent.default_name,
                    continent.name_translations,
                    lang,
                ),
                default_name: continent.default_name,
                name_translations: continent.name_translations ?? {},
                subtitle: lang === 'en' ? 'Continent' : 'Kıta',
                continent_code: continent.code,
                country_code: null,
                region_code: null,
                city_name: null,
                flag_emoji: null,
                image_url:
                    this.sanitizeDynamicImageUrl(continent.image_url) ??
                    firstCountryImageByContinent.get(continent.code) ??
                    null,
                _score: score + 5,
            });
        }

        for (const region of regions) {
            const score = this.computeSearchScore(
                searchTerm,
                region.code,
                region.default_name,
                region.name_translations,
            );
            if (score <= 0) continue;

            const parentContinent = continentByCode.get(
                region.continent_code.toUpperCase(),
            );
            const memberCodes = (region.countries ?? []).map((c) =>
                c.code.toUpperCase(),
            );
            const resolvedCodes =
                memberCodes.length > 0
                    ? memberCodes
                    : (SUB_REGIONS_CATALOG.find((r) => r.id === region.code)
                          ?.country_codes ?? []);
            const regionImageUrl =
                this.sanitizeDynamicImageUrl(region.image_url) ??
                resolvedCodes
                    .map((code) => resolvedCountryImageByCode.get(code))
                    .find((url): url is string => Boolean(url)) ??
                null;

            results.push({
                type: 'region',
                id: region.id,
                code: region.code,
                name: this.resolveLocalizedName(
                    region.default_name,
                    region.name_translations,
                    lang,
                ),
                default_name: region.default_name,
                name_translations: region.name_translations ?? {},
                subtitle: parentContinent
                    ? this.resolveLocalizedName(
                          parentContinent.default_name,
                          parentContinent.name_translations,
                          lang,
                      )
                    : region.continent_code,
                continent_code: region.continent_code,
                country_code: null,
                region_code: region.code,
                city_name: null,
                flag_emoji: null,
                image_url: regionImageUrl,
                _score: score + 4,
            });
        }

        for (const country of countries) {
            const score = this.computeSearchScore(
                searchTerm,
                country.code,
                country.default_name,
                country.name_translations,
                country.aliases,
            );
            if (score <= 0) continue;

            const parentContinent = continentByCode.get(
                country.continent_code.toUpperCase(),
            );
            const fallbackCurrency = resolveCountryCurrency(country.code);
            results.push({
                type: 'country',
                id: country.id,
                code: country.code,
                name: this.resolveLocalizedName(
                    country.default_name,
                    country.name_translations,
                    lang,
                ),
                default_name: country.default_name,
                name_translations: country.name_translations ?? {},
                subtitle: parentContinent
                    ? this.resolveLocalizedName(
                          parentContinent.default_name,
                          parentContinent.name_translations,
                          lang,
                      )
                    : country.continent_code,
                continent_code: country.continent_code,
                country_code: country.code,
                region_code: null,
                city_name: null,
                hemisphere:
                    country.hemisphere ??
                    resolveCountryHemisphere(
                        country.code,
                        country.continent_code,
                    ),
                flag_emoji: country.flag_emoji,
                currency_code: country.currency_code || fallbackCurrency.code,
                currency_symbol:
                    country.currency_symbol || fallbackCurrency.symbol,
                currency_name_tr:
                    country.currency_name_tr || fallbackCurrency.name_tr,
                image_url:
                    this.sanitizeDynamicImageUrl(country.image_url) ??
                    resolvedCountryImageByCode.get(
                        country.code.toUpperCase(),
                    ) ??
                    null,
                _score: score + 3,
            });
        }

        for (const city of cities) {
            const score = this.computeSearchScore(
                searchTerm,
                city.slug,
                city.default_name,
                city.name_translations,
            );
            if (score <= 0) continue;

            const parentCountry = countryByCode.get(
                city.country_code.toUpperCase(),
            );
            const localizedCityName = this.resolveLocalizedName(
                city.default_name,
                city.name_translations,
                lang,
            );
            const localizedCountryName = parentCountry
                ? this.resolveLocalizedName(
                      parentCountry.default_name,
                      parentCountry.name_translations,
                      lang,
                  )
                : city.country_code;
            const cityCurrency = resolveCountryCurrency(city.country_code);

            results.push({
                type: 'city',
                id: city.id,
                code: city.slug,
                name: localizedCityName,
                default_name: city.default_name,
                name_translations: city.name_translations ?? {},
                subtitle: localizedCountryName,
                continent_code: parentCountry?.continent_code ?? null,
                country_code: city.country_code,
                region_code: null,
                city_name: localizedCityName,
                hemisphere:
                    parentCountry?.hemisphere ??
                    resolveCountryHemisphere(
                        city.country_code,
                        parentCountry?.continent_code,
                    ),
                flag_emoji: parentCountry?.flag_emoji ?? null,
                currency_code:
                    parentCountry?.currency_code || cityCurrency.code,
                currency_symbol:
                    parentCountry?.currency_symbol || cityCurrency.symbol,
                currency_name_tr:
                    parentCountry?.currency_name_tr || cityCurrency.name_tr,
                image_url:
                    this.sanitizeDynamicImageUrl(city.image_url) ??
                    resolvedCityImageBySlug.get(city.slug) ??
                    photoStats.cityPhotoBySlug.get(city.slug) ??
                    null,
                _score: score + (city.is_popular ? 2 : 0),
            });
        }

        for (const district of districts) {
            const score = this.computeSearchScore(
                searchTerm,
                district.slug,
                district.default_name,
                district.name_translations,
            );
            if (score <= 0) continue;

            const parentCity = cityBySlug.get(district.city_slug);
            const parentCountry = countryByCode.get(
                district.country_code.toUpperCase(),
            );
            const localizedDistrictName = this.resolveLocalizedName(
                district.default_name,
                district.name_translations,
                lang,
            );
            const localizedCityName = parentCity
                ? this.resolveLocalizedName(
                      parentCity.default_name,
                      parentCity.name_translations,
                      lang,
                  )
                : district.city_slug;
            const localizedCountryName = parentCountry
                ? this.resolveLocalizedName(
                      parentCountry.default_name,
                      parentCountry.name_translations,
                      lang,
                  )
                : district.country_code;
            const districtLabel = lang === 'en' ? 'District' : 'İlçe';
            const districtCurrency = resolveCountryCurrency(
                district.country_code,
            );

            results.push({
                type: 'district',
                id: district.id,
                code: district.slug,
                name: localizedDistrictName,
                default_name: district.default_name,
                name_translations: district.name_translations ?? {},
                subtitle: `${localizedCityName}, ${localizedCountryName} - ${districtLabel}`,
                continent_code: parentCountry?.continent_code ?? null,
                country_code: district.country_code,
                region_code: null,
                city_name: localizedCityName,
                city_slug: district.city_slug,
                district_name: localizedDistrictName,
                hemisphere:
                    parentCountry?.hemisphere ??
                    resolveCountryHemisphere(
                        district.country_code,
                        parentCountry?.continent_code,
                    ),
                flag_emoji: parentCountry?.flag_emoji ?? null,
                currency_code:
                    parentCountry?.currency_code || districtCurrency.code,
                currency_symbol:
                    parentCountry?.currency_symbol || districtCurrency.symbol,
                currency_name_tr:
                    parentCountry?.currency_name_tr || districtCurrency.name_tr,
                image_url:
                    this.sanitizeDynamicImageUrl(district.image_url) ??
                    photoStats.districtPhotoBySlug.get(district.slug) ??
                    null,
                _score: score + (district.is_popular ? 1 : 0),
            });
        }

        results.sort((a, b) => b._score - a._score);

        return {
            lang,
            query: rawQ,
            results: results.slice(0, limit).map((entry) => {
                const { _score, ...item } = entry;
                void _score;
                return item;
            }),
        };
    }

    /**
     * Tüm aktif kıtaları bölge ve ülke sayılarıyla yerelleştirilmiş olarak döner.
     */
    async getContinents(query: ListContinentsQueryDto = {}) {
        const lang = this.normalizeLang(query.lang);
        const tree = await this.getGeographyTree({ lang });

        const continents: GeographyContinentSummaryDto[] = tree.continents.map(
            (continent) => ({
                id: continent.id,
                code: continent.code,
                name: continent.name,
                default_name: continent.default_name,
                name_translations: continent.name_translations,
                image_url: continent.image_url,
                regions_count: continent.regions.length,
                countries_count: continent.countries.length,
                places_count: continent.places_count,
                routes_count: continent.routes_count,
            }),
        );

        return {
            lang,
            continents,
            total: continents.length,
        };
    }

    /**
     * Çoklu kıta filtresi veya arama terimine göre alt bölgeleri kıta bazında gruplu döner.
     */
    async getRegions(query: ListRegionsQueryDto = {}) {
        const lang = this.normalizeLang(query.lang);
        const searchTerm = this.normalizeSearch(query.q);
        const continentFilter = this.resolveContinentFilter(query.continents);

        const tree = await this.getGeographyTree({ lang });
        const allowedContinentSet = continentFilter.hasFilter
            ? new Set<string>(continentFilter.codes)
            : null;

        const targetContinents = allowedContinentSet
            ? tree.continents.filter((c) => allowedContinentSet.has(c.code))
            : tree.continents;

        const grouped: GeographyRegionsGroupDto[] = [];
        const regions: GeographyEnrichedRegionDto[] = [];

        for (const continent of targetContinents) {
            const matchedRegions = continent.regions
                .filter(
                    (region) =>
                        !searchTerm ||
                        this.matchesSearchTerm(
                            searchTerm,
                            region.code,
                            region.default_name,
                            region.name_translations,
                        ),
                )
                .map<GeographyEnrichedRegionDto>((region) => ({
                    ...region,
                    continent_code: continent.code,
                    continent_name: continent.name,
                }));

            if (matchedRegions.length > 0) {
                grouped.push({
                    continent_code: continent.code,
                    continent_name: continent.name,
                    regions: matchedRegions,
                });
                regions.push(...matchedRegions);
            }
        }

        return {
            lang,
            continents_filter: continentFilter.codes,
            regions,
            grouped,
            total: regions.length,
        };
    }

    /**
     * Tekil/çoklu kıta, çoklu bölge, arama terimi ve opsiyonel şehir dahil etme seçeneğiyle ülke listesini döner.
     */
    async getCountries(query: ListCountriesQueryDto = {}) {
        const lang = this.normalizeLang(query.lang);
        const searchTerm = this.normalizeSearch(query.q);
        const includeCities = query.include_cities === 'true';
        const continentFilter = this.resolveContinentFilter([
            query.continent,
            query.continents,
        ]);

        const tree = await this.getGeographyTree({ lang });

        const continentNameByCode = new Map<string, string>(
            tree.continents.map((c) => [c.code, c.name]),
        );

        const allRegions: GeographyEnrichedRegionDto[] =
            tree.continents.flatMap((continent) =>
                continent.regions.map((region) => ({
                    ...region,
                    continent_code: continent.code,
                    continent_name: continent.name,
                })),
            );

        const countryRegionsMap = new Map<
            string,
            GeographyEnrichedRegionDto[]
        >();
        for (const region of allRegions) {
            for (const countryCode of region.country_codes) {
                const list = countryRegionsMap.get(countryCode) ?? [];
                if (!list.some((existing) => existing.code === region.code)) {
                    list.push(region);
                    countryRegionsMap.set(countryCode, list);
                }
            }
        }

        const regionFilter = this.resolveRegionFilter(
            query.regions,
            allRegions,
        );
        const allowedContinentSet = continentFilter.hasFilter
            ? new Set<string>(continentFilter.codes)
            : null;

        const selectedRegions = regionFilter.hasFilter
            ? regionFilter.regions.filter(
                  (region) =>
                      !allowedContinentSet ||
                      allowedContinentSet.has(region.continent_code),
              )
            : [];

        const allowedRegionCountryCodes = regionFilter.hasFilter
            ? new Set<string>(selectedRegions.flatMap((r) => r.country_codes))
            : null;

        const allTreeCountries = tree.continents.flatMap((c) => c.countries);
        const listedCountries: GeographyListedCountryDto[] = [];

        for (const country of allTreeCountries) {
            if (
                allowedContinentSet &&
                !allowedContinentSet.has(country.continent_code)
            ) {
                continue;
            }
            if (
                allowedRegionCountryCodes &&
                !allowedRegionCountryCodes.has(country.code)
            ) {
                continue;
            }

            const countryMatches =
                !searchTerm || this.matchesCountrySearch(searchTerm, country);

            let matchedCities: GeographyCityDto[] = [];
            if (includeCities) {
                if (!searchTerm || countryMatches) {
                    matchedCities = country.cities;
                } else {
                    matchedCities = country.cities.filter((city) =>
                        this.matchesSearchTerm(
                            searchTerm,
                            city.slug,
                            city.default_name,
                            city.name_translations,
                        ),
                    );
                }
            }

            if (searchTerm) {
                if (includeCities) {
                    if (!countryMatches && matchedCities.length === 0) {
                        continue;
                    }
                } else if (!countryMatches) {
                    continue;
                }
            }

            const countryRegions = countryRegionsMap.get(country.code) ?? [];
            const { cities: rawCities, ...countryBase } = country;
            void rawCities;

            const listedCountry: GeographyListedCountryDto = {
                ...countryBase,
                region_ids: countryRegions.map((r) => r.code),
                region_names: countryRegions.map((r) => r.name),
            };

            if (includeCities) {
                listedCountry.cities = matchedCities.map((city) => ({
                    id: city.id,
                    slug: city.slug,
                    country_code: city.country_code,
                    name: city.name,
                    localized_name: city.name,
                    default_name: city.default_name,
                    name_translations: city.name_translations,
                    image_url: city.image_url,
                    is_popular: city.is_popular,
                    places_count: city.places_count,
                    routes_count: city.routes_count,
                }));
            }

            listedCountries.push(listedCountry);
        }

        const regionsForGrouping = regionFilter.hasFilter
            ? selectedRegions
            : allRegions.filter(
                  (region) =>
                      !allowedContinentSet ||
                      allowedContinentSet.has(region.continent_code),
              );

        const grouped: GeographyCountriesGroupDto[] = [];
        const groupedCountryCodes = new Set<string>();

        for (const region of regionsForGrouping) {
            const memberSet = new Set<string>(region.country_codes);
            const regionCountries = listedCountries.filter((country) =>
                memberSet.has(country.code),
            );
            if (regionCountries.length === 0) {
                continue;
            }
            for (const c of regionCountries) {
                groupedCountryCodes.add(c.code);
            }
            grouped.push({
                region_id: region.id,
                region_code: region.code,
                region_name: region.name,
                continent_code: region.continent_code,
                continent_name: region.continent_name,
                countries: regionCountries,
            });
        }

        if (!regionFilter.hasFilter) {
            const ungroupedByContinent = new Map<
                string,
                GeographyListedCountryDto[]
            >();
            for (const country of listedCountries) {
                if (groupedCountryCodes.has(country.code)) {
                    continue;
                }
                const list =
                    ungroupedByContinent.get(country.continent_code) ?? [];
                list.push(country);
                ungroupedByContinent.set(country.continent_code, list);
            }

            for (const [
                continentCode,
                continentCountries,
            ] of ungroupedByContinent.entries()) {
                const continentName =
                    continentNameByCode.get(continentCode) ?? continentCode;
                const fallbackRegionCode = `other_${continentCode.toLowerCase()}`;
                grouped.push({
                    region_id: fallbackRegionCode,
                    region_code: fallbackRegionCode,
                    region_name:
                        lang === 'en'
                            ? `Other (${continentName})`
                            : `Diğer (${continentName})`,
                    continent_code: continentCode,
                    continent_name: continentName,
                    countries: continentCountries,
                });
            }
        }

        return {
            lang,
            countries: listedCountries,
            grouped,
            total: listedCountries.length,
        };
    }

    /**
     * Tekil/çoklu ülke kodu, çoklu bölge, çoklu kıta veya arama terimine göre şehir listesini döner.
     */
    async getCities(query: ListCitiesQueryDto = {}) {
        const lang = this.normalizeLang(query.lang);
        const searchTerm = this.normalizeSearch(query.q);
        const rawCountryTokens = this.splitCommaTokens([
            query.country_code,
            query.country_codes,
        ]);
        const targetCountryCodes =
            rawCountryTokens.length > 0
                ? new Set<string>(
                      rawCountryTokens.map(
                          (token) =>
                              resolveCountryMetadata(token)?.code ??
                              token.trim().toUpperCase(),
                      ),
                  )
                : null;
        const continentFilter = this.resolveContinentFilter(query.continents);

        const tree = await this.getGeographyTree({ lang });
        const allRegions: GeographyEnrichedRegionDto[] =
            tree.continents.flatMap((continent) =>
                continent.regions.map((region) => ({
                    ...region,
                    continent_code: continent.code,
                    continent_name: continent.name,
                })),
            );
        const regionFilter = this.resolveRegionFilter(
            query.regions,
            allRegions,
        );

        let countries = tree.continents.flatMap((c) => c.countries);
        if (continentFilter.hasFilter) {
            const continentSet = new Set<string>(continentFilter.codes);
            countries = countries.filter((c) =>
                continentSet.has(c.continent_code),
            );
        }
        if (regionFilter.hasFilter) {
            const regionCountryCodes = new Set<string>(
                regionFilter.regions.flatMap((r) => r.country_codes),
            );
            countries = countries.filter((c) => regionCountryCodes.has(c.code));
        }
        if (targetCountryCodes) {
            countries = countries.filter((c) => targetCountryCodes.has(c.code));
        }

        let cities = countries.flatMap((c) =>
            c.cities.map((city) => ({
                ...city,
                localized_name: city.name,
                country_code: c.code,
                country_name: c.name,
                flag_emoji: c.flag_emoji,
                continent_code: c.continent_code,
            })),
        );

        if (searchTerm) {
            cities = cities.filter((city) =>
                this.matchesSearchTerm(
                    searchTerm,
                    city.slug,
                    city.default_name,
                    city.name_translations,
                ),
            );
        }

        return {
            lang,
            cities,
            total: cities.length,
        };
    }

    private splitCommaTokens(
        input?: string | Array<string | undefined | null>,
    ): string[] {
        if (!input) return [];
        const rawItems = Array.isArray(input) ? input : [input];
        return rawItems
            .filter((item): item is string => typeof item === 'string')
            .flatMap((item) => item.split(','))
            .map((token) => token.trim())
            .filter((token) => {
                const norm = this.normalizeSearch(token);
                return Boolean(norm) && norm !== 'all' && norm !== 'tumu';
            });
    }

    private resolveContinentFilter(
        input?: string | Array<string | undefined | null>,
    ): { hasFilter: boolean; codes: SelectableContinentCode[] } {
        const tokens = this.splitCommaTokens(input).filter(
            (token) => this.normalizeSearch(token) !== 'global',
        );
        if (tokens.length === 0) {
            return { hasFilter: false, codes: [] };
        }

        const resolved = new Set<SelectableContinentCode>(
            parseMultiContinentFilter(tokens),
        );

        for (const token of tokens) {
            const norm = this.normalizeSearch(token);
            if (!norm) continue;
            for (const code of Object.keys(
                CONTINENT_LABELS,
            ) as ContinentCode[]) {
                if (code === 'GLOBAL') continue;
                const meta = CONTINENT_LABELS[code];
                if (
                    this.normalizeSearch(code) === norm ||
                    this.normalizeSearch(meta.name_tr) === norm ||
                    this.normalizeSearch(meta.name_en) === norm
                ) {
                    resolved.add(code);
                    break;
                }
            }
        }

        return {
            hasFilter: true,
            codes: Array.from(resolved),
        };
    }

    private resolveRegionFilter(
        rawRegions: string | undefined,
        allRegions: GeographyEnrichedRegionDto[],
    ): {
        hasFilter: boolean;
        regions: GeographyEnrichedRegionDto[];
    } {
        const tokens = this.splitCommaTokens(rawRegions);
        if (tokens.length === 0) {
            return { hasFilter: false, regions: allRegions };
        }

        const matched: GeographyEnrichedRegionDto[] = [];
        const seenCodes = new Set<string>();

        for (const token of tokens) {
            const normToken = this.normalizeSearch(token);
            const catalogRegion = resolveRegionMetadata(token);

            for (const region of allRegions) {
                if (seenCodes.has(region.code)) {
                    continue;
                }
                const matchesCatalog =
                    Boolean(catalogRegion) && region.code === catalogRegion!.id;
                const matchesDirect =
                    this.normalizeSearch(region.code) === normToken ||
                    this.normalizeSearch(region.id) === normToken ||
                    this.normalizeSearch(region.uuid) === normToken ||
                    this.normalizeSearch(region.default_name) === normToken ||
                    Object.values(region.name_translations ?? {}).some(
                        (val) => this.normalizeSearch(val) === normToken,
                    );

                if (matchesCatalog || matchesDirect) {
                    seenCodes.add(region.code);
                    matched.push(region);
                }
            }
        }

        return {
            hasFilter: true,
            regions: matched,
        };
    }

    /**
     * Ülke kodu, şehir slug veya arama terimine göre ilçe listesini döner.
     */
    async getDistricts(query: ListDistrictsQueryDto = {}) {
        const lang = this.normalizeLang(query.lang);
        const searchTerm = this.normalizeSearch(query.q);
        const resolvedCountryCode = query.country_code
            ? (resolveCountryMetadata(query.country_code)?.code ??
              query.country_code.trim().toUpperCase())
            : null;
        const targetCitySlug = query.city_slug?.trim().toLowerCase() || null;

        const tree = await this.getGeographyTree({ lang });
        let countries = tree.continents.flatMap((c) => c.countries);
        if (resolvedCountryCode) {
            countries = countries.filter((c) => c.code === resolvedCountryCode);
        }

        let districts = countries.flatMap((c) =>
            c.cities
                .filter(
                    (city) => !targetCitySlug || city.slug === targetCitySlug,
                )
                .flatMap((city) =>
                    (city.districts ?? []).map((district) => ({
                        ...district,
                        city_name: city.name,
                        country_name: c.name,
                        flag_emoji: c.flag_emoji,
                        continent_code: c.continent_code,
                    })),
                ),
        );

        if (searchTerm) {
            districts = districts.filter((district) =>
                this.matchesSearchTerm(
                    searchTerm,
                    district.slug,
                    district.default_name,
                    district.name_translations,
                ),
            );
        }

        return {
            lang,
            districts,
        };
    }

    private async findContinentsForSearch(
        rawQ: string,
    ): Promise<GeoContinent[]> {
        if (typeof this.continentRepo.createQueryBuilder === 'function') {
            try {
                const pattern = `%${rawQ}%`;
                const qb = this.continentRepo.createQueryBuilder('c');
                return await qb
                    .where('c.code ILIKE :pattern', { pattern })
                    .orWhere('c.default_name ILIKE :pattern', { pattern })
                    .orWhere('c.name_translations::text ILIKE :pattern', {
                        pattern,
                    })
                    .orWhere(
                        'normalize_search_text(c.default_name) ILIKE normalize_search_text(:pattern)',
                        { pattern },
                    )
                    .orWhere(
                        'normalize_search_text(c.name_translations::text) ILIKE normalize_search_text(:pattern)',
                        { pattern },
                    )
                    .getMany();
            } catch {
                // Mock veya test ortamı fallback
            }
        }
        return this.continentRepo.find();
    }

    private async findRegionsForSearch(rawQ: string): Promise<GeoRegion[]> {
        if (typeof this.regionRepo.createQueryBuilder === 'function') {
            try {
                const pattern = `%${rawQ}%`;
                const qb = this.regionRepo.createQueryBuilder('r');
                return await qb
                    .where('r.code ILIKE :pattern', { pattern })
                    .orWhere('r.default_name ILIKE :pattern', { pattern })
                    .orWhere('r.name_translations::text ILIKE :pattern', {
                        pattern,
                    })
                    .orWhere(
                        'normalize_search_text(r.default_name) ILIKE normalize_search_text(:pattern)',
                        { pattern },
                    )
                    .orWhere(
                        'normalize_search_text(r.name_translations::text) ILIKE normalize_search_text(:pattern)',
                        { pattern },
                    )
                    .getMany();
            } catch {
                // Mock veya test ortamı fallback
            }
        }
        return this.regionRepo.find();
    }

    private async findCountriesForSearch(rawQ: string): Promise<GeoCountry[]> {
        if (typeof this.countryRepo.createQueryBuilder === 'function') {
            try {
                const pattern = `%${rawQ}%`;
                const qb = this.countryRepo.createQueryBuilder('co');
                return await qb
                    .where('co.code ILIKE :pattern', { pattern })
                    .orWhere('co.default_name ILIKE :pattern', { pattern })
                    .orWhere('co.name_translations::text ILIKE :pattern', {
                        pattern,
                    })
                    .orWhere('co.aliases::text ILIKE :pattern', { pattern })
                    .orWhere(
                        'normalize_search_text(co.default_name) ILIKE normalize_search_text(:pattern)',
                        { pattern },
                    )
                    .orWhere(
                        'normalize_search_text(co.name_translations::text) ILIKE normalize_search_text(:pattern)',
                        { pattern },
                    )
                    .orWhere(
                        'normalize_search_text(co.aliases::text) ILIKE normalize_search_text(:pattern)',
                        { pattern },
                    )
                    .getMany();
            } catch {
                // Mock veya test ortamı fallback
            }
        }
        return this.countryRepo.find();
    }

    private async findCitiesForSearch(rawQ: string): Promise<GeoCity[]> {
        if (typeof this.cityRepo.createQueryBuilder === 'function') {
            try {
                const pattern = `%${rawQ}%`;
                const qb = this.cityRepo.createQueryBuilder('ci');
                return await qb
                    .where('ci.slug ILIKE :pattern', { pattern })
                    .orWhere('ci.default_name ILIKE :pattern', { pattern })
                    .orWhere('ci.name_translations::text ILIKE :pattern', {
                        pattern,
                    })
                    .orWhere(
                        'normalize_search_text(ci.default_name) ILIKE normalize_search_text(:pattern)',
                        { pattern },
                    )
                    .orWhere(
                        'normalize_search_text(ci.name_translations::text) ILIKE normalize_search_text(:pattern)',
                        { pattern },
                    )
                    .getMany();
            } catch {
                // Mock veya test ortamı fallback
            }
        }
        return this.cityRepo.find();
    }

    private async findDistrictsForSearch(rawQ: string): Promise<GeoDistrict[]> {
        if (typeof this.districtRepo.createQueryBuilder === 'function') {
            try {
                const pattern = `%${rawQ}%`;
                const qb = this.districtRepo.createQueryBuilder('d');
                return await qb
                    .where('d.slug ILIKE :pattern', { pattern })
                    .orWhere('d.default_name ILIKE :pattern', { pattern })
                    .orWhere('d.name_translations::text ILIKE :pattern', {
                        pattern,
                    })
                    .orWhere(
                        'normalize_search_text(d.default_name) ILIKE normalize_search_text(:pattern)',
                        { pattern },
                    )
                    .orWhere(
                        'normalize_search_text(d.name_translations::text) ILIKE normalize_search_text(:pattern)',
                        { pattern },
                    )
                    .getMany();
            } catch {
                // Mock veya test ortamı fallback
            }
        }
        return this.districtRepo.find();
    }

    private buildAggregatedStats(
        countries: GeoCountry[],
        cities: GeoCity[],
        districts: GeoDistrict[],
        places: Array<
            Pick<Place, 'id' | 'country_code' | 'city' | 'district'> &
                Partial<Pick<Place, 'photo_urls' | 'media_gallery'>>
        >,
        routes: Array<Pick<Route, 'id' | 'continent' | 'countries' | 'cities'>>,
    ): AggregatedStats {
        const countryLookup = this.buildCountryCodeResolver(countries);
        const countryContinentMap = new Map<string, string>(
            countries.map((c) => [c.code.toUpperCase(), c.continent_code]),
        );

        // (countryCode -> normalizedCityName -> city.slug) eşleme haritası
        const cityLookupByCountry = new Map<string, Map<string, string>>();
        const globalCityLookup = new Map<string, string[]>();
        for (const city of cities) {
            const countryCode = city.country_code.toUpperCase();
            let map = cityLookupByCountry.get(countryCode);
            if (!map) {
                map = new Map<string, string>();
                cityLookupByCountry.set(countryCode, map);
            }

            const candidates = new Set<string>([
                city.default_name,
                ...Object.values(city.name_translations ?? {}),
            ]);
            for (const candidate of candidates) {
                const norm = this.normalizeSearch(candidate);
                if (!norm) continue;
                map.set(norm, city.slug);

                const list = globalCityLookup.get(norm) ?? [];
                if (!list.includes(city.slug)) {
                    list.push(city.slug);
                    globalCityLookup.set(norm, list);
                }
            }
        }

        const countryPlacesCount = new Map<string, number>();
        const countryRoutesCount = new Map<string, number>();
        const continentRoutesCount = new Map<string, number>();
        const cityPlacesCount = new Map<string, number>();
        const cityRoutesCount = new Map<string, number>();
        const districtPlacesCount = new Map<string, number>();
        const cityPhotoBySlug = new Map<string, string>();
        const districtPhotoBySlug = new Map<string, string>();
        const countryPhotoFallbackByCode = new Map<string, string>();
        const dynamicCitiesByCountry = new Map<
            string,
            Map<
                string,
                { name: string; places_count: number; routes_count: number }
            >
        >();

        // (citySlug -> normalizedDistrictName -> district.slug) eşleme haritası
        const districtLookupByCity = new Map<string, Map<string, string>>();
        const districtLookupByCountry = new Map<string, Map<string, string>>();
        for (const district of districts) {
            let cityMap = districtLookupByCity.get(district.city_slug);
            if (!cityMap) {
                cityMap = new Map<string, string>();
                districtLookupByCity.set(district.city_slug, cityMap);
            }
            const cCode = district.country_code.toUpperCase();
            let countryDistMap = districtLookupByCountry.get(cCode);
            if (!countryDistMap) {
                countryDistMap = new Map<string, string>();
                districtLookupByCountry.set(cCode, countryDistMap);
            }

            const candidates = new Set<string>([
                district.default_name,
                ...Object.values(district.name_translations ?? {}),
            ]);
            for (const candidate of candidates) {
                const norm = this.normalizeSearch(candidate);
                if (!norm) continue;
                cityMap.set(norm, district.slug);
                countryDistMap.set(norm, district.slug);
            }
        }

        const resolveCountryCode = (raw?: string | null): string | null => {
            if (!raw) return null;
            const norm = this.normalizeSearch(raw);
            if (!norm) return null;
            return (
                countryLookup.get(norm) ??
                resolveCountryMetadata(raw)?.code ??
                (raw.trim().length === 2 ? raw.trim().toUpperCase() : null)
            );
        };

        const ensureDynamicCity = (
            countryCode: string,
            rawCityName: string,
        ): {
            slug: string;
            entry: {
                name: string;
                places_count: number;
                routes_count: number;
            };
        } => {
            const slug = `${countryCode.toLowerCase()}:${this.normalizeKey(rawCityName)}`;
            let dynMap = dynamicCitiesByCountry.get(countryCode);
            if (!dynMap) {
                dynMap = new Map();
                dynamicCitiesByCountry.set(countryCode, dynMap);
            }
            let entry = dynMap.get(slug);
            if (!entry) {
                entry = {
                    name: rawCityName.trim(),
                    places_count: 0,
                    routes_count: 0,
                };
                dynMap.set(slug, entry);
            }
            return { slug, entry };
        };

        for (const place of places) {
            const placePhotoUrl = this.resolveFirstPlacePhotoUrl(place);
            const countryCode = resolveCountryCode(place.country_code);
            if (countryCode) {
                countryPlacesCount.set(
                    countryCode,
                    (countryPlacesCount.get(countryCode) ?? 0) + 1,
                );
                if (
                    placePhotoUrl &&
                    !countryPhotoFallbackByCode.has(countryCode)
                ) {
                    countryPhotoFallbackByCode.set(countryCode, placePhotoUrl);
                }
            }

            const rawCity = place.city?.trim();
            const rawDistrict = place.district?.trim();
            let matchedCitySlug: string | undefined;

            if (rawCity) {
                const normCity = this.normalizeSearch(rawCity);
                if (normCity) {
                    if (countryCode) {
                        matchedCitySlug = cityLookupByCountry
                            .get(countryCode)
                            ?.get(normCity);
                        if (matchedCitySlug) {
                            cityPlacesCount.set(
                                matchedCitySlug,
                                (cityPlacesCount.get(matchedCitySlug) ?? 0) + 1,
                            );
                        } else if (countryContinentMap.has(countryCode)) {
                            const { slug, entry } = ensureDynamicCity(
                                countryCode,
                                rawCity,
                            );
                            entry.places_count += 1;
                            matchedCitySlug = slug;
                        }
                    } else {
                        const matchedSlugs =
                            globalCityLookup.get(normCity) ?? [];
                        if (matchedSlugs.length === 1) {
                            matchedCitySlug = matchedSlugs[0];
                            cityPlacesCount.set(
                                matchedCitySlug,
                                (cityPlacesCount.get(matchedCitySlug) ?? 0) + 1,
                            );
                        }
                    }
                }
            }

            if (
                matchedCitySlug &&
                placePhotoUrl &&
                !cityPhotoBySlug.has(matchedCitySlug)
            ) {
                cityPhotoBySlug.set(matchedCitySlug, placePhotoUrl);
            }

            if (rawDistrict) {
                const normDistrict = this.normalizeSearch(rawDistrict);
                if (normDistrict) {
                    const distSlug =
                        (matchedCitySlug
                            ? districtLookupByCity
                                  .get(matchedCitySlug)
                                  ?.get(normDistrict)
                            : undefined) ??
                        (countryCode
                            ? districtLookupByCountry
                                  .get(countryCode)
                                  ?.get(normDistrict)
                            : undefined);
                    if (distSlug) {
                        districtPlacesCount.set(
                            distSlug,
                            (districtPlacesCount.get(distSlug) ?? 0) + 1,
                        );
                        if (
                            placePhotoUrl &&
                            !districtPhotoBySlug.has(distSlug)
                        ) {
                            districtPhotoBySlug.set(distSlug, placePhotoUrl);
                        }
                    }
                }
            }
        }

        for (const route of routes) {
            const routeCountries = new Set<string>();
            for (const rawCountry of route.countries ?? []) {
                const code = resolveCountryCode(rawCountry);
                if (code) {
                    routeCountries.add(code);
                }
            }

            for (const code of routeCountries) {
                countryRoutesCount.set(
                    code,
                    (countryRoutesCount.get(code) ?? 0) + 1,
                );
            }

            const routeContinents = new Set<string>();
            if (route.continent?.trim()) {
                routeContinents.add(route.continent.trim().toUpperCase());
            }
            for (const code of routeCountries) {
                const cont = countryContinentMap.get(code);
                if (cont) {
                    routeContinents.add(cont);
                }
            }
            for (const cont of routeContinents) {
                continentRoutesCount.set(
                    cont,
                    (continentRoutesCount.get(cont) ?? 0) + 1,
                );
            }

            const countedCitySlugs = new Set<string>();
            for (const rawCity of route.cities ?? []) {
                const normCity = this.normalizeSearch(rawCity);
                if (!normCity) continue;

                let matched = false;
                for (const code of routeCountries) {
                    const slug = cityLookupByCountry.get(code)?.get(normCity);
                    if (slug && !countedCitySlugs.has(slug)) {
                        countedCitySlugs.add(slug);
                        cityRoutesCount.set(
                            slug,
                            (cityRoutesCount.get(slug) ?? 0) + 1,
                        );
                        matched = true;
                    }
                }

                if (!matched) {
                    const globalSlugs = globalCityLookup.get(normCity) ?? [];
                    for (const slug of globalSlugs) {
                        if (!countedCitySlugs.has(slug)) {
                            countedCitySlugs.add(slug);
                            cityRoutesCount.set(
                                slug,
                                (cityRoutesCount.get(slug) ?? 0) + 1,
                            );
                            matched = true;
                        }
                    }
                }

                if (!matched && routeCountries.size === 1) {
                    const [onlyCountry] = Array.from(routeCountries);
                    if (countryContinentMap.has(onlyCountry)) {
                        const { slug, entry } = ensureDynamicCity(
                            onlyCountry,
                            rawCity,
                        );
                        if (!countedCitySlugs.has(slug)) {
                            countedCitySlugs.add(slug);
                            entry.routes_count += 1;
                        }
                    }
                }
            }
        }

        return {
            totalPlaces: places.length,
            totalRoutes: routes.length,
            countryPlacesCount,
            countryRoutesCount,
            continentRoutesCount,
            cityPlacesCount,
            cityRoutesCount,
            districtPlacesCount,
            cityPhotoBySlug,
            districtPhotoBySlug,
            countryPhotoFallbackByCode,
            dynamicCitiesByCountry,
        };
    }

    private countRoutesForCountries(
        routes: Array<Pick<Route, 'id' | 'countries'>>,
        countries: GeoCountry[],
        targetCountryCodes: Set<string>,
    ): number {
        if (targetCountryCodes.size === 0) return 0;
        const countryLookup = this.buildCountryCodeResolver(countries);
        let count = 0;

        for (const route of routes) {
            const matches = (route.countries ?? []).some((rawCountry) => {
                const norm = this.normalizeSearch(rawCountry);
                const code =
                    countryLookup.get(norm) ??
                    resolveCountryMetadata(rawCountry)?.code ??
                    rawCountry.trim().toUpperCase();
                return targetCountryCodes.has(code);
            });
            if (matches) {
                count += 1;
            }
        }
        return count;
    }

    private buildCountryCodeResolver(
        countries: GeoCountry[],
    ): Map<string, string> {
        const lookup = new Map<string, string>();
        for (const country of countries) {
            const code = country.code.toUpperCase();
            const candidates = [
                code,
                country.default_name,
                ...Object.values(country.name_translations ?? {}),
                ...(country.aliases ?? []),
            ];
            for (const candidate of candidates) {
                const norm = this.normalizeSearch(candidate);
                if (norm) {
                    lookup.set(norm, code);
                }
            }
        }
        return lookup;
    }

    private compareGeoCounts(
        a: { places_count: number; routes_count: number; name: string },
        b: { places_count: number; routes_count: number; name: string },
        scope: 'all' | 'places' | 'routes',
        aPopular = false,
        bPopular = false,
    ): number {
        const scoreA =
            scope === 'places'
                ? a.places_count
                : scope === 'routes'
                  ? a.routes_count
                  : a.places_count + a.routes_count;
        const scoreB =
            scope === 'places'
                ? b.places_count
                : scope === 'routes'
                  ? b.routes_count
                  : b.places_count + b.routes_count;

        if (scoreB !== scoreA) {
            return scoreB - scoreA;
        }
        if (aPopular !== bPopular) {
            return aPopular ? -1 : 1;
        }
        return a.name.localeCompare(b.name, 'tr');
    }

    private matchesCountrySearch(
        searchTerm: string,
        country: Pick<
            GeographyCountryDto,
            'code' | 'default_name' | 'name_translations' | 'aliases'
        >,
    ): boolean {
        return (
            this.matchesSearchTerm(
                searchTerm,
                country.code,
                country.default_name,
                country.name_translations,
                country.aliases,
            ) || false
        );
    }

    private matchesSearchTerm(
        searchTerm: string,
        codeOrSlug: string,
        defaultName: string,
        translations?: Record<string, string> | null,
        aliases?: string[] | null,
    ): boolean {
        return (
            this.computeSearchScore(
                searchTerm,
                codeOrSlug,
                defaultName,
                translations,
                aliases,
            ) > 0
        );
    }

    private computeSearchScore(
        searchTerm: string,
        codeOrSlug: string,
        defaultName: string,
        translations?: Record<string, string> | null,
        aliases?: string[] | null,
    ): number {
        const candidates = [
            codeOrSlug,
            defaultName,
            ...Object.values(translations ?? {}),
            ...(aliases ?? []),
        ];

        let best = 0;
        for (const candidate of candidates) {
            const norm = this.normalizeSearch(candidate);
            if (!norm) continue;
            if (norm === searchTerm) {
                best = Math.max(best, 100);
            } else if (norm.startsWith(searchTerm)) {
                best = Math.max(best, 75);
            } else if (norm.includes(searchTerm)) {
                best = Math.max(best, 50);
            }
        }
        return best;
    }

    private normalizeLang(lang?: string | null): string {
        if (!lang) return 'tr';
        const cleaned = lang.trim().toLowerCase().split(/[-_]/)[0];
        return cleaned || 'tr';
    }

    normalizeSearch(value?: string | null): string {
        if (!value) return '';
        return value
            .replace(/İ/g, 'i')
            .replace(/I/g, 'i')
            .replace(/ı/g, 'i')
            .replace(/Ş/g, 's')
            .replace(/ş/g, 's')
            .replace(/Ğ/g, 'g')
            .replace(/ğ/g, 'g')
            .replace(/Ü/g, 'u')
            .replace(/ü/g, 'u')
            .replace(/Ö/g, 'o')
            .replace(/ö/g, 'o')
            .replace(/Ç/g, 'c')
            .replace(/ç/g, 'c')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim();
    }

    normalizeKey(value: string): string {
        return this.normalizeSearch(value)
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
    }

    /**
     * `exchange_rates` tablosunda eksik olan taban kurları idempotent şekilde seed eder; mevcut taze kurların üzerine yazmaz.
     */
    async seedBaselineExchangeRates(): Promise<number> {
        if (!this.exchangeRateRepo) {
            return 0;
        }

        const existing = await this.exchangeRateRepo.find();
        const existingCodes = new Set(
            existing.map((row) => row.code.toUpperCase()),
        );

        const now = new Date();
        const toSave: GeoExchangeRate[] = [];
        for (const [rawCode, meta] of Object.entries(
            BASELINE_USD_EXCHANGE_RATES,
        )) {
            const code = rawCode.toUpperCase();
            if (existingCodes.has(code)) {
                continue;
            }
            toSave.push(
                this.exchangeRateRepo.create({
                    code,
                    symbol: meta.symbol,
                    name_tr: meta.name_tr,
                    rate_per_usd: meta.rate_per_usd,
                    source: 'seed',
                    fetched_at: now,
                }),
            );
        }

        if (toSave.length > 0) {
            await this.exchangeRateRepo.save(toSave);
        }
        return toSave.length;
    }

    /**
     * USD bazlı döviz kurlarını DB'den okur. `refreshIfStale` true ise ve gün içerisinde henüz canlı çekim yapılmamışsa
     * (günde en fazla 1 kez, veya yalnızca seed varsa) ücretsiz harici API üzerinden yenileyip DB'ye kaydeder;
     * harici çağrı başarısız olursa DB'deki son kurları döner.
     */
    async getExchangeRates(
        refreshIfStale = true,
    ): Promise<ExchangeRatesResponseDto> {
        if (!this.exchangeRateRepo) {
            return this.buildBaselineExchangeRatesResponse();
        }

        let rows = await this.exchangeRateRepo.find();
        const existingCodes = new Set(rows.map((r) => r.code.toUpperCase()));
        const hasMissingBaseline = Object.keys(
            BASELINE_USD_EXCHANGE_RATES,
        ).some((code) => !existingCodes.has(code.toUpperCase()));
        if (rows.length === 0 || hasMissingBaseline) {
            await this.seedBaselineExchangeRates();
            rows = await this.exchangeRateRepo.find();
        }

        if (refreshIfStale && this.areExchangeRatesStale(rows)) {
            const updated = await this.refreshExchangeRatesFromExternal(rows);
            if (updated) {
                rows = await this.exchangeRateRepo.find();
            }
        }

        if (rows.length === 0) {
            return this.buildBaselineExchangeRatesResponse();
        }

        const dtos: ExchangeRateDto[] = rows
            .map((row) => {
                const code = row.code.toUpperCase();
                const baseline = BASELINE_USD_EXCHANGE_RATES[code];
                const fetchedAt =
                    row.fetched_at instanceof Date
                        ? row.fetched_at
                        : new Date(row.fetched_at);
                return {
                    code,
                    symbol: row.symbol || baseline?.symbol || code,
                    name_tr: row.name_tr || baseline?.name_tr || code,
                    rate_per_usd:
                        Number(row.rate_per_usd) > 0
                            ? Number(row.rate_per_usd)
                            : (baseline?.rate_per_usd ?? 1),
                    source: row.source || 'seed',
                    fetched_at: Number.isNaN(fetchedAt.getTime())
                        ? new Date()
                        : fetchedAt,
                };
            })
            .sort((a, b) => {
                if (a.code === 'USD') return -1;
                if (b.code === 'USD') return 1;
                return a.code.localeCompare(b.code);
            });

        const liveDtos = dtos.filter((r) => r.source !== 'seed');
        const summaryPool = liveDtos.length > 0 ? liveDtos : dtos;
        const latestDto = summaryPool.reduce((latest, curr) =>
            curr.fetched_at.getTime() > latest.fetched_at.getTime()
                ? curr
                : latest,
        );

        return {
            base: 'USD',
            fetched_at: latestDto.fetched_at,
            source: latestDto.source,
            rates: dtos,
        };
    }

    /**
     * Verilen ISO para birimi kodu için 1 USD karşılığı kuru DB veya baseline fallback üzerinden döner.
     */
    async getRatePerUsd(currencyCode: string): Promise<number | null> {
        const code = currencyCode?.trim().toUpperCase();
        if (!code) {
            return null;
        }
        if (code === 'USD') {
            return 1;
        }

        if (this.exchangeRateRepo) {
            let row: GeoExchangeRate | null = null;
            if (typeof this.exchangeRateRepo.findOne === 'function') {
                row = await this.exchangeRateRepo.findOne({ where: { code } });
            } else {
                const all = await this.exchangeRateRepo.find();
                row = all.find((r) => r.code.toUpperCase() === code) ?? null;
            }
            if (row && Number(row.rate_per_usd) > 0) {
                return Number(row.rate_per_usd);
            }
        }

        return BASELINE_USD_EXCHANGE_RATES[code]?.rate_per_usd ?? null;
    }

    private isTestEnvironment(): boolean {
        return (
            process.env.NODE_ENV === 'test' ||
            Boolean(process.env.JEST_WORKER_ID)
        );
    }

    private areExchangeRatesStale(rows: GeoExchangeRate[]): boolean {
        if (rows.length === 0) {
            return true;
        }
        const liveRows = rows.filter((r) => r.source && r.source !== 'seed');
        if (liveRows.length === 0) {
            return true;
        }
        const newestLiveFetchedMs = liveRows.reduce((maxMs, row) => {
            const ms =
                row.fetched_at instanceof Date
                    ? row.fetched_at.getTime()
                    : new Date(row.fetched_at).getTime();
            return Number.isFinite(ms) ? Math.max(maxMs, ms) : maxMs;
        }, 0);

        if (newestLiveFetchedMs <= 0) {
            return true;
        }

        const now = new Date();
        const fetchedDate = new Date(newestLiveFetchedMs);
        const isSameCalendarDay =
            fetchedDate.getFullYear() === now.getFullYear() &&
            fetchedDate.getMonth() === now.getMonth() &&
            fetchedDate.getDate() === now.getDate();

        return !isSameCalendarDay;
    }

    private async refreshExchangeRatesIfStale(): Promise<boolean> {
        if (!this.exchangeRateRepo) {
            return false;
        }
        const rows = await this.exchangeRateRepo.find();
        if (!this.areExchangeRatesStale(rows)) {
            return false;
        }
        return this.refreshExchangeRatesFromExternal(rows);
    }

    private async refreshExchangeRatesFromExternal(
        existingRows?: GeoExchangeRate[],
    ): Promise<boolean> {
        if (!this.exchangeRateRepo || typeof fetch !== 'function') {
            return false;
        }
        if (this.refreshRatesPromise) {
            return this.refreshRatesPromise;
        }

        this.refreshRatesPromise = (async () => {
            try {
                const primaryResult = await this.fetchRatesFromApi(
                    PRIMARY_EXCHANGE_RATE_API_URL,
                    'open.er-api',
                );
                const fetched =
                    primaryResult ??
                    (await this.fetchRatesFromApi(
                        FALLBACK_EXCHANGE_RATE_API_URL,
                        'frankfurter',
                    ));

                if (!fetched) {
                    return false;
                }

                const currentRows =
                    existingRows ?? (await this.exchangeRateRepo!.find());
                const rowByCode = new Map<string, GeoExchangeRate>(
                    currentRows.map((row) => [row.code.toUpperCase(), row]),
                );

                const allTargetCodes = new Set<string>([
                    ...Object.keys(BASELINE_USD_EXCHANGE_RATES),
                    ...rowByCode.keys(),
                ]);

                const fetchedAt = new Date();
                const toSave: GeoExchangeRate[] = [];

                for (const rawCode of allTargetCodes) {
                    const code = rawCode.toUpperCase();
                    const nextRate =
                        code === 'USD' ? 1 : fetched.rates.get(code);
                    if (
                        nextRate === undefined ||
                        !Number.isFinite(nextRate) ||
                        nextRate <= 0
                    ) {
                        continue;
                    }

                    const existing = rowByCode.get(code);
                    const baseline = BASELINE_USD_EXCHANGE_RATES[code];
                    const entity =
                        existing ??
                        this.exchangeRateRepo!.create({
                            code,
                            symbol: baseline?.symbol ?? code,
                            name_tr: baseline?.name_tr ?? code,
                        });

                    entity.code = code;
                    entity.symbol =
                        existing?.symbol || baseline?.symbol || code;
                    entity.name_tr =
                        existing?.name_tr || baseline?.name_tr || code;
                    entity.rate_per_usd = nextRate;
                    entity.source = fetched.source;
                    entity.fetched_at = fetchedAt;
                    toSave.push(entity);
                }

                if (toSave.length > 0) {
                    await this.exchangeRateRepo!.save(toSave);
                    return true;
                }
                return false;
            } catch (error) {
                this.logger.warn(
                    `Exchange rate refresh failed, using cached DB rates: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
                return false;
            } finally {
                this.refreshRatesPromise = null;
            }
        })();

        return this.refreshRatesPromise;
    }

    private async fetchRatesFromApi(
        url: string,
        sourceName: string,
    ): Promise<{ source: string; rates: Map<string, number> } | null> {
        const controller = new AbortController();
        const timer = setTimeout(
            () => controller.abort(),
            EXCHANGE_RATE_FETCH_TIMEOUT_MS,
        );

        try {
            const response = await fetch(url, {
                method: 'GET',
                signal: controller.signal,
                headers: { Accept: 'application/json' },
            });
            if (!response.ok) {
                this.logger.warn(
                    `Exchange rate API (${sourceName}) returned status ${response.status}`,
                );
                return null;
            }

            const payload = (await response.json()) as {
                rates?: Record<string, unknown>;
            };
            if (
                !payload ||
                typeof payload.rates !== 'object' ||
                payload.rates === null
            ) {
                return null;
            }

            const parsed = new Map<string, number>();
            parsed.set('USD', 1);
            for (const [rawCode, rawVal] of Object.entries(payload.rates)) {
                const numericVal = Number(rawVal);
                if (Number.isFinite(numericVal) && numericVal > 0) {
                    parsed.set(rawCode.trim().toUpperCase(), numericVal);
                }
            }

            if (parsed.size <= 1) {
                return null;
            }

            return { source: sourceName, rates: parsed };
        } catch (error) {
            this.logger.warn(
                `Exchange rate API (${sourceName}) request failed: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
            return null;
        } finally {
            clearTimeout(timer);
        }
    }

    private buildBaselineExchangeRatesResponse(): ExchangeRatesResponseDto {
        const now = new Date();
        const rates: ExchangeRateDto[] = Object.entries(
            BASELINE_USD_EXCHANGE_RATES,
        )
            .map(([rawCode, meta]) => ({
                code: rawCode.toUpperCase(),
                symbol: meta.symbol || DEFAULT_CURRENCY.symbol,
                name_tr: meta.name_tr || DEFAULT_CURRENCY.name_tr,
                rate_per_usd: meta.rate_per_usd,
                source: 'seed',
                fetched_at: now,
            }))
            .sort((a, b) => {
                if (a.code === 'USD') return -1;
                if (b.code === 'USD') return 1;
                return a.code.localeCompare(b.code);
            });

        return {
            base: 'USD',
            fetched_at: now,
            source: 'seed',
            rates,
        };
    }
}
