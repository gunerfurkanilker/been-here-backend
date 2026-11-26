import { Hemisphere } from '../enums';

export type ContinentCode =
    | 'GLOBAL'
    | 'EUROPE'
    | 'ASIA'
    | 'NORTH_AMERICA'
    | 'SOUTH_AMERICA'
    | 'AFRICA'
    | 'OCEANIA';

export type SelectableContinentCode = Exclude<ContinentCode, 'GLOBAL'>;

export interface DistrictMetadata {
    name: string;
    name_translations?: Record<string, string>;
    image_url?: string;
    is_popular?: boolean;
}

export interface CityMetadata {
    name: string;
    image_url: string;
    name_translations?: Record<string, string>;
    is_popular?: boolean;
    districts?: DistrictMetadata[];
}

export interface CountryCurrencyInfo {
    code: string;
    symbol: string;
    name_tr: string;
}

export interface BaselineExchangeRateEntry {
    symbol: string;
    name_tr: string;
    rate_per_usd: number;
}

export interface CountryMetadata {
    code: string;
    name_tr: string;
    name_en: string;
    continent: SelectableContinentCode;
    hemisphere?: Hemisphere;
    flag_emoji: string;
    image_url: string;
    currency_code: string;
    currency_symbol: string;
    currency_name_tr: string;
    aliases?: string[];
    cities?: CityMetadata[];
}

export const DEFAULT_CURRENCY: CountryCurrencyInfo = {
    code: 'USD',
    symbol: '$',
    name_tr: 'ABD Doları',
};

export const BASELINE_USD_EXCHANGE_RATES: Record<
    string,
    BaselineExchangeRateEntry
> = {
    USD: { symbol: '$', name_tr: 'ABD Doları', rate_per_usd: 1 },
    TRY: { symbol: '₺', name_tr: 'Türk Lirası', rate_per_usd: 34.5 },
    EUR: { symbol: '€', name_tr: 'Euro', rate_per_usd: 0.92 },
    GBP: { symbol: '£', name_tr: 'İngiliz Sterlini', rate_per_usd: 0.79 },
    CHF: { symbol: 'CHF', name_tr: 'İsviçre Frangı', rate_per_usd: 0.88 },
    JPY: { symbol: '¥', name_tr: 'Japon Yeni', rate_per_usd: 154.0 },
    THB: { symbol: '฿', name_tr: 'Tayland Bahtı', rate_per_usd: 34.8 },
    AED: { symbol: 'د.إ', name_tr: 'BAE Dirhemi', rate_per_usd: 3.6725 },
    SAR: { symbol: '﷼', name_tr: 'Suudi Arabistan Riyali', rate_per_usd: 3.75 },
    CNY: { symbol: '¥', name_tr: 'Çin Yuanı', rate_per_usd: 7.22 },
    KRW: { symbol: '₩', name_tr: 'Güney Kore Wonu', rate_per_usd: 1390.0 },
    IDR: { symbol: 'Rp', name_tr: 'Endonezya Rupiahı', rate_per_usd: 15800.0 },
    INR: { symbol: '₹', name_tr: 'Hindistan Rupisi', rate_per_usd: 84.4 },
    CAD: { symbol: 'CA$', name_tr: 'Kanada Doları', rate_per_usd: 1.4 },
    AUD: { symbol: 'A$', name_tr: 'Avustralya Doları', rate_per_usd: 1.54 },
    NZD: { symbol: 'NZ$', name_tr: 'Yeni Zelanda Doları', rate_per_usd: 1.69 },
    MXN: { symbol: 'MX$', name_tr: 'Meksika Pesosu', rate_per_usd: 20.3 },
    BRL: { symbol: 'R$', name_tr: 'Brezilya Reali', rate_per_usd: 5.78 },
    ARS: { symbol: 'AR$', name_tr: 'Arjantin Pesosu', rate_per_usd: 1000.0 },
    CLP: { symbol: 'CL$', name_tr: 'Şili Pesosu', rate_per_usd: 970.0 },
    PEN: { symbol: 'S/', name_tr: 'Peru Solü', rate_per_usd: 3.78 },
    COP: { symbol: 'CO$', name_tr: 'Kolombiya Pesosu', rate_per_usd: 4400.0 },
    EGP: { symbol: 'E£', name_tr: 'Mısır Lirası', rate_per_usd: 49.3 },
    MAD: { symbol: 'MAD', name_tr: 'Fas Dirhemi', rate_per_usd: 9.95 },
    ZAR: { symbol: 'R', name_tr: 'Güney Afrika Randı', rate_per_usd: 18.0 },
    BAM: {
        symbol: 'KM',
        name_tr: 'Bosna Hersek Konvertibl Markı',
        rate_per_usd: 1.8,
    },
    RSD: { symbol: 'din.', name_tr: 'Sırp Dinarı', rate_per_usd: 108.0 },
    ALL: { symbol: 'L', name_tr: 'Arnavutluk Leki', rate_per_usd: 91.0 },
    MKD: { symbol: 'ден', name_tr: 'Makedon Dinarı', rate_per_usd: 56.5 },
    BGN: { symbol: 'лв', name_tr: 'Bulgar Levası', rate_per_usd: 1.8 },
    CZK: { symbol: 'Kč', name_tr: 'Çek Korunası', rate_per_usd: 23.5 },
    HUF: { symbol: 'Ft', name_tr: 'Macar Forinti', rate_per_usd: 380.0 },
    PLN: { symbol: 'zł', name_tr: 'Polonya Zlotisi', rate_per_usd: 4.05 },
    DKK: { symbol: 'kr', name_tr: 'Danimarka Kronu', rate_per_usd: 6.88 },
    NOK: { symbol: 'kr', name_tr: 'Norveç Kronu', rate_per_usd: 10.9 },
    SEK: { symbol: 'kr', name_tr: 'İsveç Kronu', rate_per_usd: 10.7 },
    RUB: { symbol: '₽', name_tr: 'Rus Rublesi', rate_per_usd: 96.0 },
    SGD: { symbol: 'S$', name_tr: 'Singapur Doları', rate_per_usd: 1.34 },
    MYR: { symbol: 'RM', name_tr: 'Malezya Ringgiti', rate_per_usd: 4.45 },
    HKD: { symbol: 'HK$', name_tr: 'Hong Kong Doları', rate_per_usd: 7.78 },
    QAR: { symbol: 'QR', name_tr: 'Katar Riyali', rate_per_usd: 3.64 },
    GEL: { symbol: '₾', name_tr: 'Gürcistan Larisi', rate_per_usd: 2.72 },
    AZN: { symbol: '₼', name_tr: 'Azerbaycan Manatı', rate_per_usd: 1.7 },
    RON: { symbol: 'lei', name_tr: 'Romen Leyi', rate_per_usd: 4.58 },
};

export interface SubRegionMetadata {
    id: string;
    name_tr: string;
    name_en: string;
    continent: SelectableContinentCode;
    country_codes: string[];
    image_url: string;
}

export interface CountryMatchers {
    codes: string[];
    namesAndCodesLower: string[];
}

export const CONTINENT_LABELS: Record<
    ContinentCode,
    { name_tr: string; name_en: string; image_url: string }
> = {
    GLOBAL: {
        name_tr: 'Global',
        name_en: 'Global',
        image_url:
            'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=700&q=80',
    },
    EUROPE: {
        name_tr: 'Avrupa',
        name_en: 'Europe',
        image_url:
            'https://images.unsplash.com/photo-1499856871958-5b9627545d1a?auto=format&fit=crop&w=700&q=80',
    },
    ASIA: {
        name_tr: 'Asya',
        name_en: 'Asia',
        image_url:
            'https://images.unsplash.com/photo-1493976040374-85c8e12f0c0e?auto=format&fit=crop&w=700&q=80',
    },
    NORTH_AMERICA: {
        name_tr: 'Kuzey Amerika',
        name_en: 'North America',
        image_url:
            'https://images.unsplash.com/photo-1485738422979-f5c462d49f74?auto=format&fit=crop&w=700&q=80',
    },
    SOUTH_AMERICA: {
        name_tr: 'Güney Amerika',
        name_en: 'South America',
        image_url:
            'https://images.unsplash.com/photo-1483729558449-99ef09a8c325?auto=format&fit=crop&w=700&q=80',
    },
    AFRICA: {
        name_tr: 'Afrika',
        name_en: 'Africa',
        image_url:
            'https://images.unsplash.com/photo-1539020140153-e479b8c22e70?auto=format&fit=crop&w=700&q=80',
    },
    OCEANIA: {
        name_tr: 'Okyanusya',
        name_en: 'Oceania',
        image_url:
            'https://images.unsplash.com/photo-1506973035872-a4ec16b8e8d9?auto=format&fit=crop&w=700&q=80',
    },
};

