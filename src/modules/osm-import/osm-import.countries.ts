/**
 * OSM aktarımının desteklediği ülkeler. Yeni ülke eklemek için Geofabrik
 * yolunu, saat dilimini ve il/ilçe `admin_level` değerlerini buraya yazmak
 * yeterli; tüm mekanlar tek `places` tablosunda `country_code` ile ayrılır.
 */
export interface OsmImportCountry {
    code: string;
    /** download.geofabrik.de altındaki yol (`-latest.osm.pbf` eki olmadan). */
    geofabrikPath: string;
    /** "Şimdi açık" rozeti için IANA saat dilimi. */
    timeZone: string;
    /** `name` etiketinin dili (ad sözlüğünde bu dilin anahtarı olur). */
    defaultLanguage: string;
    /** İl (`places.city`) ve ilçe (`places.district`) için OSM admin_level. */
    cityAdminLevel: number;
    districtAdminLevel: number;
}

export const OSM_IMPORT_COUNTRIES: Readonly<Record<string, OsmImportCountry>> =
    Object.freeze({
        TR: {
            code: 'TR',
            geofabrikPath: 'europe/turkey',
            timeZone: 'Europe/Istanbul',
            defaultLanguage: 'tr',
            cityAdminLevel: 4,
            districtAdminLevel: 6,
        },
    });

export function resolveOsmImportCountry(code: string): OsmImportCountry | null {
    return OSM_IMPORT_COUNTRIES[code.trim().toUpperCase()] ?? null;
}
