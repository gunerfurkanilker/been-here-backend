import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Place, PlaceMediaGalleryItem } from '../places/entities/place.entity';

/** Commons'tan çözülen fotoğraf ve atıf bilgisi. */
export interface CommonsPhoto {
    url: string;
    author: string | null;
    license: string | null;
    license_url: string | null;
    source_url: string;
}

const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const COMMONS_PROVIDER = 'wikimedia_commons';
/** Wikimedia API'leri tek istekte en fazla 50 öğe kabul eder. */
const API_BATCH_SIZE = 50;
const THUMB_WIDTH = 1280;
/** Fotoğrafı bulunamayan mekanlar bu süre sonra yeniden denenir. */
const RECHECK_DAYS = 30;

/**
 * OSM mekanları için Wikidata (P18) ve Commons'tan landmark fotoğrafı çeker.
 * Önce OSM'deki `wikimedia_commons` / `image` (Commons dosyası) etiketleri,
 * yoksa `wikidata` öğesinin P18 görseli kullanılır. Commons lisansları atıf
 * istediği için yazar, lisans ve dosya sayfası `media_gallery` içinde saklanır.
 */
@Injectable()
export class OsmCommonsPhotoService {
    private readonly logger = new Logger(OsmCommonsPhotoService.name);

    constructor(
        @InjectRepository(Place)
        private readonly placeRepo: Repository<Place>,
        private readonly configService: ConfigService,
    ) {}

    /** Ülkedeki fotoğrafı aranmamış OSM mekanlarını işler; eklenen foto sayısını döner. */
    public async enrichCountry(countryCode: string): Promise<number> {
        let added = 0;
        let lastId = '00000000-0000-0000-0000-000000000000';
        for (;;) {
            const places = await this.placeRepo
                .createQueryBuilder('place')
                .where('place.source = :source', { source: 'osm' })
                .andWhere('place.country_code = :countryCode', { countryCode })
                .andWhere("place.status = 'ACTIVE'")
                .andWhere('place.id > :lastId', { lastId })
                .andWhere(
                    `(place.photos_checked_at IS NULL OR place.photos_checked_at < now() - make_interval(days => :recheckDays))`,
                    { recheckDays: RECHECK_DAYS },
                )
                .andWhere(
                    `(place.wikidata_id IS NOT NULL OR place.osm_tags ? 'wikimedia_commons' OR place.osm_tags ? 'image')`,
                )
                .orderBy('place.id', 'ASC')
                .take(API_BATCH_SIZE)
                .getMany();
            if (places.length === 0) break;
            lastId = places[places.length - 1].id;
            added += await this.enrichPlaces(places);
        }
        this.logger.log(`${countryCode}: ${added} Commons fotoğrafı eklendi.`);
        return added;
    }

    /** En fazla 50 mekanın fotoğrafını çözer ve kaydeder. */
    public async enrichPlaces(places: Place[]): Promise<number> {
        const fileByPlace = new Map<string, string>();
        const needWikidata: Place[] = [];
        for (const place of places) {
            const file = extractCommonsFileTitle(place.osm_tags ?? {});
            if (file) fileByPlace.set(place.id, file);
            else if (place.wikidata_id) needWikidata.push(place);
        }

        if (needWikidata.length > 0) {
            const p18 = await this.fetchWikidataImages(
                needWikidata.map((p) => p.wikidata_id as string),
            );
            for (const place of needWikidata) {
                const file = p18.get(place.wikidata_id as string);
                if (file) fileByPlace.set(place.id, file);
            }
        }

        const photos = await this.fetchCommonsPhotos(
            Array.from(new Set(fileByPlace.values())),
        );

        let added = 0;
        const now = new Date();
        for (const place of places) {
            const file = fileByPlace.get(place.id);
            const photo = file ? photos.get(file) : undefined;
            if (photo) {
                const merged = mergeCommonsPhoto(place, photo);
                await this.placeRepo.update(place.id, {
                    photos_checked_at: now,
                    photo_urls: merged.photo_urls,
                    media_gallery: merged.media_gallery,
                });
                added++;
            } else {
                await this.placeRepo.update(place.id, {
                    photos_checked_at: now,
                });
            }
        }
        return added;
    }

    /** Wikidata öğeleri için P18 (görsel) dosya adları: Q-id -> "File:..." */
    private async fetchWikidataImages(
        ids: string[],
    ): Promise<Map<string, string>> {
        const result = new Map<string, string>();
        for (let i = 0; i < ids.length; i += API_BATCH_SIZE) {
            const chunk = ids.slice(i, i + API_BATCH_SIZE);
            const url = `${WIKIDATA_API}?${new URLSearchParams({
                action: 'wbgetentities',
                ids: chunk.join('|'),
                props: 'claims',
                format: 'json',
            }).toString()}`;
            const data = (await this.getJson(url)) as {
                entities?: Record<
                    string,
                    {
                        claims?: {
                            P18?: Array<{
                                mainsnak?: { datavalue?: { value?: unknown } };
                            }>;
                        };
                    }
                >;
            } | null;
            for (const [id, entity] of Object.entries(data?.entities ?? {})) {
                const value =
                    entity?.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
                if (typeof value === 'string' && value.trim()) {
                    result.set(id, normalizeFileTitle(value));
                }
            }
        }
        return result;
    }