export const COUNTRIES_CATALOG: CountryMetadata[] = [
    // EUROPE
    {
        code: 'TR',
        name_tr: 'Türkiye',
        name_en: 'Turkey',
        continent: 'EUROPE',
        flag_emoji: '🇹🇷',
        currency_code: 'TRY',
        currency_symbol: '₺',
        currency_name_tr: 'Türk Lirası',
        image_url:
            'https://images.unsplash.com/photo-1524231757912-21f4fe3a7200?auto=format&fit=crop&w=700&q=80',
        aliases: ['Turkiye', 'Türkiye Cumhuriyeti', 'Republic of Turkey'],
        cities: [
            {
                name: 'İstanbul',
                name_translations: { tr: 'İstanbul', en: 'Istanbul' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1524231757912-21f4fe3a7200?auto=format&fit=crop&w=600&q=80',
                districts: [
                    {
                        name: 'Beyoğlu',
                        name_translations: { tr: 'Beyoğlu', en: 'Beyoglu' },
                        is_popular: true,
                    },
                    {
                        name: 'Fatih',
                        name_translations: { tr: 'Fatih', en: 'Fatih' },
                        is_popular: true,
                    },
                    {
                        name: 'Kadıköy',
                        name_translations: { tr: 'Kadıköy', en: 'Kadikoy' },
                        is_popular: true,
                    },
                    {
                        name: 'Beşiktaş',
                        name_translations: { tr: 'Beşiktaş', en: 'Besiktas' },
                        is_popular: true,
                    },
                ],
            },
            {
                name: 'İzmir',
                name_translations: { tr: 'İzmir', en: 'Izmir' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1?auto=format&fit=crop&w=600&q=80',
                districts: [
                    {
                        name: 'Konak',
                        name_translations: { tr: 'Konak', en: 'Konak' },
                        is_popular: true,
                    },
                    {
                        name: 'Selçuk',
                        name_translations: { tr: 'Selçuk', en: 'Selcuk' },
                        is_popular: true,
                    },
                    {
                        name: 'Bergama',
                        name_translations: { tr: 'Bergama', en: 'Bergama' },
                    },
                    {
                        name: 'Çeşme',
                        name_translations: { tr: 'Çeşme', en: 'Cesme' },
                        is_popular: true,
                        image_url:
                            'https://images.unsplash.com/photo-1544551763-46a013bb70d5?auto=format&fit=crop&w=600&q=80',
                    },
                    {
                        name: 'Urla',
                        name_translations: { tr: 'Urla', en: 'Urla' },
                        image_url:
                            'https://images.unsplash.com/photo-1510812431401-41d2bd2722f3?auto=format&fit=crop&w=600&q=80',
                    },
                    {
                        name: 'Alaçatı',
                        name_translations: { tr: 'Alaçatı', en: 'Alacati' },
                        is_popular: true,
                    },
                ],
            },
            {
                name: 'Ankara',
                name_translations: { tr: 'Ankara', en: 'Ankara' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1569383746724-6f1b882b8f46?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Antalya',
                name_translations: { tr: 'Antalya', en: 'Antalya' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=600&q=80',
                districts: [
                    {
                        name: 'Kaş',
                        name_translations: { tr: 'Kaş', en: 'Kas' },
                        is_popular: true,
                    },
                    {
                        name: 'Muratpaşa',
                        name_translations: {
                            tr: 'Muratpaşa',
                            en: 'Muratpasa',
                        },
                    },
                    {
                        name: 'Aksu',
                        name_translations: { tr: 'Aksu', en: 'Aksu' },
                    },
                    {
                        name: 'Alanya',
                        name_translations: { tr: 'Alanya', en: 'Alanya' },
                        is_popular: true,
                    },
                ],
            },
            {
                name: 'Muğla',
                name_translations: { tr: 'Muğla', en: 'Mugla' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1533105079780-92b9be482077?auto=format&fit=crop&w=600&q=80',
                districts: [
                    {
                        name: 'Fethiye',
                        name_translations: { tr: 'Fethiye', en: 'Fethiye' },
                        is_popular: true,
                        image_url:
                            'https://images.unsplash.com/photo-1533105079780-92b9be482077?auto=format&fit=crop&w=600&q=80',
                    },
                    {
                        name: 'Marmaris',
                        name_translations: { tr: 'Marmaris', en: 'Marmaris' },
                        is_popular: true,
                        image_url:
                            'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=600&q=80',
                    },
                    {
                        name: 'Bodrum',
                        name_translations: { tr: 'Bodrum', en: 'Bodrum' },
                        is_popular: true,
                    },
                ],
            },
            {
                name: 'Nevşehir',
                name_translations: { tr: 'Nevşehir', en: 'Nevsehir' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1641128324972-af3212f0f6bd?auto=format&fit=crop&w=600&q=80',
                districts: [
                    {
                        name: 'Göreme',
                        name_translations: { tr: 'Göreme', en: 'Goreme' },
                        is_popular: true,
                        image_url:
                            'https://images.unsplash.com/photo-1527838832700-5059252407fa?auto=format&fit=crop&w=600&q=80',
                    },
                    {
                        name: 'Ürgüp',
                        name_translations: { tr: 'Ürgüp', en: 'Urgup' },
                        is_popular: true,
                        image_url:
                            'https://images.unsplash.com/photo-1570939274717-7eda259b50ed?auto=format&fit=crop&w=600&q=80',
                    },
                ],
            },
            {
                name: 'Aydın',
                name_translations: { tr: 'Aydın', en: 'Aydin' },
                image_url:
                    'https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1?auto=format&fit=crop&w=600&q=80',
                districts: [
                    {
                        name: 'Karacasu',
                        name_translations: { tr: 'Karacasu', en: 'Karacasu' },
                    },
                    {
                        name: 'Kuşadası',
                        name_translations: { tr: 'Kuşadası', en: 'Kusadasi' },
                        is_popular: true,
                    },
                ],
            },
            {
                name: 'Bursa',
                name_translations: { tr: 'Bursa', en: 'Bursa' },
                image_url:
                    'https://images.unsplash.com/photo-1524231757912-21f4fe3a7200?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Çanakkale',
                name_translations: { tr: 'Çanakkale', en: 'Canakkale' },
                image_url:
                    'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Denizli',
                name_translations: { tr: 'Denizli', en: 'Denizli' },
                image_url:
                    'https://images.unsplash.com/photo-1527838832700-5059252407fa?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Gaziantep',
                name_translations: { tr: 'Gaziantep', en: 'Gaziantep' },
                image_url:
                    'https://images.unsplash.com/photo-1569383746724-6f1b882b8f46?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Mardin',
                name_translations: { tr: 'Mardin', en: 'Mardin' },
                image_url:
                    'https://images.unsplash.com/photo-1570939274717-7eda259b50ed?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Trabzon',
                name_translations: { tr: 'Trabzon', en: 'Trabzon' },
                image_url:
                    'https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Rize',
                name_translations: { tr: 'Rize', en: 'Rize' },
                image_url:
                    'https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Kars',
                name_translations: { tr: 'Kars', en: 'Kars' },
                image_url:
                    'https://images.unsplash.com/photo-1641128324972-af3212f0f6bd?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Eskişehir',
                name_translations: { tr: 'Eskişehir', en: 'Eskisehir' },
                image_url:
                    'https://images.unsplash.com/photo-1569383746724-6f1b882b8f46?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Konya',
                name_translations: { tr: 'Konya', en: 'Konya' },
                image_url:
                    'https://images.unsplash.com/photo-1569383746724-6f1b882b8f46?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Adana',
                name_translations: { tr: 'Adana', en: 'Adana' },
                image_url:
                    'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Hatay',
                name_translations: { tr: 'Hatay', en: 'Hatay' },
                image_url:
                    'https://images.unsplash.com/photo-1570939274717-7eda259b50ed?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Şanlıurfa',
                name_translations: { tr: 'Şanlıurfa', en: 'Sanliurfa' },
                image_url:
                    'https://images.unsplash.com/photo-1570939274717-7eda259b50ed?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'DE',
        name_tr: 'Almanya',
        name_en: 'Germany',
        continent: 'EUROPE',
        flag_emoji: '🇩🇪',
        currency_code: 'EUR',
        currency_symbol: '€',
        currency_name_tr: 'Euro',
        image_url:
            'https://images.unsplash.com/photo-1560969184-10fe8719e047?auto=format&fit=crop&w=700&q=80',
        aliases: ['Deutschland', 'Federal Republic of Germany'],
        cities: [
            {
                name: 'Berlin',
                name_translations: { tr: 'Berlin', en: 'Berlin' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1560969184-10fe8719e047?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Köln',
                name_translations: { tr: 'Köln', en: 'Cologne' },
                image_url:
                    'https://images.unsplash.com/photo-1528728329032-2972f65dfb3f?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Münih',
                name_translations: { tr: 'Münih', en: 'Munich' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'FR',
        name_tr: 'Fransa',
        name_en: 'France',
        continent: 'EUROPE',
        flag_emoji: '🇫🇷',
        currency_code: 'EUR',
        currency_symbol: '€',
        currency_name_tr: 'Euro',
        image_url:
            'https://images.unsplash.com/photo-1502602898657-3e91760cbb34?auto=format&fit=crop&w=700&q=80',
        aliases: ['République française', 'Republique Francaise'],
        cities: [
            {
                name: 'Paris',
                name_translations: { tr: 'Paris', en: 'Paris' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1502602898657-3e91760cbb34?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Lyon',
                name_translations: { tr: 'Lyon', en: 'Lyon' },
                image_url:
                    'https://images.unsplash.com/photo-1524396309943-e03f5249f002?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Marsilya',
                name_translations: { tr: 'Marsilya', en: 'Marseille' },
                image_url:
                    'https://images.unsplash.com/photo-1565019011521-b0575cbb57c9?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Nice',
                name_translations: { tr: 'Nice', en: 'Nice' },
                image_url:
                    'https://images.unsplash.com/photo-1491166617655-0723a0999cfc?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'BE',
        name_tr: 'Belçika',
        name_en: 'Belgium',
        continent: 'EUROPE',
        flag_emoji: '🇧🇪',
        currency_code: 'EUR',
        currency_symbol: '€',
        currency_name_tr: 'Euro',
        image_url:
            'https://images.unsplash.com/photo-1491557345352-5929e343eb89?auto=format&fit=crop&w=700&q=80',
        aliases: ['Belgie', 'Belgique', 'Belcika'],
        cities: [
            {
                name: 'Brugge',
                name_translations: { tr: 'Brugge', en: 'Bruges' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1491557345352-5929e343eb89?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Brüksel',
                name_translations: { tr: 'Brüksel', en: 'Brussels' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1559113202-c916b8e44373?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'IT',
        name_tr: 'İtalya',
        name_en: 'Italy',
        continent: 'EUROPE',
        flag_emoji: '🇮🇹',
        currency_code: 'EUR',
        currency_symbol: '€',
        currency_name_tr: 'Euro',
        image_url:
            'https://images.unsplash.com/photo-1516483638261-f4dbaf036963?auto=format&fit=crop&w=700&q=80',
        aliases: ['Italia', 'Italya'],
        cities: [
            {
                name: 'Roma',
                name_translations: { tr: 'Roma', en: 'Rome' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1552832230-c0197dd311b5?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Floransa',
                name_translations: { tr: 'Floransa', en: 'Florence' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1541370976299-4d24ebbc9077?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Venedik',
                name_translations: { tr: 'Venedik', en: 'Venice' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1514890547357-a9ee288728e0?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Milano',
                name_translations: { tr: 'Milano', en: 'Milan' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1520175480921-4edfa2983e0f?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Napoli',
                name_translations: { tr: 'Napoli', en: 'Naples' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1516483638261-f4dbaf036963?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Como',
                name_translations: { tr: 'Como', en: 'Como' },
                image_url:
                    'https://images.unsplash.com/photo-1534445867742-43195f401b6c?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Cinque Terre',
                name_translations: { tr: 'Cinque Terre', en: 'Cinque Terre' },
                image_url:
                    'https://images.unsplash.com/photo-1516483638261-f4dbaf036963?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'ES',
        name_tr: 'İspanya',
        name_en: 'Spain',
        continent: 'EUROPE',
        flag_emoji: '🇪🇸',
        currency_code: 'EUR',
        currency_symbol: '€',
        currency_name_tr: 'Euro',
        image_url:
            'https://images.unsplash.com/photo-1543783207-ec64e4d95325?auto=format&fit=crop&w=700&q=80',
        aliases: ['España', 'Espana', 'Ispanya'],
        cities: [
            {
                name: 'Sevilla',
                name_translations: { tr: 'Sevilla', en: 'Seville' },
                image_url:
                    'https://images.unsplash.com/photo-1558642084-fd07fae5282e?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Cadiz',
                name_translations: { tr: 'Cadiz', en: 'Cadiz' },
                image_url:
                    'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Madrid',
                name_translations: { tr: 'Madrid', en: 'Madrid' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1539037116277-4db20889f2d4?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Barselona',
                name_translations: { tr: 'Barselona', en: 'Barcelona' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1583422409516-2895a77efded?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'NL',
        name_tr: 'Hollanda',
        name_en: 'Netherlands',
        continent: 'EUROPE',
        flag_emoji: '🇳🇱',
        currency_code: 'EUR',
        currency_symbol: '€',
        currency_name_tr: 'Euro',
        image_url:
            'https://images.unsplash.com/photo-1512470876302-972faa2aa9a4?auto=format&fit=crop&w=700&q=80',
        aliases: ['The Netherlands', 'Nederland', 'Holland'],
        cities: [
            {
                name: 'Amsterdam',
                name_translations: { tr: 'Amsterdam', en: 'Amsterdam' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1512470876302-972faa2aa9a4?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Rotterdam',
                name_translations: { tr: 'Rotterdam', en: 'Rotterdam' },
                image_url:
                    'https://images.unsplash.com/photo-1543783207-ec64e4d95325?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'GB',
        name_tr: 'İngiltere',
        name_en: 'United Kingdom',
        continent: 'EUROPE',
        flag_emoji: '🇬🇧',
        currency_code: 'GBP',
        currency_symbol: '£',
        currency_name_tr: 'İngiliz Sterlini',
        image_url:
            'https://images.unsplash.com/photo-1513635269975-59663e0ac1ad?auto=format&fit=crop&w=700&q=80',
        aliases: [
            'UK',
            'United Kingdom',
            'Birleşik Krallık',
            'Birlesik Krallik',
            'England',
            'Great Britain',
            'Ingiltere',
        ],
        cities: [
            {
                name: 'Londra',
                name_translations: { tr: 'Londra', en: 'London' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1513635269975-59663e0ac1ad?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Manchester',
                name_translations: { tr: 'Manchester', en: 'Manchester' },
                image_url:
                    'https://images.unsplash.com/photo-1515586838455-8f8f940d6853?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'York',
                name_translations: { tr: 'York', en: 'York' },
                image_url:
                    'https://images.unsplash.com/photo-1580655653885-65763b2597d0?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'GR',
        name_tr: 'Yunanistan',
        name_en: 'Greece',
        continent: 'EUROPE',
        flag_emoji: '🇬🇷',
        currency_code: 'EUR',
        currency_symbol: '€',
        currency_name_tr: 'Euro',
        image_url:
            'https://images.unsplash.com/photo-1533105079780-92b9be482077?auto=format&fit=crop&w=700&q=80',
        aliases: ['Hellas', 'Ellada'],
        cities: [
            {
                name: 'Atina',
                name_translations: { tr: 'Atina', en: 'Athens' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1555993539-1732b0258235?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Santorini',
                name_translations: { tr: 'Santorini', en: 'Santorini' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1533105079780-92b9be482077?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Selanik',
                name_translations: { tr: 'Selanik', en: 'Thessaloniki' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'HR',
        name_tr: 'Hırvatistan',
        name_en: 'Croatia',
        continent: 'EUROPE',
        flag_emoji: '🇭🇷',
        currency_code: 'EUR',
        currency_symbol: '€',
        currency_name_tr: 'Euro',
        image_url:
            'https://images.unsplash.com/photo-1555990793-da11153b2473?auto=format&fit=crop&w=700&q=80',
        aliases: ['Hrvatska', 'Hirvatistan', 'Republic of Croatia'],
        cities: [
            {
                name: 'Dubrovnik',
                name_translations: { tr: 'Dubrovnik', en: 'Dubrovnik' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1555990793-da11153b2473?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Split',
                name_translations: { tr: 'Split', en: 'Split' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1590523277543-a94d2e4eb00b?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Zagreb',
                name_translations: { tr: 'Zagreb', en: 'Zagreb' },
                image_url:
                    'https://images.unsplash.com/photo-1565019011521-b0575cbb57c9?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'BA',
        name_tr: 'Bosna-Hersek',
        name_en: 'Bosnia and Herzegovina',
        continent: 'EUROPE',
        flag_emoji: '🇧🇦',
        currency_code: 'BAM',
        currency_symbol: 'KM',
        currency_name_tr: 'Bosna Hersek Konvertibl Markı',
        image_url:
            'https://images.unsplash.com/photo-1565019011521-b0575cbb57c9?auto=format&fit=crop&w=700&q=80',
        aliases: ['Bosna Hersek', 'Bosna', 'Bosnia', 'Bosna i Hercegovina'],
        cities: [
            {
                name: 'Saraybosna',
                name_translations: { tr: 'Saraybosna', en: 'Sarajevo' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1565019011521-b0575cbb57c9?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Mostar',
                name_translations: { tr: 'Mostar', en: 'Mostar' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1555990793-da11153b2473?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'RS',
        name_tr: 'Sırbistan',
        name_en: 'Serbia',
        continent: 'EUROPE',
        flag_emoji: '🇷🇸',
        currency_code: 'RSD',
        currency_symbol: 'din.',
        currency_name_tr: 'Sırp Dinarı',
        image_url:
            'https://images.unsplash.com/photo-1541849546-216549ae216d?auto=format&fit=crop&w=700&q=80',
        aliases: ['Srbija', 'Sirbistan', 'Republic of Serbia'],
        cities: [
            {
                name: 'Belgrad',
                name_translations: { tr: 'Belgrad', en: 'Belgrade' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1541849546-216549ae216d?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Novi Sad',
                name_translations: { tr: 'Novi Sad', en: 'Novi Sad' },
                image_url:
                    'https://images.unsplash.com/photo-1519671482749-fd09be7ccebf?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'ME',
        name_tr: 'Karadağ',
        name_en: 'Montenegro',
        continent: 'EUROPE',
        flag_emoji: '🇲🇪',
        currency_code: 'EUR',
        currency_symbol: '€',
        currency_name_tr: 'Euro',
        image_url:
            'https://images.unsplash.com/photo-1555990793-da11153b2473?auto=format&fit=crop&w=700&q=80',
        aliases: ['Crna Gora', 'Karadag'],
        cities: [
            {
                name: 'Kotor',
                name_translations: { tr: 'Kotor', en: 'Kotor' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1555990793-da11153b2473?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Budva',
                name_translations: { tr: 'Budva', en: 'Budva' },
                image_url:
                    'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'AL',
        name_tr: 'Arnavutluk',
        name_en: 'Albania',
        continent: 'EUROPE',
        flag_emoji: '🇦🇱',
        currency_code: 'ALL',
        currency_symbol: 'L',
        currency_name_tr: 'Arnavutluk Leki',
        image_url:
            'https://images.unsplash.com/photo-1533105079780-92b9be482077?auto=format&fit=crop&w=700&q=80',
        aliases: ['Shqipëria', 'Shqiperia'],
        cities: [
            {
                name: 'Tiran',
                name_translations: { tr: 'Tiran', en: 'Tirana' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1533105079780-92b9be482077?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Ksamil',
                name_translations: { tr: 'Ksamil', en: 'Ksamil' },
                image_url:
                    'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'MK',
        name_tr: 'Kuzey Makedonya',
        name_en: 'North Macedonia',
        continent: 'EUROPE',
        flag_emoji: '🇲🇰',
        currency_code: 'MKD',
        currency_symbol: 'ден',
        currency_name_tr: 'Makedon Dinarı',
        image_url:
            'https://images.unsplash.com/photo-1519671482749-fd09be7ccebf?auto=format&fit=crop&w=700&q=80',
        aliases: ['Makedonya', 'Macedonia', 'Severna Makedonija'],
        cities: [
            {
                name: 'Üsküp',
                name_translations: { tr: 'Üsküp', en: 'Skopje' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1519671482749-fd09be7ccebf?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Ohri',
                name_translations: { tr: 'Ohri', en: 'Ohrid' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'BG',
        name_tr: 'Bulgaristan',
        name_en: 'Bulgaria',
        continent: 'EUROPE',
        flag_emoji: '🇧🇬',
        currency_code: 'BGN',
        currency_symbol: 'лв',
        currency_name_tr: 'Bulgar Levası',
        image_url:
            'https://images.unsplash.com/photo-1519197924294-4ba991a11128?auto=format&fit=crop&w=700&q=80',
        aliases: ['Balgariya', 'Republic of Bulgaria'],
        cities: [
            {
                name: 'Sofya',
                name_translations: { tr: 'Sofya', en: 'Sofia' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1519197924294-4ba991a11128?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Filibe',
                name_translations: { tr: 'Filibe', en: 'Plovdiv' },
                image_url:
                    'https://images.unsplash.com/photo-1516550893923-42d28e5677af?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'SI',
        name_tr: 'Slovenya',
        name_en: 'Slovenia',
        continent: 'EUROPE',
        flag_emoji: '🇸🇮',
        currency_code: 'EUR',
        currency_symbol: '€',
        currency_name_tr: 'Euro',
        image_url:
            'https://images.unsplash.com/photo-1530122037265-a5f1f91d3b99?auto=format&fit=crop&w=700&q=80',
        aliases: ['Slovenija'],
        cities: [
            {
                name: 'Ljubljana',
                name_translations: { tr: 'Ljubljana', en: 'Ljubljana' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1530122037265-a5f1f91d3b99?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Bled',
                name_translations: { tr: 'Bled', en: 'Bled' },
                image_url:
                    'https://images.unsplash.com/photo-1516550893923-42d28e5677af?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'AT',
        name_tr: 'Avusturya',
        name_en: 'Austria',
        continent: 'EUROPE',
        flag_emoji: '🇦🇹',
        currency_code: 'EUR',
        currency_symbol: '€',
        currency_name_tr: 'Euro',
        image_url:
            'https://images.unsplash.com/photo-1516550893923-42d28e5677af?auto=format&fit=crop&w=700&q=80',
        aliases: ['Österreich', 'Osterreich'],
        cities: [
            {
                name: 'Viyana',
                name_translations: { tr: 'Viyana', en: 'Vienna' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1516550893923-42d28e5677af?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Salzburg',
                name_translations: { tr: 'Salzburg', en: 'Salzburg' },
                image_url:
                    'https://images.unsplash.com/photo-1519671482749-fd09be7ccebf?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'CH',
        name_tr: 'İsviçre',
        name_en: 'Switzerland',
        continent: 'EUROPE',
        flag_emoji: '🇨🇭',
        currency_code: 'CHF',
        currency_symbol: 'CHF',
        currency_name_tr: 'İsviçre Frangı',
        image_url:
            'https://images.unsplash.com/photo-1530122037265-a5f1f91d3b99?auto=format&fit=crop&w=700&q=80',
        aliases: ['Schweiz', 'Suisse', 'Svizzera', 'Isvicre'],
        cities: [
            {
                name: 'Zürih',
                name_translations: { tr: 'Zürih', en: 'Zurich' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1515488764276-beab7607c1e6?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Cenevre',
                name_translations: { tr: 'Cenevre', en: 'Geneva' },
                image_url:
                    'https://images.unsplash.com/photo-1530122037265-a5f1f91d3b99?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'PT',
        name_tr: 'Portekiz',
        name_en: 'Portugal',
        continent: 'EUROPE',
        flag_emoji: '🇵🇹',
        currency_code: 'EUR',
        currency_symbol: '€',
        currency_name_tr: 'Euro',
        image_url:
            'https://images.unsplash.com/photo-1555881400-74d7acaacd8b?auto=format&fit=crop&w=700&q=80',
        aliases: ['República Portuguesa', 'Republica Portuguesa'],
        cities: [
            {
                name: 'Lizbon',
                name_translations: { tr: 'Lizbon', en: 'Lisbon' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1555881400-74d7acaacd8b?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Porto',
                name_translations: { tr: 'Porto', en: 'Porto' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1513735492246-483525079686?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'CZ',
        name_tr: 'Çekya',
        name_en: 'Czechia',
        continent: 'EUROPE',
        flag_emoji: '🇨🇿',
        currency_code: 'CZK',
        currency_symbol: 'Kč',
        currency_name_tr: 'Çek Korunası',
        image_url:
            'https://images.unsplash.com/photo-1541849546-216549ae216d?auto=format&fit=crop&w=700&q=80',
        aliases: ['Czech Republic', 'Çek Cumhuriyeti', 'Cekya'],
        cities: [
            {
                name: 'Prag',
                name_translations: { tr: 'Prag', en: 'Prague' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1541849546-216549ae216d?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Cesky Krumlov',
                name_translations: {
                    tr: 'Cesky Krumlov',
                    en: 'Český Krumlov',
                },
                image_url:
                    'https://images.unsplash.com/photo-1519671482749-fd09be7ccebf?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'HU',
        name_tr: 'Macaristan',
        name_en: 'Hungary',
        continent: 'EUROPE',
        flag_emoji: '🇭🇺',
        currency_code: 'HUF',
        currency_symbol: 'Ft',
        currency_name_tr: 'Macar Forinti',
        image_url:
            'https://images.unsplash.com/photo-1534447677768-be436bb09401?auto=format&fit=crop&w=700&q=80',
        aliases: ['Magyarország', 'Magyarorszag'],
        cities: [
            {
                name: 'Budapeşte',
                name_translations: { tr: 'Budapeşte', en: 'Budapest' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1534447677768-be436bb09401?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Estergon',
                name_translations: { tr: 'Estergon', en: 'Esztergom' },
                image_url:
                    'https://images.unsplash.com/photo-1516483638261-f4dbaf036963?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'PL',
        name_tr: 'Polonya',
        name_en: 'Poland',
        continent: 'EUROPE',
        flag_emoji: '🇵🇱',
        currency_code: 'PLN',
        currency_symbol: 'zł',
        currency_name_tr: 'Polonya Zlotisi',
        image_url:
            'https://images.unsplash.com/photo-1519197924294-4ba991a11128?auto=format&fit=crop&w=700&q=80',
        aliases: ['Polska'],
        cities: [
            {
                name: 'Krakov',
                name_translations: { tr: 'Krakov', en: 'Kraków' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1519197924294-4ba991a11128?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Varşova',
                name_translations: { tr: 'Varşova', en: 'Warsaw' },
                image_url:
                    'https://images.unsplash.com/photo-1607427293702-036933bbf746?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'DK',
        name_tr: 'Danimarka',
        name_en: 'Denmark',
        continent: 'EUROPE',
        flag_emoji: '🇩🇰',
        currency_code: 'DKK',
        currency_symbol: 'kr',
        currency_name_tr: 'Danimarka Kronu',
        image_url:
            'https://images.unsplash.com/photo-1513622470522-26c3c8a854bc?auto=format&fit=crop&w=700&q=80',
        aliases: ['Danmark', 'Kingdom of Denmark'],
        cities: [
            {
                name: 'Kopenhag',
                name_translations: { tr: 'Kopenhag', en: 'Copenhagen' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1513622470522-26c3c8a854bc?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Aarhus',
                name_translations: { tr: 'Aarhus', en: 'Aarhus' },
                image_url:
                    'https://images.unsplash.com/photo-1509356843151-3e7d96241e11?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'NO',
        name_tr: 'Norveç',
        name_en: 'Norway',
        continent: 'EUROPE',
        flag_emoji: '🇳🇴',
        currency_code: 'NOK',
        currency_symbol: 'kr',
        currency_name_tr: 'Norveç Kronu',
        image_url:
            'https://images.unsplash.com/photo-1509356843151-3e7d96241e11?auto=format&fit=crop&w=700&q=80',
        aliases: ['Norge', 'Norvec'],
        cities: [
            {
                name: 'Oslo',
                name_translations: { tr: 'Oslo', en: 'Oslo' },
                image_url:
                    'https://images.unsplash.com/photo-1509356843151-3e7d96241e11?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Bergen',
                name_translations: { tr: 'Bergen', en: 'Bergen' },
                image_url:
                    'https://images.unsplash.com/photo-1516483638261-f4dbaf036963?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Tromsø',
                name_translations: { tr: 'Tromsø', en: 'Tromso' },
                image_url:
                    'https://images.unsplash.com/photo-1517411032315-54ef2cb783bb?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'SE',
        name_tr: 'İsveç',
        name_en: 'Sweden',
        continent: 'EUROPE',
        flag_emoji: '🇸🇪',
        currency_code: 'SEK',
        currency_symbol: 'kr',
        currency_name_tr: 'İsveç Kronu',
        image_url:
            'https://images.unsplash.com/photo-1509356843151-3e7d96241e11?auto=format&fit=crop&w=700&q=80',
        aliases: ['Sverige', 'Isvec'],
        cities: [
            {
                name: 'Stockholm',
                name_translations: { tr: 'Stockholm', en: 'Stockholm' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1509356843151-3e7d96241e11?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Göteborg',
                name_translations: { tr: 'Göteborg', en: 'Gothenburg' },
                image_url:
                    'https://images.unsplash.com/photo-1513635269975-59663e0ac1ad?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    // ASIA
    {
        code: 'RU',
        name_tr: 'Rusya',
        name_en: 'Russia',
        continent: 'ASIA',
        flag_emoji: '🇷🇺',
        currency_code: 'RUB',
        currency_symbol: '₽',
        currency_name_tr: 'Rus Rublesi',
        image_url:
            'https://images.unsplash.com/photo-1513326738677-b964603b136d?auto=format&fit=crop&w=700&q=80',
        aliases: ['Russian Federation', 'Rusya Federasyonu', 'Rossiya'],
        cities: [
            {
                name: 'Moskova',
                name_translations: { tr: 'Moskova', en: 'Moscow' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1513326738677-b964603b136d?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'St. Petersburg',
                name_translations: {
                    tr: 'St. Petersburg',
                    en: 'Saint Petersburg',
                },
                image_url:
                    'https://images.unsplash.com/photo-1556610961-2fecc5927173?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Kazan',
                name_translations: { tr: 'Kazan', en: 'Kazan' },
                image_url:
                    'https://images.unsplash.com/photo-1547448415-e9f5b28e570d?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'TH',
        name_tr: 'Tayland',
        name_en: 'Thailand',
        continent: 'ASIA',
        flag_emoji: '🇹🇭',
        currency_code: 'THB',
        currency_symbol: '฿',
        currency_name_tr: 'Tayland Bahtı',
        image_url:
            'https://images.unsplash.com/photo-1552465011-b4e21bf6e79a?auto=format&fit=crop&w=700&q=80',
        aliases: ['Kingdom of Thailand', 'Prathet Thai'],
        cities: [
            {
                name: 'Phuket',
                name_translations: { tr: 'Phuket', en: 'Phuket' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1589394815804-964ed0be2eb5?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Bangkok',
                name_translations: { tr: 'Bangkok', en: 'Bangkok' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1508009603885-50cf7c579365?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Chiang Mai',
                name_translations: { tr: 'Chiang Mai', en: 'Chiang Mai' },
                image_url:
                    'https://images.unsplash.com/photo-1552465011-b4e21bf6e79a?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'JP',
        name_tr: 'Japonya',
        name_en: 'Japan',
        continent: 'ASIA',
        flag_emoji: '🇯🇵',
        currency_code: 'JPY',
        currency_symbol: '¥',
        currency_name_tr: 'Japon Yeni',
        image_url:
            'https://images.unsplash.com/photo-1503899036084-c55cdd92da26?auto=format&fit=crop&w=700&q=80',
        aliases: ['Nippon', 'Nihon'],
        cities: [
            {
                name: 'Tokyo',
                name_translations: { tr: 'Tokyo', en: 'Tokyo' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1503899036084-c55cdd92da26?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Kyoto',
                name_translations: { tr: 'Kyoto', en: 'Kyoto' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1493976040374-85c8e12f0c0e?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Osaka',
                name_translations: { tr: 'Osaka', en: 'Osaka' },
                image_url:
                    'https://images.unsplash.com/photo-1590559899731-a382839e5549?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'KR',
        name_tr: 'Güney Kore',
        name_en: 'South Korea',
        continent: 'ASIA',
        flag_emoji: '🇰🇷',
        currency_code: 'KRW',
        currency_symbol: '₩',
        currency_name_tr: 'Güney Kore Wonu',
        image_url:
            'https://images.unsplash.com/photo-1517154421773-0529f29ea451?auto=format&fit=crop&w=700&q=80',
        aliases: ['Korea', 'Republic of Korea', 'Guney Kore'],
        cities: [
            {
                name: 'Seul',
                name_translations: { tr: 'Seul', en: 'Seoul' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1517154421773-0529f29ea451?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Busan',
                name_translations: { tr: 'Busan', en: 'Busan' },
                image_url:
                    'https://images.unsplash.com/photo-1538485399081-7191377e8241?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'ID',
        name_tr: 'Endonezya',
        name_en: 'Indonesia',
        continent: 'ASIA',
        hemisphere: Hemisphere.SOUTHERN,
        flag_emoji: '🇮🇩',
        currency_code: 'IDR',
        currency_symbol: 'Rp',
        currency_name_tr: 'Endonezya Rupiahı',
        image_url:
            'https://images.unsplash.com/photo-1537996194471-e657df975ab4?auto=format&fit=crop&w=700&q=80',
        aliases: ['Republik Indonesia'],
        cities: [
            {
                name: 'Bali',
                name_translations: { tr: 'Bali', en: 'Bali' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1537996194471-e657df975ab4?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Cakarta',
                name_translations: { tr: 'Cakarta', en: 'Jakarta' },
                image_url:
                    'https://images.unsplash.com/photo-1555899434-94d1368aa7af?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'AE',
        name_tr: 'Birleşik Arap Emirlikleri',
        name_en: 'United Arab Emirates',
        continent: 'ASIA',
        flag_emoji: '🇦🇪',
        currency_code: 'AED',
        currency_symbol: 'د.إ',
        currency_name_tr: 'BAE Dirhemi',
        image_url:
            'https://images.unsplash.com/photo-1512453979798-5ea266f8880c?auto=format&fit=crop&w=700&q=80',
        aliases: ['UAE', 'BAE', 'U.A.E.', 'Birlesik Arap Emirlikleri'],
        cities: [
            {
                name: 'Dubai',
                name_translations: { tr: 'Dubai', en: 'Dubai' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1512453979798-5ea266f8880c?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Abu Dabi',
                name_translations: { tr: 'Abu Dabi', en: 'Abu Dhabi' },
                image_url:
                    'https://images.unsplash.com/photo-1512632578888-169bbbc64f33?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'SA',
        name_tr: 'Suudi Arabistan',
        name_en: 'Saudi Arabia',
        continent: 'ASIA',
        flag_emoji: '🇸🇦',
        currency_code: 'SAR',
        currency_symbol: '﷼',
        currency_name_tr: 'Suudi Arabistan Riyali',
        image_url:
            'https://images.unsplash.com/photo-1586724237569-f3d0c1dee8c6?auto=format&fit=crop&w=700&q=80',
        aliases: ['KSA', 'Kingdom of Saudi Arabia'],
        cities: [
            {
                name: 'Mekke',
                name_translations: { tr: 'Mekke', en: 'Mecca' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1586724237569-f3d0c1dee8c6?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Medine',
                name_translations: { tr: 'Medine', en: 'Medina' },
                image_url:
                    'https://images.unsplash.com/photo-1565552645632-d725f8bfc19a?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Riyad',
                name_translations: { tr: 'Riyad', en: 'Riyadh' },
                image_url:
                    'https://images.unsplash.com/photo-1586724237569-f3d0c1dee8c6?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'CN',
        name_tr: 'Çin',
        name_en: 'China',
        continent: 'ASIA',
        flag_emoji: '🇨🇳',
        currency_code: 'CNY',
        currency_symbol: '¥',
        currency_name_tr: 'Çin Yuanı',
        image_url:
            'https://images.unsplash.com/photo-1508804185872-d7badad00f7d?auto=format&fit=crop&w=700&q=80',
        aliases: ['PRC', "People's Republic of China", 'Cin'],
        cities: [
            {
                name: 'Pekin',
                name_translations: { tr: 'Pekin', en: 'Beijing' },
                image_url:
                    'https://images.unsplash.com/photo-1508804185872-d7badad00f7d?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Şanghay',
                name_translations: { tr: 'Şanghay', en: 'Shanghai' },
                image_url:
                    'https://images.unsplash.com/photo-1538428494232-9c0d8a3ab403?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'IN',
        name_tr: 'Hindistan',
        name_en: 'India',
        continent: 'ASIA',
        flag_emoji: '🇮🇳',
        currency_code: 'INR',
        currency_symbol: '₹',
        currency_name_tr: 'Hindistan Rupisi',
        image_url:
            'https://images.unsplash.com/photo-1524492412937-b28074a5d7da?auto=format&fit=crop&w=700&q=80',
        aliases: ['Bharat', 'Republic of India'],
        cities: [
            {
                name: 'Yeni Delhi',
                name_translations: { tr: 'Yeni Delhi', en: 'New Delhi' },
                image_url:
                    'https://images.unsplash.com/photo-1587474260584-136574528ed5?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Agra',
                name_translations: { tr: 'Agra', en: 'Agra' },
                image_url:
                    'https://images.unsplash.com/photo-1524492412937-b28074a5d7da?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    // NORTH_AMERICA
    {
        code: 'US',
        name_tr: 'Amerika Birleşik Devletleri',
        name_en: 'United States',
        continent: 'NORTH_AMERICA',
        flag_emoji: '🇺🇸',
        currency_code: 'USD',
        currency_symbol: '$',
        currency_name_tr: 'ABD Doları',
        image_url:
            'https://images.unsplash.com/photo-1485738422979-f5c462d49f74?auto=format&fit=crop&w=700&q=80',
        aliases: [
            'ABD',
            'USA',
            'America',
            'U.S.A.',
            'United States of America',
            'Amerika',
        ],
        cities: [
            {
                name: 'Washington',
                name_translations: {
                    tr: 'Washington',
                    en: 'Washington, D.C.',
                },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1501466044931-62695aada8e9?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'New York',
                name_translations: { tr: 'New York', en: 'New York' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1485738422979-f5c462d49f74?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'San Francisco',
                name_translations: {
                    tr: 'San Francisco',
                    en: 'San Francisco',
                },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1501594907352-04cda38ebc29?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Los Angeles',
                name_translations: { tr: 'Los Angeles', en: 'Los Angeles' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1534190760961-74e8c1c5c3da?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'CA',
        name_tr: 'Kanada',
        name_en: 'Canada',
        continent: 'NORTH_AMERICA',
        flag_emoji: '🇨🇦',
        currency_code: 'CAD',
        currency_symbol: 'CA$',
        currency_name_tr: 'Kanada Doları',
        image_url:
            'https://images.unsplash.com/photo-1503614472-8c93d56e92ce?auto=format&fit=crop&w=700&q=80',
        aliases: ['CAN'],
        cities: [
            {
                name: 'Toronto',
                name_translations: { tr: 'Toronto', en: 'Toronto' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1517090504586-fde19ea6066f?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Vancouver',
                name_translations: { tr: 'Vancouver', en: 'Vancouver' },
                image_url:
                    'https://images.unsplash.com/photo-1503614472-8c93d56e92ce?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Montreal',
                name_translations: { tr: 'Montreal', en: 'Montreal' },
                image_url:
                    'https://images.unsplash.com/photo-1519178614-68673b201f36?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'MX',
        name_tr: 'Meksika',
        name_en: 'Mexico',
        continent: 'NORTH_AMERICA',
        flag_emoji: '🇲🇽',
        currency_code: 'MXN',
        currency_symbol: 'MX$',
        currency_name_tr: 'Meksika Pesosu',
        image_url:
            'https://images.unsplash.com/photo-1518105779142-d975f22f1b0a?auto=format&fit=crop&w=700&q=80',
        aliases: ['México'],
        cities: [
            {
                name: 'Meksiko',
                name_translations: { tr: 'Meksiko', en: 'Mexico City' },
                image_url:
                    'https://images.unsplash.com/photo-1518105779142-d975f22f1b0a?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Cancun',
                name_translations: { tr: 'Cancun', en: 'Cancún' },
                image_url:
                    'https://images.unsplash.com/photo-1552074284-5e88ef1aef18?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    // SOUTH_AMERICA
    {
        code: 'BR',
        name_tr: 'Brezilya',
        name_en: 'Brazil',
        continent: 'SOUTH_AMERICA',
        hemisphere: Hemisphere.SOUTHERN,
        flag_emoji: '🇧🇷',
        currency_code: 'BRL',
        currency_symbol: 'R$',
        currency_name_tr: 'Brezilya Reali',
        image_url:
            'https://images.unsplash.com/photo-1483729558449-99ef09a8c325?auto=format&fit=crop&w=700&q=80',
        aliases: ['Brasil'],
        cities: [
            {
                name: 'Rio de Janeiro',
                name_translations: {
                    tr: 'Rio de Janeiro',
                    en: 'Rio de Janeiro',
                },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1483729558449-99ef09a8c325?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'São Paulo',
                name_translations: { tr: 'São Paulo', en: 'São Paulo' },
                image_url:
                    'https://images.unsplash.com/photo-1543059080-f9b1272213d5?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'AR',
        name_tr: 'Arjantin',
        name_en: 'Argentina',
        continent: 'SOUTH_AMERICA',
        hemisphere: Hemisphere.SOUTHERN,
        flag_emoji: '🇦🇷',
        currency_code: 'ARS',
        currency_symbol: 'AR$',
        currency_name_tr: 'Arjantin Pesosu',
        image_url:
            'https://images.unsplash.com/photo-1518509562904-e7ef99cdcc86?auto=format&fit=crop&w=700&q=80',
        aliases: ['República Argentina', 'Republica Argentina'],
        cities: [
            {
                name: 'Buenos Aires',
                name_translations: { tr: 'Buenos Aires', en: 'Buenos Aires' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1589909202802-8f4aadce1849?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Bariloche',
                name_translations: { tr: 'Bariloche', en: 'Bariloche' },
                image_url:
                    'https://images.unsplash.com/photo-1518509562904-e7ef99cdcc86?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'CL',
        name_tr: 'Şili',
        name_en: 'Chile',
        continent: 'SOUTH_AMERICA',
        hemisphere: Hemisphere.SOUTHERN,
        flag_emoji: '🇨🇱',
        currency_code: 'CLP',
        currency_symbol: 'CL$',
        currency_name_tr: 'Şili Pesosu',
        image_url:
            'https://images.unsplash.com/photo-1478827387698-1527781a4887?auto=format&fit=crop&w=700&q=80',
        aliases: ['Sili', 'República de Chile'],
        cities: [
            {
                name: 'Santiago',
                name_translations: { tr: 'Santiago', en: 'Santiago' },
                image_url:
                    'https://images.unsplash.com/photo-1478827387698-1527781a4887?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Patagonya',
                name_translations: { tr: 'Patagonya', en: 'Patagonia' },
                image_url:
                    'https://images.unsplash.com/photo-1518509562904-e7ef99cdcc86?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'PE',
        name_tr: 'Peru',
        name_en: 'Peru',
        continent: 'SOUTH_AMERICA',
        hemisphere: Hemisphere.SOUTHERN,
        flag_emoji: '🇵🇪',
        currency_code: 'PEN',
        currency_symbol: 'S/',
        currency_name_tr: 'Peru Solü',
        image_url:
            'https://images.unsplash.com/photo-1526392060635-9d6019884377?auto=format&fit=crop&w=700&q=80',
        aliases: ['República del Perú', 'Republica del Peru'],
        cities: [
            {
                name: 'Lima',
                name_translations: { tr: 'Lima', en: 'Lima' },
                image_url:
                    'https://images.unsplash.com/photo-1531968455001-5c5272a41129?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Cusco',
                name_translations: { tr: 'Cusco', en: 'Cusco' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1526392060635-9d6019884377?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'CO',
        name_tr: 'Kolombiya',
        name_en: 'Colombia',
        continent: 'SOUTH_AMERICA',
        flag_emoji: '🇨🇴',
        currency_code: 'COP',
        currency_symbol: 'CO$',
        currency_name_tr: 'Kolombiya Pesosu',
        image_url:
            'https://images.unsplash.com/photo-1518639192441-8fce0a366e2e?auto=format&fit=crop&w=700&q=80',
        aliases: ['República de Colombia', 'Republica de Colombia'],
        cities: [
            {
                name: 'Bogota',
                name_translations: { tr: 'Bogota', en: 'Bogotá' },
                image_url:
                    'https://images.unsplash.com/photo-1518639192441-8fce0a366e2e?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Medellin',
                name_translations: { tr: 'Medellin', en: 'Medellín' },
                image_url:
                    'https://images.unsplash.com/photo-1599482047147-8d6166b65e69?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    // AFRICA
    {
        code: 'EG',
        name_tr: 'Mısır',
        name_en: 'Egypt',
        continent: 'AFRICA',
        flag_emoji: '🇪🇬',
        currency_code: 'EGP',
        currency_symbol: 'E£',
        currency_name_tr: 'Mısır Lirası',
        image_url:
            'https://images.unsplash.com/photo-1539650116574-8efeb43e2750?auto=format&fit=crop&w=700&q=80',
        aliases: ['Misir', 'Misr'],
        cities: [
            {
                name: 'Kahire',
                name_translations: { tr: 'Kahire', en: 'Cairo' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1539650116574-8efeb43e2750?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Şarm El-Şeyh',
                name_translations: {
                    tr: 'Şarm El-Şeyh',
                    en: 'Sharm El-Sheikh',
                },
                image_url:
                    'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'MA',
        name_tr: 'Fas',
        name_en: 'Morocco',
        continent: 'AFRICA',
        flag_emoji: '🇲🇦',
        currency_code: 'MAD',
        currency_symbol: 'MAD',
        currency_name_tr: 'Fas Dirhemi',
        image_url:
            'https://images.unsplash.com/photo-1539020140153-e479b8c22e70?auto=format&fit=crop&w=700&q=80',
        aliases: ['Maroc', 'Al-Maghrib'],
        cities: [
            {
                name: 'Marakeş',
                name_translations: { tr: 'Marakeş', en: 'Marrakesh' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1539020140153-e479b8c22e70?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Kazablanka',
                name_translations: { tr: 'Kazablanka', en: 'Casablanca' },
                image_url:
                    'https://images.unsplash.com/photo-1548013146-72479768bada?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Şafşavan',
                name_translations: { tr: 'Şafşavan', en: 'Chefchaouen' },
                image_url:
                    'https://images.unsplash.com/photo-1553899017-90b83090a15c?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'ZA',
        name_tr: 'Güney Afrika',
        name_en: 'South Africa',
        continent: 'AFRICA',
        hemisphere: Hemisphere.SOUTHERN,
        flag_emoji: '🇿🇦',
        currency_code: 'ZAR',
        currency_symbol: 'R',
        currency_name_tr: 'Güney Afrika Randı',
        image_url:
            'https://images.unsplash.com/photo-1580060839134-75a5edca2e99?auto=format&fit=crop&w=700&q=80',
        aliases: ['Guney Afrika', 'RSA', 'Republic of South Africa'],
        cities: [
            {
                name: 'Cape Town',
                name_translations: { tr: 'Cape Town', en: 'Cape Town' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1580060839134-75a5edca2e99?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Johannesburg',
                name_translations: { tr: 'Johannesburg', en: 'Johannesburg' },
                image_url:
                    'https://images.unsplash.com/photo-1577948000111-9c970dfe3743?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    // OCEANIA
    {
        code: 'AU',
        name_tr: 'Avustralya',
        name_en: 'Australia',
        continent: 'OCEANIA',
        hemisphere: Hemisphere.SOUTHERN,
        flag_emoji: '🇦🇺',
        currency_code: 'AUD',
        currency_symbol: 'A$',
        currency_name_tr: 'Avustralya Doları',
        image_url:
            'https://images.unsplash.com/photo-1506973035872-a4ec16b8e8d9?auto=format&fit=crop&w=700&q=80',
        aliases: ['AUS', 'Commonwealth of Australia'],
        cities: [
            {
                name: 'Sidney',
                name_translations: { tr: 'Sidney', en: 'Sydney' },
                is_popular: true,
                image_url:
                    'https://images.unsplash.com/photo-1506973035872-a4ec16b8e8d9?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Melbourne',
                name_translations: { tr: 'Melbourne', en: 'Melbourne' },
                image_url:
                    'https://images.unsplash.com/photo-1514395462725-fb4566210144?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Brisbane',
                name_translations: { tr: 'Brisbane', en: 'Brisbane' },
                image_url:
                    'https://images.unsplash.com/photo-1523482580672-f109ba8cb9be?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
    {
        code: 'NZ',
        name_tr: 'Yeni Zelanda',
        name_en: 'New Zealand',
        continent: 'OCEANIA',
        hemisphere: Hemisphere.SOUTHERN,
        flag_emoji: '🇳🇿',
        currency_code: 'NZD',
        currency_symbol: 'NZ$',
        currency_name_tr: 'Yeni Zelanda Doları',
        image_url:
            'https://images.unsplash.com/photo-1507699622108-4be3abd695ad?auto=format&fit=crop&w=700&q=80',
        aliases: ['Aotearoa', 'NZL'],
        cities: [
            {
                name: 'Queenstown',
                name_translations: { tr: 'Queenstown', en: 'Queenstown' },
                image_url:
                    'https://images.unsplash.com/photo-1507699622108-4be3abd695ad?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Auckland',
                name_translations: { tr: 'Auckland', en: 'Auckland' },
                image_url:
                    'https://images.unsplash.com/photo-1506973035872-a4ec16b8e8d9?auto=format&fit=crop&w=600&q=80',
            },
            {
                name: 'Wellington',
                name_translations: { tr: 'Wellington', en: 'Wellington' },
                image_url:
                    'https://images.unsplash.com/photo-1469521669194-babb45599def?auto=format&fit=crop&w=600&q=80',
            },
        ],
    },
];

export const SUB_REGIONS_CATALOG: SubRegionMetadata[] = [
    // EUROPE
    {
        id: 'western_europe',
        name_tr: 'Batı Avrupa',
        name_en: 'Western Europe',
        continent: 'EUROPE',
        country_codes: ['DE', 'FR', 'BE', 'NL', 'ES', 'GB', 'IT', 'TR'],
        image_url:
            'https://images.unsplash.com/photo-1502602898657-3e91760cbb34?auto=format&fit=crop&w=700&q=80',
    },
    {
        id: 'balkans',
        name_tr: 'Balkanlar',
        name_en: 'Balkans',
        continent: 'EUROPE',
        country_codes: [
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
        ],
        image_url:
            'https://images.unsplash.com/photo-1555990793-da11153b2473?auto=format&fit=crop&w=700&q=80',
    },
    {
        id: 'southern_europe_med',
        name_tr: 'Güney Avrupa & Akdeniz',
        name_en: 'Southern Europe & Mediterranean',
        continent: 'EUROPE',
        country_codes: ['IT', 'TR'],
        image_url:
            'https://images.unsplash.com/photo-1516483638261-f4dbaf036963?auto=format&fit=crop&w=700&q=80',
    },
    {
        id: 'turkey_aegean',
        name_tr: 'Türkiye & Ege',
        name_en: 'Turkey & Aegean',
        continent: 'EUROPE',
        country_codes: ['TR'],
        image_url:
            'https://images.unsplash.com/photo-1524231757912-21f4fe3a7200?auto=format&fit=crop&w=700&q=80',
    },
    {
        id: 'eastern_europe',
        name_tr: 'Doğu Avrupa',
        name_en: 'Eastern Europe',
        continent: 'EUROPE',
        country_codes: ['CZ', 'HU', 'PL'],
        image_url:
            'https://images.unsplash.com/photo-1541849546-216549ae216d?auto=format&fit=crop&w=700&q=80',
    },
    {
        id: 'scandinavia',
        name_tr: 'İskandinavya',
        name_en: 'Scandinavia',
        continent: 'EUROPE',
        country_codes: ['NO', 'SE', 'DK'],
        image_url:
            'https://images.unsplash.com/photo-1509356843151-3e7d96241e11?auto=format&fit=crop&w=700&q=80',
    },
    // ASIA
    {
        id: 'east_asia',
        name_tr: 'Doğu Asya',
        name_en: 'East Asia',
        continent: 'ASIA',
        country_codes: ['JP', 'RU'],
        image_url:
            'https://images.unsplash.com/photo-1503899036084-c55cdd92da26?auto=format&fit=crop&w=700&q=80',
    },
    {
        id: 'southeast_asia',
        name_tr: 'Güneydoğu Asya',
        name_en: 'Southeast Asia',
        continent: 'ASIA',
        country_codes: ['TH'],
        image_url:
            'https://images.unsplash.com/photo-1552465011-b4e21bf6e79a?auto=format&fit=crop&w=700&q=80',
    },
    {
        id: 'north_asia',
        name_tr: 'Kuzey Asya',
        name_en: 'North Asia',
        continent: 'ASIA',
        country_codes: ['RU'],
        image_url:
            'https://images.unsplash.com/photo-1513326738677-b964603b136d?auto=format&fit=crop&w=700&q=80',
    },
    // NORTH_AMERICA
    {
        id: 'north_america_east',
        name_tr: 'Kuzey Amerika Doğu',
        name_en: 'Eastern North America',
        continent: 'NORTH_AMERICA',
        country_codes: ['US', 'CA'],
        image_url:
            'https://images.unsplash.com/photo-1485738422979-f5c462d49f74?auto=format&fit=crop&w=700&q=80',
    },
    {
        id: 'north_america_west',
        name_tr: 'Kuzey Amerika Batı',
        name_en: 'Western North America',
        continent: 'NORTH_AMERICA',
        country_codes: ['US', 'CA'],
        image_url:
            'https://images.unsplash.com/photo-1503614472-8c93d56e92ce?auto=format&fit=crop&w=700&q=80',
    },
    {
        id: 'usa_canada',
        name_tr: 'ABD & Kanada',
        name_en: 'USA & Canada',
        continent: 'NORTH_AMERICA',
        country_codes: ['US', 'CA'],
        image_url:
            'https://images.unsplash.com/photo-1485738422979-f5c462d49f74?auto=format&fit=crop&w=700&q=80',
    },
    // SOUTH_AMERICA
    {
        id: 'south_america_atlantic',
        name_tr: 'Güney Amerika Atlantik',
        name_en: 'Atlantic South America',
        continent: 'SOUTH_AMERICA',
        country_codes: ['BR'],
        image_url:
            'https://images.unsplash.com/photo-1483729558449-99ef09a8c325?auto=format&fit=crop&w=700&q=80',
    },
    {
        id: 'andes_patagonia',
        name_tr: 'Andlar & Patagonya',
        name_en: 'Andes & Patagonia',
        continent: 'SOUTH_AMERICA',
        country_codes: ['AR'],
        image_url:
            'https://images.unsplash.com/photo-1518509562904-e7ef99cdcc86?auto=format&fit=crop&w=700&q=80',
    },
    // AFRICA
    {
        id: 'north_africa',
        name_tr: 'Kuzey Afrika',
        name_en: 'North Africa',
        continent: 'AFRICA',
        country_codes: ['MA'],
        image_url:
            'https://images.unsplash.com/photo-1539020140153-e479b8c22e70?auto=format&fit=crop&w=700&q=80',
    },
    {
        id: 'south_africa_region',
        name_tr: 'Güney Afrika',
        name_en: 'Southern Africa',
        continent: 'AFRICA',
        country_codes: ['ZA'],
        image_url:
            'https://images.unsplash.com/photo-1580060839134-75a5edca2e99?auto=format&fit=crop&w=700&q=80',
    },
    // OCEANIA
    {
        id: 'australia_nz',
        name_tr: 'Avustralya & Yeni Zelanda',
        name_en: 'Australia & New Zealand',
        continent: 'OCEANIA',
        country_codes: ['AU', 'NZ'],
        image_url:
            'https://images.unsplash.com/photo-1506973035872-a4ec16b8e8d9?auto=format&fit=crop&w=700&q=80',
    },
];

const SELECTABLE_CONTINENTS: SelectableContinentCode[] = [
    'EUROPE',
    'ASIA',
    'NORTH_AMERICA',
    'SOUTH_AMERICA',
    'AFRICA',
    'OCEANIA',
];

const CONTINENT_ALIAS_MAP = new Map<string, SelectableContinentCode>([
    ['europe', 'EUROPE'],
    ['avrupa', 'EUROPE'],
    ['asia', 'ASIA'],
    ['asya', 'ASIA'],
    ['north_america', 'NORTH_AMERICA'],
    ['northamerica', 'NORTH_AMERICA'],
    ['kuzey amerika', 'NORTH_AMERICA'],
    ['north america', 'NORTH_AMERICA'],
    ['south_america', 'SOUTH_AMERICA'],
    ['southamerica', 'SOUTH_AMERICA'],
    ['güney amerika', 'SOUTH_AMERICA'],
    ['guney amerika', 'SOUTH_AMERICA'],
    ['south america', 'SOUTH_AMERICA'],
    ['africa', 'AFRICA'],
    ['afrika', 'AFRICA'],
    ['oceania', 'OCEANIA'],
    ['okyanusya', 'OCEANIA'],
]);

/**
 * Türkçe İ/i kombinasyon işaretinden (U+0307) bağımsız, küçük harfli eşleştirme normalizasyonu yapar.
 */
function normalizeGeoLookup(value: string): string {
    return value
        .trim()
        .toLowerCase()
        .replace(/\u0307/g, '');
}

function splitFilterTokens(input?: string | string[]): string[] {
    if (!input) return [];
    const rawItems = Array.isArray(input) ? input : [input];
    return rawItems
        .flatMap((item) => item.split(','))
        .map((token) => token.trim())
        .filter((token) => {
            const norm = normalizeGeoLookup(token);
            return Boolean(norm) && norm !== 'all' && norm !== 'tümü';
        });
}

function addCountryMetadataToSets(
    country: CountryMetadata,
    codes: Set<string>,
    namesAndCodesLower: Set<string>,
): void {
    codes.add(country.code.toUpperCase());
    const candidateNames = [
        country.code,
        country.name_tr,
        country.name_en,
        ...(country.aliases ?? []),
    ];
    for (const candidate of candidateNames) {
        const lower = candidate.trim().toLowerCase();
        if (lower) {
            namesAndCodesLower.add(lower);
        }
        const normalized = normalizeGeoLookup(candidate);
        if (normalized) {
            namesAndCodesLower.add(normalized);
        }
    }
}

/**
 * Verilen ülke kodunu ("DE"), ülke adını ("Almanya", "Germany") veya takma adını ("ABD", "UK") standart CountryMetadata nesnesine çözer.
 */
export function resolveCountryMetadata(
    input?: string | null,
): CountryMetadata | null {
    if (!input) return null;
    const normalized = normalizeGeoLookup(input);
    if (!normalized || normalized === 'all' || normalized === 'tümü') {
        return null;
    }

    return (
        COUNTRIES_CATALOG.find(
            (c) =>
                normalizeGeoLookup(c.code) === normalized ||
                normalizeGeoLookup(c.name_tr) === normalized ||
                normalizeGeoLookup(c.name_en) === normalized ||
                (c.aliases?.some(
                    (alias) => normalizeGeoLookup(alias) === normalized,
                ) ??
                    false),
        ) ?? null
    );
}

/**
 * Verilen ülke koduna ("TR", "DE"), ülke adına ("Tayland", "Japan") veya alias'ına göre para birimi bilgisini çözümler.
 * Eşleşme bulunamazsa varsayılan USD bilgisini döner.
 */
export function resolveCountryCurrency(
    countryCodeOrName?: string | null,
): CountryCurrencyInfo {
    const meta = resolveCountryMetadata(countryCodeOrName);
    if (meta) {
        return {
            code: meta.currency_code,
            symbol: meta.currency_symbol,
            name_tr: meta.currency_name_tr,
        };
    }

    return { ...DEFAULT_CURRENCY };
}

const SOUTHERN_HEMISPHERE_COUNTRY_CODES = new Set([
    'ID',
    'BR',
    'AR',
    'CL',
    'PE',
    'ZA',
    'AU',
    'NZ',
]);

/**
 * Ülke kodu ve/veya kıta bilgisine göre ülkenin yarım küresini (NORTHERN / SOUTHERN) çözümler.
 */
export function resolveCountryHemisphere(
    code?: string | null,
    continent?: ContinentCode | string | null,
): Hemisphere {
    const normalizedCode = code?.trim().toUpperCase() ?? '';
    if (
        normalizedCode &&
        SOUTHERN_HEMISPHERE_COUNTRY_CODES.has(normalizedCode)
    ) {
        return Hemisphere.SOUTHERN;
    }

    const meta = normalizedCode ? resolveCountryMetadata(normalizedCode) : null;
    if (meta) {
        if (meta.hemisphere) {
            return meta.hemisphere;
        }
        return SOUTHERN_HEMISPHERE_COUNTRY_CODES.has(meta.code.toUpperCase())
            ? Hemisphere.SOUTHERN
            : Hemisphere.NORTHERN;
    }

    const normalizedContinent = continent?.trim().toUpperCase() ?? '';
    if (
        (normalizedContinent === 'SOUTH_AMERICA' && normalizedCode !== 'CO') ||
        normalizedContinent === 'OCEANIA'
    ) {
        return Hemisphere.SOUTHERN;
    }

    return Hemisphere.NORTHERN;
}

/**
 * Bir kıtaya ait tüm ülke kodlarını ("DE", "FR", "BE"...) ve ülke isimlerini ("Almanya", "Fransa"...) döner.
 */
export function getContinentCountryMatchers(
    continent?: ContinentCode,
): CountryMatchers {
    if (!continent || continent === 'GLOBAL') {
        return { codes: [], namesAndCodesLower: [] };
    }
    const codes = new Set<string>();
    const namesAndCodesLower = new Set<string>();
    for (const country of COUNTRIES_CATALOG) {
        if (country.continent === continent) {
            addCountryMetadataToSets(country, codes, namesAndCodesLower);
        }
    }
    return {
        codes: Array.from(codes),
        namesAndCodesLower: Array.from(namesAndCodesLower),
    };
}

/**
 * Tekil veya çoklu ülke girdisini ("Almanya,Fransa" veya "DE") hem ISO ülke kodlarına hem de küçük harfli isim/kod listesine dönüştürür.
 */
export function parseMultiCountryFilter(
    rawCountries?: string | string[],
): CountryMatchers {
    const tokens = splitFilterTokens(rawCountries);
    if (tokens.length === 0) {
        return { codes: [], namesAndCodesLower: [] };
    }

    const codes = new Set<string>();
    const namesAndCodesLower = new Set<string>();

    for (const token of tokens) {
        const meta = resolveCountryMetadata(token);
        if (meta) {
            addCountryMetadataToSets(meta, codes, namesAndCodesLower);
        } else {
            codes.add(token.toUpperCase());
            namesAndCodesLower.add(token.toLowerCase());
            namesAndCodesLower.add(normalizeGeoLookup(token));
        }
    }

    return {
        codes: Array.from(codes),
        namesAndCodesLower: Array.from(namesAndCodesLower),
    };
}

/**
 * Verilen alt bölge ID'sini (örn. "western_europe") veya bölge adını standart SubRegionMetadata nesnesine çözer.
 */
export function resolveRegionMetadata(
    regionId?: string | null,
): SubRegionMetadata | null {
    if (!regionId) return null;
    const normalized = normalizeGeoLookup(regionId);
    if (!normalized) return null;

    return (
        SUB_REGIONS_CATALOG.find(
            (region) =>
                normalizeGeoLookup(region.id) === normalized ||
                normalizeGeoLookup(region.name_tr) === normalized ||
                normalizeGeoLookup(region.name_en) === normalized,
        ) ?? null
    );
}

/**
 * Tekil veya çoklu alt bölge ID'lerini ("western_europe,scandinavia") kapsadığı ülke kodları ve küçük harfli isim listesine dönüştürür.
 */
export function resolveRegionCountryMatchers(
    regionsInput?: string | string[],
): CountryMatchers {
    const tokens = splitFilterTokens(regionsInput);
    if (tokens.length === 0) {
        return { codes: [], namesAndCodesLower: [] };
    }

    const codes = new Set<string>();
    const namesAndCodesLower = new Set<string>();

    for (const token of tokens) {
        const region = resolveRegionMetadata(token);
        if (!region) continue;

        for (const countryCode of region.country_codes) {
            const meta = resolveCountryMetadata(countryCode);
            if (meta) {
                addCountryMetadataToSets(meta, codes, namesAndCodesLower);
            } else {
                codes.add(countryCode.toUpperCase());
                namesAndCodesLower.add(countryCode.toLowerCase());
            }
        }
    }

    return {
        codes: Array.from(codes),
        namesAndCodesLower: Array.from(namesAndCodesLower),
    };
}

/**
 * Tekil veya çoklu kıta girdisini ("EUROPE,ASIA" veya ["europe", "Avrupa"]) standart SelectableContinentCode listesine çözümler.
 */
export function parseMultiContinentFilter(
    continentsInput?: string | string[],
): SelectableContinentCode[] {
    const tokens = splitFilterTokens(continentsInput);
    if (tokens.length === 0) {
        return [];
    }

    const result = new Set<SelectableContinentCode>();

    for (const token of tokens) {
        const normalized = normalizeGeoLookup(token);
        if (normalized === 'global') continue;

        const upperCandidate = token.trim().toUpperCase();
        if ((SELECTABLE_CONTINENTS as string[]).includes(upperCandidate)) {
            result.add(upperCandidate as SelectableContinentCode);
            continue;
        }

        const mapped = CONTINENT_ALIAS_MAP.get(normalized);
        if (mapped) {
            result.add(mapped);
            continue;
        }

        for (const code of SELECTABLE_CONTINENTS) {
            const label = CONTINENT_LABELS[code];
            if (
                normalizeGeoLookup(label.name_tr) === normalized ||
                normalizeGeoLookup(label.name_en) === normalized
            ) {
                result.add(code);
                break;
            }
        }
    }

    return Array.from(result);
}

function normalizeCityAscii(value: string): string {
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

/**
 * Tekil veya çoklu şehir girdisini (örn. "Roma,Atina" veya ["İstanbul"]) katalogdaki tüm çoklu dil karşılıkları
 * (TR/EN/orijinal/küçük harf/Türkçe noktalı/aksansız biçimler) ile genişleterek tekilleştirir.
 */
export function expandCityFilterVariants(
    rawCities?: string | string[],
): string[] {
    const tokens = splitFilterTokens(rawCities);
    if (tokens.length === 0) {
        return [];
    }

    const variants = new Set<string>();
    const addVariantForms = (rawValue: string) => {
        const trimmed = rawValue.trim();
        if (!trimmed) return;
        variants.add(trimmed);
        variants.add(trimmed.toLowerCase());
        variants.add(trimmed.toLocaleLowerCase('tr-TR'));
        const geoLower = normalizeGeoLookup(trimmed);
        if (geoLower) {
            variants.add(geoLower);
        }
        const ascii = normalizeCityAscii(trimmed);
        if (ascii) {
            variants.add(ascii);
        }
    };

    for (const token of tokens) {
        addVariantForms(token);
        const tokenNorm = normalizeGeoLookup(token);
        const tokenAscii = normalizeCityAscii(token);

        for (const country of COUNTRIES_CATALOG) {
            for (const city of country.cities ?? []) {
                const candidates = [
                    city.name,
                    ...Object.values(city.name_translations ?? {}),
                ];
                const matches = candidates.some(
                    (candidate) =>
                        normalizeGeoLookup(candidate) === tokenNorm ||
                        normalizeCityAscii(candidate) === tokenAscii,
                );
                if (matches) {
                    for (const candidate of candidates) {
                        addVariantForms(candidate);
                    }
                }
                for (const district of city.districts ?? []) {
                    const districtCandidates = [
                        district.name,
                        ...Object.values(district.name_translations ?? {}),
                    ];
                    const districtMatches = districtCandidates.some(
                        (candidate) =>
                            normalizeGeoLookup(candidate) === tokenNorm ||
                            normalizeCityAscii(candidate) === tokenAscii,
                    );
                    if (districtMatches) {
                        for (const candidate of districtCandidates) {
                            addVariantForms(candidate);
                        }
                    }
                }
            }
        }
    }

    return Array.from(variants);
}
