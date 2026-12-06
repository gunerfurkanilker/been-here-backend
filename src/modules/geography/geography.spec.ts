import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
    BASELINE_USD_EXCHANGE_RATES,
    COUNTRIES_CATALOG,
    expandCityFilterVariants,
    resolveCountryCurrency,
    resolveCountryHemisphere,
} from '../../common/constants/geography.constants';
import {
    Hemisphere,
    PlaceStatus,
    RouteDateMode,
    RouteStatus,
} from '../../common/enums';
import {
    ListCitiesQueryDto,
    ListContinentsQueryDto,
    ListCountriesQueryDto,
    ListRegionsQueryDto,
} from './dto/geography.dto';
import { GeoCity } from './entities/geo-city.entity';
import { GeoContinent } from './entities/geo-continent.entity';
import { GeoCountry } from './entities/geo-country.entity';
import { GeoDistrict } from './entities/geo-district.entity';
import { GeoExchangeRate } from './entities/geo-exchange-rate.entity';
import { GeoRegion } from './entities/geo-region.entity';
import { GeographyController } from './geography.controller';
import { GeographyService } from './geography.service';

function createInMemoryRepo<T extends { id?: string }>(keyField: keyof T) {
    let store: T[] = [];
    let seq = 1;

    return {
        getStore: () => store,
        setStore: (items: T[]) => {
            store = [...items];
        },
        create: jest.fn((partial: Partial<T>) => ({ ...partial }) as T),
        find: jest.fn(() => Promise.resolve([...store])),
        findOne: jest.fn((opts?: { where?: Partial<T> }) => {
            if (!opts?.where) {
                return Promise.resolve(store[0] ?? null);
            }
            const found =
                store.find((item) =>
                    Object.entries(opts.where!).every(
                        ([k, v]) => item[k as keyof T] === v,
                    ),
                ) ?? null;
            return Promise.resolve(found);
        }),
        save: jest.fn((items: T | T[]) => {
            const list = Array.isArray(items) ? items : [items];
            const saved: T[] = [];
            for (const item of list) {
                const key = item[keyField];
                const existingIdx = store.findIndex((s) => s[keyField] === key);
                if (existingIdx >= 0) {
                    const updated = {
                        ...store[existingIdx],
                        ...item,
                        id: store[existingIdx].id ?? `uuid-${seq++}`,
                    };
                    store[existingIdx] = updated;
                    saved.push(updated);
                } else {
                    const created = {
                        ...item,
                        id: item.id ?? `uuid-${seq++}`,
                    };
                    store.push(created);
                    saved.push(created);
                }
            }
            return Promise.resolve(Array.isArray(items) ? saved : saved[0]);
        }),
    };
}