    /** Commons dosya adları -> küçük resim URL'si + yazar/lisans. */
    public async fetchCommonsPhotos(
        titles: string[],
    ): Promise<Map<string, CommonsPhoto>> {
        const result = new Map<string, CommonsPhoto>();
        for (let i = 0; i < titles.length; i += API_BATCH_SIZE) {
            const chunk = titles.slice(i, i + API_BATCH_SIZE);
            const url = `${COMMONS_API}?${new URLSearchParams({
                action: 'query',
                titles: chunk.join('|'),
                prop: 'imageinfo',
                iiprop: 'url|extmetadata',
                iiurlwidth: String(THUMB_WIDTH),
                format: 'json',
                formatversion: '2',
            }).toString()}`;
            const data = (await this.getJson(
                url,
            )) as CommonsQueryResponse | null;
            const aliases = new Map<string, string>();
            for (const n of data?.query?.normalized ?? []) {
                if (n.from && n.to) aliases.set(n.to, n.from);
            }
            for (const page of data?.query?.pages ?? []) {
                const info = page.imageinfo?.[0];
                const title = page.title;
                if (!info || !title || page.missing) continue;
                const photo = parseCommonsImageInfo(info);
                if (!photo) continue;
                result.set(title, photo);
                const original = aliases.get(title);
                if (original) result.set(original, photo);
            }
        }
        return result;
    }

    private async getJson(url: string): Promise<unknown> {
        try {
            const response = await fetch(url, {
                headers: {
                    'User-Agent':
                        this.configService.get<string>(
                            'placeOverview.wikipediaUserAgent',
                        ) || 'BeenHere/1.0 (OSM import)',
                    Accept: 'application/json',
                },
            });
            if (!response.ok) {
                this.logger.warn(
                    `Wikimedia isteği başarısız (${response.status}): ${url.slice(0, 120)}`,
                );
                return null;
            }
            return await response.json();
        } catch (error) {
            this.logger.warn(
                `Wikimedia isteği hatası: ${error instanceof Error ? error.message : String(error)}`,
            );
            return null;
        }
    }
}

interface CommonsImageInfo {
    url?: string;
    thumburl?: string;
    descriptionurl?: string;
    extmetadata?: Record<string, { value?: unknown }>;
}

interface CommonsQueryResponse {
    query?: {
        normalized?: Array<{ from?: string; to?: string }>;
        pages?: Array<{
            title?: string;
            missing?: boolean;
            imageinfo?: CommonsImageInfo[];
        }>;
    };
}

/** "Foo.jpg", "File:Foo.jpg", "Dosya:Foo.jpg" -> "File:Foo.jpg" */
export function normalizeFileTitle(raw: string): string {
    let decoded = raw.trim();
    try {
        decoded = decodeURIComponent(decoded);
    } catch {
        // yüzde kodlaması bozuksa olduğu gibi kullan
    }
    const name = decoded
        .replace(/^(file|image|dosya):/i, '')
        .replace(/_/g, ' ')
        .trim();
    return `File:${name}`;
}

/** OSM `wikimedia_commons` veya Commons'a işaret eden `image` etiketinden dosya adı. */
export function extractCommonsFileTitle(
    tags: Record<string, string>,
): string | null {
    const commons = tags.wikimedia_commons?.trim();
    if (commons && /^(file|image):/i.test(commons)) {
        return normalizeFileTitle(commons);
    }
    const image = tags.image?.trim();
    if (image) {
        const match =
            /commons\.wikimedia\.org\/wiki\/((?:file|image):[^?#]+)/i.exec(
                image,
            );
        if (match) return normalizeFileTitle(match[1]);
        if (/^(file|image):/i.test(image)) return normalizeFileTitle(image);
    }
    return null;
}

const stripHtml = (value: unknown): string | null => {
    if (typeof value !== 'string') return null;
    const text = value
        .replace(/<[^>]*>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return text || null;
};

export function parseCommonsImageInfo(
    info: CommonsImageInfo,
): CommonsPhoto | null {
    const url = info.thumburl || info.url;
    if (!url || !info.descriptionurl) return null;
    const meta = info.extmetadata ?? {};
    return {
        url,
        author: stripHtml(meta.Artist?.value) ?? stripHtml(meta.Credit?.value),
        license:
            stripHtml(meta.LicenseShortName?.value) ??
            stripHtml(meta.License?.value),
        license_url: stripHtml(meta.LicenseUrl?.value),
        source_url: info.descriptionurl,
    };
}

/**
 * Önceki Commons fotoğraflarını çıkarıp yenisini başa koyar; gezgin
 * fotoğraflarına dokunmaz.
 */
export function mergeCommonsPhoto(
    place: Pick<Place, 'photo_urls' | 'media_gallery'>,
    photo: CommonsPhoto,
): { photo_urls: string[]; media_gallery: PlaceMediaGalleryItem[] } {
    const gallery = Array.isArray(place.media_gallery)
        ? place.media_gallery
        : [];
    const oldCommonsUrls = new Set(
        gallery
            .filter((item) => item?.provider === COMMONS_PROVIDER)
            .map((item) => item.url),
    );
    const photoUrls = (
        Array.isArray(place.photo_urls) ? place.photo_urls : []
    ).filter((url) => !oldCommonsUrls.has(url) && url !== photo.url);
    const otherGallery = gallery.filter(
        (item) => item?.provider !== COMMONS_PROVIDER,
    );
    return {
        photo_urls: [photo.url, ...photoUrls],
        media_gallery: [
            {
                url: photo.url,
                author_display_name: photo.author,
                provider: COMMONS_PROVIDER,
                license: photo.license,
                license_url: photo.license_url,
                source_url: photo.source_url,
            },
            ...otherGallery,
        ],
    };
}