describe('GeographyService — Catalog Seeding, Multi-Language Tree & Search', () => {
    let service: GeographyService;
    let continentRepo: ReturnType<typeof createInMemoryRepo<GeoContinent>>;
    let regionRepo: ReturnType<typeof createInMemoryRepo<GeoRegion>>;
    let countryRepo: ReturnType<typeof createInMemoryRepo<GeoCountry>>;
    let cityRepo: ReturnType<typeof createInMemoryRepo<GeoCity>>;
    let districtRepo: ReturnType<typeof createInMemoryRepo<GeoDistrict>>;
    let exchangeRateRepo: ReturnType<
        typeof createInMemoryRepo<GeoExchangeRate>
    >;
    let placeFindMock: jest.Mock;
    let routeFindMock: jest.Mock;

    const samplePlaces = [
        {
            id: 'p1',
            country_code: 'TR',
            city: 'İzmir',
            district: 'Selçuk',
            status: PlaceStatus.ACTIVE,
            photo_urls: ['https://cdn.beenhere.dev/place.jpg'],
        },
        {
            id: 'p2',
            country_code: 'TR',
            city: 'İstanbul',
            district: 'Beyoğlu',
            status: PlaceStatus.ACTIVE,
            photo_urls: ['https://cdn.beenhere.dev/place.jpg'],
        },
        {
            id: 'p3',
            country_code: 'TR',
            city: 'Bolu',
            district: 'Abant',
            status: PlaceStatus.ACTIVE,
            photo_urls: ['https://cdn.beenhere.dev/place.jpg'],
        },
        {
            id: 'p4',
            country_code: 'IT',
            city: 'Rome',
            district: null,
            status: PlaceStatus.ACTIVE,
            photo_urls: ['https://cdn.beenhere.dev/place.jpg'],
        },
        {
            id: 'p5',
            country_code: 'GR',
            city: 'Athens',
            district: null,
            status: PlaceStatus.ACTIVE,
            photo_urls: ['https://cdn.beenhere.dev/place.jpg'],
        },
    ];

    const sampleRoutes = [
        {
            id: 'r1',
            continent: 'EUROPE',
            countries: ['TR', 'GR'],
            cities: ['Istanbul', 'Athens'],
            status: RouteStatus.PUBLISHED,
        },
        {
            id: 'r2',
            continent: 'EUROPE',
            countries: ['IT'],
            cities: ['Roma'],
            status: RouteStatus.PUBLISHED,
        },
    ];

    beforeEach(async () => {
        continentRepo = createInMemoryRepo<GeoContinent>('code');
        regionRepo = createInMemoryRepo<GeoRegion>('code');
        countryRepo = createInMemoryRepo<GeoCountry>('code');
        cityRepo = createInMemoryRepo<GeoCity>('slug');
        districtRepo = createInMemoryRepo<GeoDistrict>('slug');
        exchangeRateRepo = createInMemoryRepo<GeoExchangeRate>('code');

        placeFindMock = jest.fn(() => Promise.resolve(samplePlaces));
        routeFindMock = jest.fn(() => Promise.resolve(sampleRoutes));

        service = new GeographyService(
            continentRepo as never,
            regionRepo as never,
            countryRepo as never,
            cityRepo as never,
            districtRepo as never,
            { find: placeFindMock } as never,
            { find: routeFindMock } as never,
            exchangeRateRepo as never,
        );

        await service.seedGeographyCatalog();
    });

    describe('seedGeographyCatalog', () => {
        it('seeds continents, regions (including balkans), Balkan countries, and cities idempotently', async () => {
            const firstCount = {
                continents: continentRepo.getStore().length,
                regions: regionRepo.getStore().length,
                countries: countryRepo.getStore().length,
                cities: cityRepo.getStore().length,
            };

            expect(firstCount.continents).toBe(7);
            expect(
                regionRepo.getStore().find((r) => r.code === 'balkans'),
            ).toEqual(
                expect.objectContaining({
                    code: 'balkans',
                    continent_code: 'EUROPE',
                    name_translations: {
                        tr: 'Balkanlar',
                        en: 'Balkans',
                    },
                }),
            );

            for (const balkanCode of [
                'HR',
                'BA',
                'RS',
                'ME',
                'AL',
                'MK',
                'BG',
                'SI',
            ]) {
                expect(
                    countryRepo.getStore().find((c) => c.code === balkanCode),
                ).toBeDefined();
            }

            const istanbul = cityRepo
                .getStore()
                .find((c) => c.slug === 'tr:istanbul');
            expect(istanbul?.name_translations).toEqual({
                tr: 'İstanbul',
                en: 'Istanbul',
            });
            expect(istanbul?.is_popular).toBe(true);

            // Second run should be idempotent (no duplicates)
            await service.seedGeographyCatalog();
            expect(continentRepo.getStore()).toHaveLength(
                firstCount.continents,
            );
            expect(regionRepo.getStore()).toHaveLength(firstCount.regions);
            expect(countryRepo.getStore()).toHaveLength(firstCount.countries);
            expect(cityRepo.getStore()).toHaveLength(firstCount.cities);
        });
    });

    describe('getGeographyTree', () => {
        it('resolves localized names for TR and EN (Avrupa<->Europe, Balkanlar<->Balkans, İstanbul<->Istanbul)', async () => {
            const treeTr = await service.getGeographyTree({ lang: 'tr' });
            const treeEn = await service.getGeographyTree({ lang: 'en' });

            const europeTr = treeTr.continents.find((c) => c.code === 'EUROPE');
            const europeEn = treeEn.continents.find((c) => c.code === 'EUROPE');

            expect(europeTr?.name).toBe('Avrupa');
            expect(europeEn?.name).toBe('Europe');

            const balkansTr = europeTr?.regions.find(
                (r) => r.code === 'balkans',
            );
            const balkansEn = europeEn?.regions.find(
                (r) => r.code === 'balkans',
            );
            expect(balkansTr?.name).toBe('Balkanlar');
            expect(balkansEn?.name).toBe('Balkans');
            expect(balkansTr?.country_codes).toEqual([
                'TR',
                'GR',
                'HR',
                'BA',
                'RS',
                'ME',
                'AL',
                'MK',
                'BG',
                'SI',
            ]);

            const turkeyTr = europeTr?.countries.find((c) => c.code === 'TR');
            const turkeyEn = europeEn?.countries.find((c) => c.code === 'TR');
            expect(turkeyTr?.name).toBe('Türkiye');
            expect(turkeyEn?.name).toBe('Turkey');

            const istTr = turkeyTr?.cities.find(
                (city) => city.slug === 'tr:istanbul',
            );
            const istEn = turkeyEn?.cities.find(
                (city) => city.slug === 'tr:istanbul',
            );
            expect(istTr?.name).toBe('İstanbul');
            expect(istEn?.name).toBe('Istanbul');
        });

        it('aggregates places_count & routes_count across translated city names and discovers dynamic cities', async () => {
            const tree = await service.getGeographyTree({ lang: 'tr' });

            expect(tree.global_option).toEqual(
                expect.objectContaining({
                    code: 'GLOBAL',
                    places_count: 5,
                    routes_count: 2,
                }),
            );

            const europe = tree.continents.find((c) => c.code === 'EUROPE');
            expect(europe?.places_count).toBe(5);
            expect(europe?.routes_count).toBe(2);

            const italy = europe?.countries.find((c) => c.code === 'IT');
            const roma = italy?.cities.find((city) => city.slug === 'it:roma');
            expect(roma?.places_count).toBe(1); // matched "Rome" from DB Place
            expect(roma?.routes_count).toBe(1); // matched "Roma" from DB Route

            const turkey = europe?.countries.find((c) => c.code === 'TR');
            const bolu = turkey?.cities.find((city) => city.slug === 'tr:bolu');
            expect(bolu).toEqual(
                expect.objectContaining({
                    slug: 'tr:bolu',
                    name: 'Bolu',
                    places_count: 1,
                }),
            );

            const izmir = turkey?.cities.find(
                (city) => city.slug === 'tr:izmir',
            );
            expect(izmir?.districts).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        slug: 'tr:izmir:selcuk',
                        name: 'Selçuk',
                        places_count: 1,
                    }),
                ]),
            );

            const balkans = europe?.regions.find((r) => r.code === 'balkans');
            expect(balkans?.places_count).toBe(4); // TR (3) + GR (1)
            expect(balkans?.routes_count).toBe(1); // r1
        });

        it('excludes active places without any valid photo_urls or media_gallery from places_count and backfill', async () => {
            placeFindMock.mockResolvedValueOnce([
                ...samplePlaces,
                {
                    id: 'p-no-photo',
                    country_code: 'IT',
                    city: 'Rome',
                    district: null,
                    status: PlaceStatus.ACTIVE,
                    photo_urls: [],
                    media_gallery: [],
                },
                {
                    id: 'p-blank-photo',
                    country_code: 'TR',
                    city: 'Kars',
                    district: 'Ani',
                    status: PlaceStatus.ACTIVE,
                    photo_urls: ['   '],
                    media_gallery: [{ url: '  ' }],
                },
                {
                    id: 'p-gallery-only',
                    country_code: 'IT',
                    city: 'Rome',
                    district: null,
                    status: PlaceStatus.ACTIVE,
                    photo_urls: [],
                    media_gallery: [
                        { url: 'https://cdn.beenhere.dev/rome-gallery.jpg' },
                    ],
                },
            ]);

            const tree = await service.getGeographyTree({ lang: 'tr' });
            expect(tree.global_option.places_count).toBe(6); // 5 samplePlaces + 1 media_gallery-only

            const europe = tree.continents.find((c) => c.code === 'EUROPE');
            const italy = europe?.countries.find((c) => c.code === 'IT');
            const roma = italy?.cities.find((city) => city.slug === 'it:roma');
            expect(italy?.places_count).toBe(2);
            expect(roma?.places_count).toBe(2);

            const turkey = europe?.countries.find((c) => c.code === 'TR');
            const kars = turkey?.cities.find((city) => city.slug === 'tr:kars');
            expect(kars?.places_count ?? 0).toBe(0);

            // backfillGeographyFromExistingPlaces should also ignore photo-less places
            placeFindMock.mockResolvedValueOnce([
                {
                    id: 'p-skip-backfill',
                    country_code: 'TR',
                    city: 'Yozgat',
                    district: 'Sorgun',
                    status: PlaceStatus.ACTIVE,
                    photo_urls: [],
                    media_gallery: [],
                },
                {
                    id: 'p-valid-backfill',
                    country_code: 'TR',
                    city: 'Sinop',
                    district: 'Gerze',
                    status: PlaceStatus.ACTIVE,
                    photo_urls: [],
                    media_gallery: [
                        { url: 'https://cdn.beenhere.dev/sinop.jpg' },
                    ],
                },
            ]);

            const backfilled =
                await service.backfillGeographyFromExistingPlaces();
            expect(backfilled).toBe(1);
            expect(
                cityRepo.getStore().find((c) => c.slug === 'tr:yozgat'),
            ).toBeUndefined();
            expect(
                cityRepo.getStore().find((c) => c.slug === 'tr:sinop'),
            ).toBeDefined();
            expect(
                districtRepo
                    .getStore()
                    .find((d) => d.slug === 'tr:sinop:gerze'),
            ).toBeDefined();
        });
    });

    describe('searchGeography', () => {
        it('matches both Turkish and English terms ("Balkans", "Balkanlar", "Rome", "Roma", "Europe", "Avrupa")', async () => {
            const balkansFromEn = await service.searchGeography({
                q: 'Balkans',
                lang: 'tr',
            });
            expect(balkansFromEn.results).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'region',
                        code: 'balkans',
                        name: 'Balkanlar',
                    }),
                ]),
            );

            const balkansFromTr = await service.searchGeography({
                q: 'Balkanlar',
                lang: 'en',
            });
            expect(balkansFromTr.results).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'region',
                        code: 'balkans',
                        name: 'Balkans',
                    }),
                ]),
            );

            const romeFromEn = await service.searchGeography({
                q: 'Rome',
                lang: 'tr',
            });
            expect(romeFromEn.results).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'city',
                        code: 'it:roma',
                        name: 'Roma',
                        country_code: 'IT',
                    }),
                ]),
            );

            const romaFromTr = await service.searchGeography({
                q: 'Roma',
                lang: 'en',
            });
            expect(romaFromTr.results).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'city',
                        code: 'it:roma',
                        name: 'Rome',
                        country_code: 'IT',
                    }),
                ]),
            );

            const europeFromEn = await service.searchGeography({
                q: 'Europe',
                lang: 'tr',
            });
            expect(europeFromEn.results).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'continent',
                        code: 'EUROPE',
                        name: 'Avrupa',
                    }),
                ]),
            );

            const avrupaFromTr = await service.searchGeography({
                q: 'Avrupa',
                lang: 'en',
            });
            expect(avrupaFromTr.results).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'continent',
                        code: 'EUROPE',
                        name: 'Europe',
                    }),
                ]),
            );

            const selcukSearch = await service.searchGeography({
                q: 'Selçuk',
                lang: 'tr',
            });
            expect(selcukSearch.results).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'district',
                        code: 'tr:izmir:selcuk',
                        name: 'Selçuk',
                        city_slug: 'tr:izmir',
                        country_code: 'TR',
                    }),
                ]),
            );
        });
    });

    describe('getCountries, getCities & getDistricts', () => {
        it('filters countries by continent, cities by country_code, and districts by city_slug', async () => {
            const countriesRes = await service.getCountries({
                continent: 'EUROPE',
                lang: 'en',
            });
            expect(
                countriesRes.countries.every(
                    (c) => c.continent_code === 'EUROPE',
                ),
            ).toBe(true);
            expect(
                countriesRes.countries.find((c) => c.code === 'HR')?.name,
            ).toBe('Croatia');

            const citiesRes = await service.getCities({
                country_code: 'IT',
                lang: 'en',
                q: 'Roma',
            });
            expect(citiesRes.cities).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        slug: 'it:roma',
                        name: 'Rome',
                        country_code: 'IT',
                    }),
                ]),
            );

            const districtsRes = await service.getDistricts({
                country_code: 'TR',
                city_slug: 'tr:izmir',
                lang: 'tr',
            });
            expect(districtsRes.districts).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        slug: 'tr:izmir:selcuk',
                        name: 'Selçuk',
                        city_slug: 'tr:izmir',
                        places_count: 1,
                    }),
                ]),
            );
        });
    });

    describe('ensureGeographyFromPlace', () => {
        it('automatically registers missing province/city and district (Aydın -> Karacasu, Madrid -> Chamartín)', async () => {
            // Aydın ve Karacasu'yu önce temizleyip Google Places'tan yeni gelmiş gibi simüle edelim
            cityRepo.setStore(
                cityRepo.getStore().filter((c) => c.slug !== 'tr:aydin'),
            );
            districtRepo.setStore(
                districtRepo
                    .getStore()
                    .filter((d) => d.slug !== 'tr:aydin:karacasu'),
            );

            await service.ensureGeographyFromPlace({
                country_code: 'TR',
                city: 'Aydın',
                district: 'Karacasu',
                lang: 'tr',
                image_url: 'https://cdn.example/aphrodisias.jpg',
            });

            const aydin = cityRepo
                .getStore()
                .find((c) => c.slug === 'tr:aydin');
            expect(aydin).toEqual(
                expect.objectContaining({
                    slug: 'tr:aydin',
                    country_code: 'TR',
                    default_name: 'Aydın',
                }),
            );
            expect(aydin?.name_translations).toEqual(
                expect.objectContaining({ tr: 'Aydın' }),
            );

            const karacasu = districtRepo
                .getStore()
                .find((d) => d.slug === 'tr:aydin:karacasu');
            expect(karacasu).toEqual(
                expect.objectContaining({
                    slug: 'tr:aydin:karacasu',
                    city_slug: 'tr:aydin',
                    country_code: 'TR',
                    default_name: 'Karacasu',
                }),
            );
            expect(karacasu?.name_translations).toEqual(
                expect.objectContaining({ tr: 'Karacasu' }),
            );

            // Mevcut şehir altına yeni ilçe ekleme
            await service.ensureGeographyFromPlace({
                country_code: 'ES',
                city: 'Madrid',
                district: 'Chamartín',
                lang: 'en',
            });

            const chamartin = districtRepo
                .getStore()
                .find((d) => d.slug === 'es:madrid:chamartin');
            expect(chamartin).toEqual(
                expect.objectContaining({
                    slug: 'es:madrid:chamartin',
                    city_slug: 'es:madrid',
                    country_code: 'ES',
                    default_name: 'Chamartín',
                }),
            );
        });
    });

    describe('expandCityFilterVariants', () => {
        it('expands city names into Turkish, English, lowercase, and ASCII variants', () => {
            const variants = expandCityFilterVariants(['Roma', 'Atina']);
            expect(variants).toEqual(
                expect.arrayContaining(['roma', 'rome', 'atina', 'athens']),
            );

            const istVariants = expandCityFilterVariants('İstanbul');
            expect(istVariants).toEqual(
                expect.arrayContaining(['istanbul', 'İstanbul', 'Istanbul']),
            );
        });
    });

    describe('hemisphere support & RouteDateMode.SEASONS', () => {
        it('resolves NORTHERN for TR/IT/CO and SOUTHERN for ID/BR/AR/CL/PE/ZA/AU/NZ with smart continent fallbacks', () => {
            expect(RouteDateMode.SEASONS).toBe('SEASONS');

            expect(resolveCountryHemisphere('TR')).toBe(Hemisphere.NORTHERN);
            expect(resolveCountryHemisphere('IT')).toBe(Hemisphere.NORTHERN);
            expect(resolveCountryHemisphere('CO', 'SOUTH_AMERICA')).toBe(
                Hemisphere.NORTHERN,
            );

            for (const code of [
                'ID',
                'BR',
                'AR',
                'CL',
                'PE',
                'ZA',
                'AU',
                'NZ',
            ]) {
                expect(resolveCountryHemisphere(code)).toBe(
                    Hemisphere.SOUTHERN,
                );
            }

            expect(resolveCountryHemisphere('UY', 'SOUTH_AMERICA')).toBe(
                Hemisphere.SOUTHERN,
            );
            expect(resolveCountryHemisphere('FJ', 'OCEANIA')).toBe(
                Hemisphere.SOUTHERN,
            );
            expect(resolveCountryHemisphere('XX', 'EUROPE')).toBe(
                Hemisphere.NORTHERN,
            );
        });

        it('populates hemisphere on seeded GeoCountry entities, tree DTOs, getCountries, and searchGeography', async () => {
            const seededTr = countryRepo
                .getStore()
                .find((c) => c.code === 'TR');
            const seededIt = countryRepo
                .getStore()
                .find((c) => c.code === 'IT');
            const seededBr = countryRepo
                .getStore()
                .find((c) => c.code === 'BR');
            const seededAu = countryRepo
                .getStore()
                .find((c) => c.code === 'AU');
            const seededNz = countryRepo
                .getStore()
                .find((c) => c.code === 'NZ');

            expect(seededTr?.hemisphere).toBe(Hemisphere.NORTHERN);
            expect(seededIt?.hemisphere).toBe(Hemisphere.NORTHERN);
            expect(seededBr?.hemisphere).toBe(Hemisphere.SOUTHERN);
            expect(seededAu?.hemisphere).toBe(Hemisphere.SOUTHERN);
            expect(seededNz?.hemisphere).toBe(Hemisphere.SOUTHERN);

            const tree = await service.getGeographyTree({ lang: 'en' });
            const allTreeCountries = tree.continents.flatMap(
                (continent) => continent.countries,
            );
            expect(
                allTreeCountries.find((c) => c.code === 'TR')?.hemisphere,
            ).toBe(Hemisphere.NORTHERN);
            expect(
                allTreeCountries.find((c) => c.code === 'BR')?.hemisphere,
            ).toBe(Hemisphere.SOUTHERN);

            const countriesRes = await service.getCountries({ lang: 'en' });
            expect(
                countriesRes.countries.find((c) => c.code === 'IT')?.hemisphere,
            ).toBe(Hemisphere.NORTHERN);
            expect(
                countriesRes.countries.find((c) => c.code === 'AU')?.hemisphere,
            ).toBe(Hemisphere.SOUTHERN);
            expect(
                countriesRes.countries.find((c) => c.code === 'NZ')?.hemisphere,
            ).toBe(Hemisphere.SOUTHERN);

            const searchRes = await service.searchGeography({
                q: 'Brazil',
                lang: 'en',
            });
            expect(searchRes.results).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'country',
                        code: 'BR',
                        hemisphere: Hemisphere.SOUTHERN,
                    }),
                ]),
            );
        });
    });

    describe('dynamic place photo resolution & static Unsplash placeholder filtering', () => {
        it('clears static Unsplash URLs during seedGeographyCatalog and returns null when no places exist', async () => {
            // Simulate legacy DB records with static Unsplash URLs and one custom real image
            const trCountry = countryRepo
                .getStore()
                .find((c) => c.code === 'TR');
            if (trCountry) {
                trCountry.image_url =
                    'https://images.unsplash.com/photo-1524231757912-21f4fe3a7200';
            }
            const izmirCity = cityRepo
                .getStore()
                .find((c) => c.slug === 'tr:izmir');
            if (izmirCity) {
                izmirCity.image_url =
                    'https://images.unsplash.com/photo-1569383746724-6f1b882b8f46';
            }
            const antalyaCity = cityRepo
                .getStore()
                .find((c) => c.slug === 'tr:antalya');
            if (antalyaCity) {
                antalyaCity.image_url =
                    'https://cdn.beenhere.dev/custom-antalya.jpg';
            }

            await service.seedGeographyCatalog();

            expect(
                countryRepo.getStore().find((c) => c.code === 'TR')?.image_url,
            ).toBeNull();
            expect(
                countryRepo.getStore().find((c) => c.code === 'DE')?.image_url,
            ).toBeNull();
            expect(
                cityRepo.getStore().find((c) => c.slug === 'tr:izmir')
                    ?.image_url,
            ).toBeNull();
            expect(
                cityRepo.getStore().find((c) => c.slug === 'tr:antalya')
                    ?.image_url,
            ).toBe('https://cdn.beenhere.dev/custom-antalya.jpg');

            // No active places -> countries & cities without custom photos return image_url: null
            placeFindMock.mockResolvedValueOnce([]);
            const tree = await service.getGeographyTree({ lang: 'tr' });
            const allCountries = tree.continents.flatMap((c) => c.countries);
            const de = allCountries.find((c) => c.code === 'DE');
            const berlin = de?.cities.find((city) => city.slug === 'de:berlin');
            const tr = allCountries.find((c) => c.code === 'TR');
            const izmir = tr?.cities.find((city) => city.slug === 'tr:izmir');

            expect(de?.image_url).toBeNull();
            expect(berlin?.image_url).toBeNull();
            expect(izmir?.image_url).toBeNull();
        });

        it('populates city.image_url from highest-hype active place and cascades city photo to country.image_url', async () => {
            placeFindMock.mockResolvedValue([
                {
                    id: 'p-izmir-low',
                    country_code: 'TR',
                    city: 'İzmir',
                    district: 'Konak',
                    status: PlaceStatus.ACTIVE,
                    verified_hype_score: 12,
                    photo_urls: ['https://cdn.beenhere.dev/izmir-low.jpg'],
                },
                {
                    id: 'p-izmir-top',
                    country_code: 'TR',
                    city: 'İzmir',
                    district: 'Selçuk',
                    status: PlaceStatus.ACTIVE,
                    verified_hype_score: 95,
                    photo_urls: ['https://cdn.beenhere.dev/izmir-ephesus.jpg'],
                },
                {
                    id: 'p-tr-cityless',
                    country_code: 'ES',
                    city: null,
                    district: null,
                    status: PlaceStatus.ACTIVE,
                    verified_hype_score: 40,
                    photo_urls: [],
                    media_gallery: [
                        { url: 'https://cdn.beenhere.dev/spain-fallback.jpg' },
                    ],
                },
            ]);

            const tree = await service.getGeographyTree({ lang: 'tr' });
            const europe = tree.continents.find((c) => c.code === 'EUROPE');
            const turkey = europe?.countries.find((c) => c.code === 'TR');
            const izmir = turkey?.cities.find(
                (city) => city.slug === 'tr:izmir',
            );
            const ankara = turkey?.cities.find(
                (city) => city.slug === 'tr:ankara',
            );
            const spain = europe?.countries.find((c) => c.code === 'ES');
            const germany = europe?.countries.find((c) => c.code === 'DE');

            // İzmir gets the highest hype score place's photo
            expect(izmir?.image_url).toBe(
                'https://cdn.beenhere.dev/izmir-ephesus.jpg',
            );
            // Ankara has no places -> null
            expect(ankara?.image_url).toBeNull();
            // TR has İzmir with photo -> country inherits city photo automatically
            expect(turkey?.image_url).toBe(
                'https://cdn.beenhere.dev/izmir-ephesus.jpg',
            );
            // ES has a city-less active place photo -> country falls back to it
            expect(spain?.image_url).toBe(
                'https://cdn.beenhere.dev/spain-fallback.jpg',
            );
            // DE has no places anywhere -> null
            expect(germany?.image_url).toBeNull();

            // searchGeography also resolves dynamic photos & returns null for photo-less entities
            const trSearch = await service.searchGeography({
                q: 'Türkiye',
                lang: 'tr',
            });
            expect(trSearch.results).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'country',
                        code: 'TR',
                        image_url: 'https://cdn.beenhere.dev/izmir-ephesus.jpg',
                    }),
                ]),
            );

            const deSearch = await service.searchGeography({
                q: 'Almanya',
                lang: 'tr',
            });
            expect(deSearch.results).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'country',
                        code: 'DE',
                        image_url: null,
                    }),
                ]),
            );
        });

        it('persists default place photos into geo_cities.image_url and geo_countries.image_url on backfill without overwriting admin-set DB values', async () => {
            // Add a non-catalog legacy city with an Unsplash URL to verify full DB cleanup
            await cityRepo.save({
                slug: 'tr:legacy-kas',
                country_code: 'TR',
                default_name: 'Kaş',
                name_translations: { tr: 'Kaş', en: 'Kas' },
                image_url:
                    'https://images.unsplash.com/photo-1507525428034-b723cf961d3e',
                is_popular: false,
                display_order: 99,
            } as Partial<GeoCity>);

            await service.seedGeographyCatalog();
            expect(
                cityRepo.getStore().find((c) => c.slug === 'tr:legacy-kas')
                    ?.image_url,
            ).toBeNull();

            // Admin sets a custom image for Rome (it:roma) and France (FR)
            const romeEntity = cityRepo
                .getStore()
                .find((c) => c.slug === 'it:roma');
            if (romeEntity) {
                romeEntity.image_url =
                    'https://cdn.beenhere.dev/admin-custom-rome.jpg';
            }
            const franceEntity = countryRepo
                .getStore()
                .find((c) => c.code === 'FR');
            if (franceEntity) {
                franceEntity.image_url =
                    'https://cdn.beenhere.dev/admin-custom-france.jpg';
            }

            placeFindMock.mockResolvedValue([
                {
                    id: 'p-izmir-top',
                    country_code: 'TR',
                    city: 'İzmir',
                    district: 'Selçuk',
                    status: PlaceStatus.ACTIVE,
                    verified_hype_score: 95,
                    photo_urls: ['https://cdn.beenhere.dev/izmir-ephesus.jpg'],
                },
                {
                    id: 'p-rome-place',
                    country_code: 'IT',
                    city: 'Rome',
                    district: null,
                    status: PlaceStatus.ACTIVE,
                    verified_hype_score: 80,
                    photo_urls: ['https://cdn.beenhere.dev/rome-place.jpg'],
                },
                {
                    id: 'p-paris-place',
                    country_code: 'FR',
                    city: 'Paris',
                    district: null,
                    status: PlaceStatus.ACTIVE,
                    verified_hype_score: 70,
                    photo_urls: ['https://cdn.beenhere.dev/paris-place.jpg'],
                },
                {
                    id: 'p-es-cityless',
                    country_code: 'ES',
                    city: null,
                    district: null,
                    status: PlaceStatus.ACTIVE,
                    verified_hype_score: 60,
                    photo_urls: ['https://cdn.beenhere.dev/spain-cityless.jpg'],
                },
            ]);

            await service.backfillGeographyFromExistingPlaces();

            // Backfill populated DB columns for empty cities and countries
            expect(
                cityRepo.getStore().find((c) => c.slug === 'tr:izmir')
                    ?.image_url,
            ).toBe('https://cdn.beenhere.dev/izmir-ephesus.jpg');
            expect(
                countryRepo.getStore().find((c) => c.code === 'TR')?.image_url,
            ).toBe('https://cdn.beenhere.dev/izmir-ephesus.jpg');
            expect(
                countryRepo.getStore().find((c) => c.code === 'ES')?.image_url,
            ).toBe('https://cdn.beenhere.dev/spain-cityless.jpg');
            // IT was null, so it inherits Rome's admin-custom image
            expect(
                countryRepo.getStore().find((c) => c.code === 'IT')?.image_url,
            ).toBe('https://cdn.beenhere.dev/admin-custom-rome.jpg');

            // Backfill did NOT overwrite admin-custom DB columns
            expect(
                cityRepo.getStore().find((c) => c.slug === 'it:roma')
                    ?.image_url,
            ).toBe('https://cdn.beenhere.dev/admin-custom-rome.jpg');
            expect(
                countryRepo.getStore().find((c) => c.code === 'FR')?.image_url,
            ).toBe('https://cdn.beenhere.dev/admin-custom-france.jpg');

            // Now simulate admin panel changing tr:izmir and TR directly in DB after backfill
            const izmirEntity = cityRepo
                .getStore()
                .find((c) => c.slug === 'tr:izmir');
            if (izmirEntity) {
                izmirEntity.image_url =
                    'https://cdn.beenhere.dev/admin-custom-izmir.jpg';
            }
            const trEntity = countryRepo
                .getStore()
                .find((c) => c.code === 'TR');
            if (trEntity) {
                trEntity.image_url =
                    'https://cdn.beenhere.dev/admin-custom-turkey.jpg';
            }

            // getGeographyTree and searchGeography MUST prioritize DB column over places photo
            const tree = await service.getGeographyTree({ lang: 'tr' });
            const europe = tree.continents.find((c) => c.code === 'EUROPE');
            const turkey = europe?.countries.find((c) => c.code === 'TR');
            const izmir = turkey?.cities.find(
                (city) => city.slug === 'tr:izmir',
            );
            const italy = europe?.countries.find((c) => c.code === 'IT');
            const rome = italy?.cities.find((city) => city.slug === 'it:roma');
            const france = europe?.countries.find((c) => c.code === 'FR');

            expect(izmir?.image_url).toBe(
                'https://cdn.beenhere.dev/admin-custom-izmir.jpg',
            );
            expect(turkey?.image_url).toBe(
                'https://cdn.beenhere.dev/admin-custom-turkey.jpg',
            );
            expect(rome?.image_url).toBe(
                'https://cdn.beenhere.dev/admin-custom-rome.jpg',
            );
            expect(france?.image_url).toBe(
                'https://cdn.beenhere.dev/admin-custom-france.jpg',
            );

            const searchIzmir = await service.searchGeography({
                q: 'İzmir',
                lang: 'tr',
            });
            expect(searchIzmir.results).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'city',
                        code: 'tr:izmir',
                        image_url:
                            'https://cdn.beenhere.dev/admin-custom-izmir.jpg',
                    }),
                ]),
            );

            const searchTr = await service.searchGeography({
                q: 'Türkiye',
                lang: 'tr',
            });
            expect(searchTr.results).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'country',
                        code: 'TR',
                        image_url:
                            'https://cdn.beenhere.dev/admin-custom-turkey.jpg',
                    }),
                ]),
            );
        });
    });

    describe('Country currencies & DB-backed exchange rates', () => {
        const originalFetch = global.fetch;

        afterEach(() => {
            jest.useRealTimers();
            global.fetch = originalFetch;
            jest.restoreAllMocks();
        });

        it('assigns valid ISO 4217 currency metadata to all 48 catalog countries and resolves via resolveCountryCurrency', () => {
            expect(COUNTRIES_CATALOG).toHaveLength(48);

            for (const country of COUNTRIES_CATALOG) {
                expect(country.currency_code).toMatch(/^[A-Z]{3}$/);
                expect(country.currency_symbol.length).toBeGreaterThan(0);
                expect(country.currency_name_tr.length).toBeGreaterThan(0);
                expect(
                    BASELINE_USD_EXCHANGE_RATES[country.currency_code],
                ).toBeDefined();
            }

            expect(resolveCountryCurrency('TR')).toEqual({
                code: 'TRY',
                symbol: '₺',
                name_tr: 'Türk Lirası',
            });
            expect(resolveCountryCurrency('DE')).toEqual({
                code: 'EUR',
                symbol: '€',
                name_tr: 'Euro',
            });
            expect(resolveCountryCurrency('Tayland')).toEqual({
                code: 'THB',
                symbol: '฿',
                name_tr: 'Tayland Bahtı',
            });
            expect(resolveCountryCurrency('Japan')).toEqual({
                code: 'JPY',
                symbol: '¥',
                name_tr: 'Japon Yeni',
            });
            expect(resolveCountryCurrency('AE')).toEqual({
                code: 'AED',
                symbol: 'د.إ',
                name_tr: 'BAE Dirhemi',
            });
            expect(resolveCountryCurrency('CH')).toEqual({
                code: 'CHF',
                symbol: 'CHF',
                name_tr: 'İsviçre Frangı',
            });
            expect(resolveCountryCurrency('UNKNOWN_COUNTRY')).toEqual({
                code: 'USD',
                symbol: '$',
                name_tr: 'ABD Doları',
            });
        });

        it('persists currency fields on GeoCountry and exposes them in tree, getCountries, and searchGeography', async () => {
            const seededTr = countryRepo
                .getStore()
                .find((c) => c.code === 'TR');
            const seededTh = countryRepo
                .getStore()
                .find((c) => c.code === 'TH');
            expect(seededTr?.currency_code).toBe('TRY');
            expect(seededTr?.currency_symbol).toBe('₺');
            expect(seededTr?.currency_name_tr).toBe('Türk Lirası');
            expect(seededTh?.currency_code).toBe('THB');

            const tree = await service.getGeographyTree({ lang: 'tr' });
            const allCountries = tree.continents.flatMap((c) => c.countries);
            expect(allCountries.find((c) => c.code === 'GB')).toEqual(
                expect.objectContaining({
                    currency_code: 'GBP',
                    currency_symbol: '£',
                    currency_name_tr: 'İngiliz Sterlini',
                }),
            );
            expect(tree.exchange_rates.length).toBeGreaterThanOrEqual(
                Object.keys(BASELINE_USD_EXCHANGE_RATES).length,
            );
            expect(
                tree.exchange_rates.find((r) => r.code === 'USD')?.rate_per_usd,
            ).toBe(1);

            const countriesRes = await service.getCountries({ lang: 'tr' });
            expect(countriesRes.countries.find((c) => c.code === 'JP')).toEqual(
                expect.objectContaining({
                    currency_code: 'JPY',
                    currency_symbol: '¥',
                    currency_name_tr: 'Japon Yeni',
                }),
            );

            const searchRes = await service.searchGeography({
                q: 'Tayland',
                lang: 'tr',
            });
            expect(searchRes.results).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'country',
                        code: 'TH',
                        currency_code: 'THB',
                        currency_symbol: '฿',
                        currency_name_tr: 'Tayland Bahtı',
                    }),
                ]),
            );
        });

        it('seeds baseline exchange rates idempotently without overwriting fresh existing rates', async () => {
            const customFetchedAt = new Date();
            await exchangeRateRepo.save({
                code: 'TRY',
                symbol: '₺',
                name_tr: 'Türk Lirası',
                rate_per_usd: 35.1234,
                source: 'open.er-api',
                fetched_at: customFetchedAt,
            } as Partial<GeoExchangeRate>);

            const inserted = await service.seedBaselineExchangeRates();
            expect(inserted).toBe(
                Object.keys(BASELINE_USD_EXCHANGE_RATES).length - 1,
            );

            const tryRow = exchangeRateRepo
                .getStore()
                .find((r) => r.code === 'TRY');
            expect(tryRow?.rate_per_usd).toBe(35.1234);
            expect(tryRow?.source).toBe('open.er-api');

            // Second run inserts nothing
            const secondInserted = await service.seedBaselineExchangeRates();
            expect(secondInserted).toBe(0);
        });

        it('refreshes stale exchange rates from primary open.er-api and caches them in DB', async () => {
            await service.seedBaselineExchangeRates();

            const fetchMock = jest.fn().mockResolvedValue({
                ok: true,
                json: () =>
                    Promise.resolve({
                        result: 'success',
                        base_code: 'USD',
                        rates: {
                            USD: 1,
                            TRY: 36.25,
                            EUR: 0.94,
                            THB: 35.4,
                        },
                    }),
            });
            global.fetch = fetchMock as typeof fetch;

            const result = await service.getExchangeRates(true);

            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(fetchMock).toHaveBeenCalledWith(
                'https://open.er-api.com/v6/latest/USD',
                expect.objectContaining({ method: 'GET' }),
            );
            expect(result.base).toBe('USD');
            expect(result.source).toBe('open.er-api');
            expect(
                result.rates.find((r) => r.code === 'TRY')?.rate_per_usd,
            ).toBe(36.25);
            expect(
                result.rates.find((r) => r.code === 'EUR')?.rate_per_usd,
            ).toBe(0.94);
            expect(await service.getRatePerUsd('TRY')).toBe(36.25);

            // Subsequent call on the same calendar day uses cached DB rates without hitting fetch again
            fetchMock.mockClear();
            const cachedResult = await service.getExchangeRates(true);
            expect(fetchMock).not.toHaveBeenCalled();
            expect(
                cachedResult.rates.find((r) => r.code === 'TRY')?.rate_per_usd,
            ).toBe(36.25);
        });

        it('does not fetch external API again on the same calendar day even after more than 12 hours (00:05 -> 23:50)', async () => {
            jest.useFakeTimers();
            const morningFetch = new Date(2026, 4, 10, 0, 5, 0);
            jest.setSystemTime(morningFetch);

            await exchangeRateRepo.save({
                code: 'TRY',
                symbol: '₺',
                name_tr: 'Türk Lirası',
                rate_per_usd: 36.4,
                source: 'open.er-api',
                fetched_at: morningFetch,
            } as Partial<GeoExchangeRate>);
            await service.seedBaselineExchangeRates();

            const lateNightSameDay = new Date(2026, 4, 10, 23, 50, 0);
            jest.setSystemTime(lateNightSameDay);

            const fetchMock = jest.fn();
            global.fetch = fetchMock as typeof fetch;

            const result = await service.getExchangeRates(true);
            expect(fetchMock).not.toHaveBeenCalled();
            expect(
                result.rates.find((r) => r.code === 'TRY')?.rate_per_usd,
            ).toBe(36.4);
        });

        it('refreshes exchange rates when the latest live fetch belongs to a previous calendar day even if less than 12 hours ago (23:55 -> 00:05)', async () => {
            jest.useFakeTimers();
            const yesterdayLateNight = new Date(2026, 4, 9, 23, 55, 0);
            const todayEarlyMorning = new Date(2026, 4, 10, 0, 5, 0);
            jest.setSystemTime(todayEarlyMorning);

            await exchangeRateRepo.save({
                code: 'TRY',
                symbol: '₺',
                name_tr: 'Türk Lirası',
                rate_per_usd: 35.9,
                source: 'open.er-api',
                fetched_at: yesterdayLateNight,
            } as Partial<GeoExchangeRate>);
            await service.seedBaselineExchangeRates();

            const fetchMock = jest.fn().mockResolvedValue({
                ok: true,
                json: () =>
                    Promise.resolve({
                        result: 'success',
                        base_code: 'USD',
                        rates: {
                            USD: 1,
                            TRY: 37.15,
                            EUR: 0.93,
                        },
                    }),
            });
            global.fetch = fetchMock as typeof fetch;

            const result = await service.getExchangeRates(true);
            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(
                result.rates.find((r) => r.code === 'TRY')?.rate_per_usd,
            ).toBe(37.15);
        });

        it('refreshes exchange rates when the latest live fetch has a future or invalid calendar date', async () => {
            jest.useFakeTimers();
            const today = new Date(2026, 4, 10, 12, 0, 0);
            const tomorrow = new Date(2026, 4, 11, 12, 0, 0);
            jest.setSystemTime(today);

            await exchangeRateRepo.save({
                code: 'TRY',
                symbol: '₺',
                name_tr: 'Türk Lirası',
                rate_per_usd: 35.1,
                source: 'open.er-api',
                fetched_at: tomorrow,
            } as Partial<GeoExchangeRate>);
            await service.seedBaselineExchangeRates();

            const fetchMock = jest.fn().mockResolvedValue({
                ok: true,
                json: () =>
                    Promise.resolve({
                        result: 'success',
                        base_code: 'USD',
                        rates: {
                            USD: 1,
                            TRY: 37.5,
                        },
                    }),
            });
            global.fetch = fetchMock as typeof fetch;

            const result = await service.getExchangeRates(true);
            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(
                result.rates.find((r) => r.code === 'TRY')?.rate_per_usd,
            ).toBe(37.5);
        });

        it('falls back to frankfurter.app when primary API fails and preserves USD=1', async () => {
            await service.seedBaselineExchangeRates();

            const fetchMock = jest
                .fn()
                .mockRejectedValueOnce(new Error('Primary API timeout'))
                .mockResolvedValueOnce({
                    ok: true,
                    json: () =>
                        Promise.resolve({
                            amount: 1,
                            base: 'USD',
                            rates: {
                                TRY: 36.8,
                                EUR: 0.95,
                            },
                        }),
                });
            global.fetch = fetchMock as typeof fetch;

            const result = await service.getExchangeRates(true);

            expect(fetchMock).toHaveBeenCalledTimes(2);
            expect(fetchMock).toHaveBeenNthCalledWith(
                2,
                'https://api.frankfurter.app/latest?from=USD',
                expect.objectContaining({ method: 'GET' }),
            );
            expect(result.source).toBe('frankfurter');
            expect(
                result.rates.find((r) => r.code === 'USD')?.rate_per_usd,
            ).toBe(1);
            expect(
                result.rates.find((r) => r.code === 'TRY')?.rate_per_usd,
            ).toBe(36.8);
        });

        it('returns existing DB rates without throwing when all external APIs fail', async () => {
            const staleDate = new Date(Date.now() - 24 * 60 * 60 * 1000);
            await exchangeRateRepo.save({
                code: 'TRY',
                symbol: '₺',
                name_tr: 'Türk Lirası',
                rate_per_usd: 35.5,
                source: 'open.er-api',
                fetched_at: staleDate,
            } as Partial<GeoExchangeRate>);
            await service.seedBaselineExchangeRates();

            const fetchMock = jest
                .fn()
                .mockRejectedValue(new Error('Network unavailable'));
            global.fetch = fetchMock as typeof fetch;

            const result = await service.getExchangeRates(true);
            expect(fetchMock).toHaveBeenCalledTimes(2);
            expect(
                result.rates.find((r) => r.code === 'TRY')?.rate_per_usd,
            ).toBe(35.5);
            expect(await service.getRatePerUsd('THB')).toBe(
                BASELINE_USD_EXCHANGE_RATES.THB.rate_per_usd,
            );
            expect(await service.getRatePerUsd('INVALID')).toBeNull();
        });

        it('does not perform external HTTP calls during onModuleInit in test environment', async () => {
            const fetchMock = jest.fn();
            global.fetch = fetchMock as typeof fetch;

            const testService = new GeographyService(
                {
                    ...continentRepo,
                    manager: { connection: { isInitialized: true } },
                } as never,
                regionRepo as never,
                countryRepo as never,
                cityRepo as never,
                districtRepo as never,
                { find: placeFindMock } as never,
                { find: routeFindMock } as never,
                exchangeRateRepo as never,
            );

            await testService.onModuleInit();

            expect(fetchMock).not.toHaveBeenCalled();
            expect(exchangeRateRepo.getStore().length).toBe(
                Object.keys(BASELINE_USD_EXCHANGE_RATES).length,
            );
        });
    });

    describe('Cascading multi-select geography filters & DTO validation', () => {
        it('validates ListContinentsQueryDto, ListRegionsQueryDto, ListCountriesQueryDto, and ListCitiesQueryDto', async () => {
            const continentsDto = plainToInstance(ListContinentsQueryDto, {
                lang: 'en',
            });
            expect(await validate(continentsDto)).toHaveLength(0);

            const regionsDto = plainToInstance(ListRegionsQueryDto, {
                continents: 'EUROPE,ASIA',
                lang: 'tr',
                q: 'Balkanlar',
            });
            expect(await validate(regionsDto)).toHaveLength(0);

            const countriesDto = plainToInstance(ListCountriesQueryDto, {
                continent: 'EUROPE',
                continents: 'EUROPE,ASIA',
                regions: 'western_europe,east_asia',
                include_cities: 'true',
                lang: 'tr',
                q: 'Roma',
            });
            expect(await validate(countriesDto)).toHaveLength(0);

            const invalidCountriesDto = plainToInstance(ListCountriesQueryDto, {
                include_cities: 'maybe',
            });
            expect(
                (await validate(invalidCountriesDto)).length,
            ).toBeGreaterThan(0);

            const citiesDto = plainToInstance(ListCitiesQueryDto, {
                country_code: 'TR',
                country_codes: 'TR,ES,IT',
                regions: 'western_europe,east_asia',
                continents: 'EUROPE,ASIA',
                lang: 'en',
                q: 'Istanbul',
            });
            expect(await validate(citiesDto)).toHaveLength(0);
        });

        it('getContinents returns all active selectable continents localized with region & country counts', async () => {
            const resTr = await service.getContinents({ lang: 'tr' });
            const resEn = await service.getContinents({ lang: 'en' });

            expect(resTr.lang).toBe('tr');
            expect(resTr.total).toBe(6);
            expect(resTr.continents).toHaveLength(6);
            expect(resTr.continents.some((c) => c.code === 'GLOBAL')).toBe(
                false,
            );

            const europeTr = resTr.continents.find((c) => c.code === 'EUROPE');
            const europeEn = resEn.continents.find((c) => c.code === 'EUROPE');
            expect(europeTr).toEqual(
                expect.objectContaining({
                    code: 'EUROPE',
                    name: 'Avrupa',
                }),
            );
            expect(europeTr?.id).toBeDefined();
            expect(europeTr?.regions_count).toBeGreaterThan(0);
            expect(europeTr?.countries_count).toBeGreaterThan(0);
            expect(europeTr).toHaveProperty('image_url');
            expect(europeEn?.name).toBe('Europe');

            const controller = new GeographyController(service);
            const ctrlRes = await controller.getContinents({ lang: 'en' });
            expect(ctrlRes.total).toBe(6);
        });

        it('getRegions filters strictly by multi-continent input (EUROPE,ASIA / europe,Avrupa) and returns flat & grouped regions', async () => {
            const res = await service.getRegions({
                continents: 'EUROPE,ASIA',
                lang: 'tr',
            });

            expect(res.lang).toBe('tr');
            expect(res.continents_filter).toEqual(['EUROPE', 'ASIA']);
            expect(res.total).toBe(res.regions.length);
            expect(res.total).toBeGreaterThan(0);

            // Strictly only EUROPE and ASIA regions — never AFRICA, NORTH_AMERICA, SOUTH_AMERICA, or OCEANIA
            expect(
                res.regions.every(
                    (r) =>
                        r.continent_code === 'EUROPE' ||
                        r.continent_code === 'ASIA',
                ),
            ).toBe(true);
            expect(
                res.regions.some(
                    (r) =>
                        r.continent_code === 'AFRICA' ||
                        r.continent_code === 'NORTH_AMERICA' ||
                        r.continent_code === 'SOUTH_AMERICA' ||
                        r.continent_code === 'OCEANIA',
                ),
            ).toBe(false);

            // Each region carries parent continent_name
            const balkans = res.regions.find((r) => r.code === 'balkans');
            const eastAsia = res.regions.find((r) => r.code === 'east_asia');
            expect(balkans).toEqual(
                expect.objectContaining({
                    code: 'balkans',
                    name: 'Balkanlar',
                    continent_code: 'EUROPE',
                    continent_name: 'Avrupa',
                }),
            );
            expect(eastAsia).toEqual(
                expect.objectContaining({
                    code: 'east_asia',
                    name: 'Doğu Asya',
                    continent_code: 'ASIA',
                    continent_name: 'Asya',
                }),
            );

            // Grouped strictly by selected continents
            expect(res.grouped.map((g) => g.continent_code)).toEqual([
                'EUROPE',
                'ASIA',
            ]);
            expect(res.grouped[0]).toEqual(
                expect.objectContaining({
                    continent_code: 'EUROPE',
                    continent_name: 'Avrupa',
                }),
            );
            expect(res.grouped[1]).toEqual(
                expect.objectContaining({
                    continent_code: 'ASIA',
                    continent_name: 'Asya',
                }),
            );

            // Supports lowercase & Turkish continent names (europe, Avrupa)
            const turkishAliasRes = await service.getRegions({
                continents: 'Avrupa',
                lang: 'en',
            });
            expect(turkishAliasRes.continents_filter).toEqual(['EUROPE']);
            expect(
                turkishAliasRes.regions.every(
                    (r) => r.continent_code === 'EUROPE',
                ),
            ).toBe(true);
            expect(turkishAliasRes.grouped).toHaveLength(1);
            expect(turkishAliasRes.grouped[0].continent_name).toBe('Europe');

            // Supports q search filter and returns empty on unknown continent
            const qRes = await service.getRegions({
                continents: 'EUROPE,ASIA',
                q: 'Balkans',
                lang: 'tr',
            });
            expect(qRes.regions.map((r) => r.code)).toEqual(['balkans']);
            expect(qRes.grouped).toHaveLength(1);
            expect(qRes.grouped[0].continent_code).toBe('EUROPE');

            const unknownRes = await service.getRegions({
                continents: 'ATLANTIS',
                lang: 'tr',
            });
            expect(unknownRes.regions).toEqual([]);
            expect(unknownRes.grouped).toEqual([]);
            expect(unknownRes.total).toBe(0);

            const controller = new GeographyController(service);
            const ctrlRes = await controller.getRegions({
                continents: 'europe,ASIA',
                lang: 'tr',
            });
            expect(ctrlRes.total).toBe(res.total);
        });

        it('getCountries supports multi-regions, continent intersection, include_cities, region grouping, and city-name search', async () => {
            const res = await service.getCountries({
                regions: 'western_europe,east_asia',
                include_cities: 'true',
                lang: 'tr',
            });

            expect(res.lang).toBe('tr');
            expect(res.total).toBe(res.countries.length);

            const expectedCodes = new Set([
                'DE',
                'FR',
                'BE',
                'NL',
                'ES',
                'GB',
                'IT',
                'TR',
                'JP',
                'RU',
            ]);
            expect(new Set(res.countries.map((c) => c.code))).toEqual(
                expectedCodes,
            );

            // Every country includes region_ids, region_names, and localized cities
            const italy = res.countries.find((c) => c.code === 'IT');
            expect(italy?.region_ids).toEqual(
                expect.arrayContaining(['western_europe']),
            );
            expect(italy?.region_names).toEqual(
                expect.arrayContaining(['Batı Avrupa']),
            );
            expect(italy?.cities).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        slug: 'it:roma',
                        name: 'Roma',
                        localized_name: 'Roma',
                        country_code: 'IT',
                        places_count: 1,
                    }),
                ]),
            );
            expect(italy?.cities?.[0]).toHaveProperty('image_url');

            // Grouped strictly by selected regions
            expect(res.grouped.map((g) => g.region_code)).toEqual([
                'western_europe',
                'east_asia',
            ]);
            expect(res.grouped[0]).toEqual(
                expect.objectContaining({
                    region_id: 'western_europe',
                    region_code: 'western_europe',
                    region_name: 'Batı Avrupa',
                    continent_code: 'EUROPE',
                    continent_name: 'Avrupa',
                }),
            );
            expect(res.grouped[1]).toEqual(
                expect.objectContaining({
                    region_id: 'east_asia',
                    region_code: 'east_asia',
                    region_name: 'Doğu Asya',
                    continent_code: 'ASIA',
                    continent_name: 'Asya',
                }),
            );
            expect(res.grouped[1].countries.map((c) => c.code)).toEqual(
                expect.arrayContaining(['JP', 'RU']),
            );

            // City-name search with include_cities='true' returns matched country + only matched city
            const citySearchRes = await service.getCountries({
                regions: 'western_europe,east_asia',
                include_cities: 'true',
                q: 'Rome',
                lang: 'tr',
            });
            expect(citySearchRes.countries.map((c) => c.code)).toEqual(['IT']);
            expect(
                citySearchRes.countries[0].cities?.map((c) => c.slug),
            ).toEqual(['it:roma']);
            expect(citySearchRes.grouped.map((g) => g.region_code)).toEqual([
                'western_europe',
            ]);

            // Country-name search with include_cities='true' returns all cities of that country
            const countrySearchRes = await service.getCountries({
                regions: 'western_europe,east_asia',
                include_cities: 'true',
                q: 'İtalya',
                lang: 'tr',
            });
            expect(countrySearchRes.countries.map((c) => c.code)).toEqual([
                'IT',
            ]);
            expect(
                (countrySearchRes.countries[0].cities ?? []).length,
            ).toBeGreaterThan(1);

            // Without include_cities='true', cities array is omitted and city-only search does not match country
            const withoutCitiesRes = await service.getCountries({
                regions: 'western_europe',
                q: 'Rome',
                lang: 'tr',
            });
            expect(withoutCitiesRes.countries).toEqual([]);
            expect(withoutCitiesRes.total).toBe(0);

            const plainCountriesRes = await service.getCountries({
                regions: 'east_asia',
                include_cities: 'false',
                lang: 'en',
            });
            expect(plainCountriesRes.countries.every((c) => !c.cities)).toBe(
                true,
            );

            // Intersection of regions + continents excludes incompatible regions/countries
            const intersectionRes = await service.getCountries({
                regions: 'western_europe,east_asia',
                continents: 'EUROPE',
                lang: 'en',
            });
            expect(
                intersectionRes.countries.every(
                    (c) => c.continent_code === 'EUROPE',
                ),
            ).toBe(true);
            expect(
                intersectionRes.countries.some(
                    (c) => c.code === 'JP' || c.code === 'RU',
                ),
            ).toBe(false);
            expect(intersectionRes.grouped.map((g) => g.region_code)).toEqual([
                'western_europe',
            ]);
        });

        it('getCities supports multi country_codes, multi regions, multi continents, and exposes localized_name & country metadata', async () => {
            const byCountryCodes = await service.getCities({
                country_codes: 'TR,ES',
                lang: 'en',
            });

            expect(byCountryCodes.total).toBe(byCountryCodes.cities.length);
            expect(byCountryCodes.total).toBeGreaterThan(0);
            expect(
                byCountryCodes.cities.every(
                    (c) => c.country_code === 'TR' || c.country_code === 'ES',
                ),
            ).toBe(true);

            const istanbul = byCountryCodes.cities.find(
                (c) => c.slug === 'tr:istanbul',
            );
            expect(istanbul).toEqual(
                expect.objectContaining({
                    slug: 'tr:istanbul',
                    name: 'Istanbul',
                    localized_name: 'Istanbul',
                    country_code: 'TR',
                    country_name: 'Turkey',
                    flag_emoji: '🇹🇷',
                }),
            );
            expect(istanbul).toHaveProperty('image_url');

            const madrid = byCountryCodes.cities.find(
                (c) => c.slug === 'es:madrid',
            );
            expect(madrid).toEqual(
                expect.objectContaining({
                    slug: 'es:madrid',
                    country_code: 'ES',
                    country_name: 'Spain',
                    flag_emoji: '🇪🇸',
                }),
            );

            // Multi-regions filter
            const byRegions = await service.getCities({
                regions: 'scandinavia,east_asia',
                lang: 'tr',
            });
            const allowedRegionCountries = new Set([
                'NO',
                'SE',
                'DK',
                'JP',
                'RU',
            ]);
            expect(byRegions.total).toBeGreaterThan(0);
            expect(
                byRegions.cities.every((c) =>
                    allowedRegionCountries.has(c.country_code),
                ),
            ).toBe(true);
            expect(byRegions.cities.some((c) => c.country_code === 'JP')).toBe(
                true,
            );
            expect(byRegions.cities.some((c) => c.country_code === 'TR')).toBe(
                false,
            );

            // Continents + regions + q intersection
            const intersected = await service.getCities({
                continents: 'ASIA',
                regions: 'scandinavia,east_asia',
                q: 'Tokyo',
                lang: 'tr',
            });
            expect(intersected.cities.map((c) => c.slug)).toEqual(['jp:tokyo']);
            expect(intersected.total).toBe(1);
        });
    });
});
