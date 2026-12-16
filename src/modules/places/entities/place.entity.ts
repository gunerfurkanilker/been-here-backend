import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    UpdateDateColumn,
    Index,
} from 'typeorm';
import type { Point } from 'geojson';
import { PlaceStatus } from '../../../common/enums';

export interface PlaceMediaGalleryItem {
    url: string;
    author_username?: string | null;
    author_display_name?: string | null;
    /** Fotoğrafın kaynağı: gezgin yüklemesi yoksa `wikimedia_commons`. */
    provider?: string | null;
    /** Lisans kısa adı (örn. "CC BY-SA 4.0"); Commons fotoğraflarında zorunlu atıf. */
    license?: string | null;
    license_url?: string | null;
    /** Fotoğrafın kaynak sayfası (Commons dosya sayfası). */
    source_url?: string | null;
}

/** Mekan verisinin kaynağı. */
export enum PlaceSource {
    GOOGLE = 'google',
    OSM = 'osm',
}

/** OSM açılış saatinden çözülen periyot (Google `regularOpeningHours.periods` biçimi; 0 = Pazar). */
export interface PlaceOpeningPeriod {
    open: { day: number; hour: number; minute: number };
    close?: { day: number; hour: number; minute: number };
}

export interface PlaceAiOverviewBullet {
    title: string;
    text: string;
}

export interface PlaceAiOverviewSource {
    title: string;
    url: string;
}

export interface PlaceAiOverviewEntry {
    summary: string;
    section_title: string | null;
    bullets: PlaceAiOverviewBullet[];
    sources: PlaceAiOverviewSource[];
    model: string;
    generated_at: string;
    /** Özet başka dilden çevrildiyse kaynak dil (örn. "en"). */
    translated_from?: string;
}

@Entity('places')
@Index('UQ_PLACES_OSM_ELEMENT', ['osm_type', 'osm_id'], { unique: true })
export class Place {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    // Evrensel tekillik kalkanı: Aynı mekan farklı dilde aransa bile asla mükerrer kaydedilmez.
    // OSM kaynaklı mekanlarda boştur (Google ToS: yalnızca place_id saklanabilir).
    @Column({ type: 'varchar', unique: true, nullable: true })
    @Index()
    google_place_id!: string | null;

    // Verinin kaynağı: 'google' (askıdaki eski kayıtlar) | 'osm' (OpenStreetMap aktarımı)
    @Column({ type: 'varchar', length: 16, default: PlaceSource.GOOGLE })
    @Index()
    source!: PlaceSource;

    // OSM eleman türü ('node' | 'way' | 'relation') + kimliği: aktarımın eşleştirme anahtarı
    @Column({ type: 'varchar', length: 8, nullable: true })
    osm_type!: string | null;

    @Column({ type: 'bigint', nullable: true })
    osm_id!: string | null;

    // Aktarımda süzülen ham OSM etiketleri (ad, opening_hours, wikidata, cuisine vb.)
    @Column({ type: 'jsonb', nullable: true })
    osm_tags!: Record<string, string> | null;

    // Wikidata öğesi (örn. "Q12345"): Commons fotoğrafı ve Wikipedia özeti için
    @Column({ type: 'varchar', length: 32, nullable: true })
    @Index()
    wikidata_id!: string | null;

    // Wikidata öğesinin sitelink (Wikipedia/Wikimedia sayfası) sayısı: popülerlik ölçüsü
    @Column({ type: 'int', default: 0 })
    @Index()
    wikidata_sitelinks!: number;

    // OSM etiketlerinden türetilen deste kategorileri (DeckCategory): ["MUSEUM_ART", "HISTORIC"]
    @Column({ type: 'jsonb', default: [] })
    @Index('IDX_PLACES_DECK_CATEGORIES', { synchronize: false })
    deck_categories!: string[];

    // Mekanın son haftalık OSM aktarımında görüldüğü an; görülmeyenler pasife çekilir
    @Column({ type: 'timestamptz', nullable: true })
    osm_last_seen_at!: Date | null;

    // Commons fotoğrafı en son ne zaman arandı (bulunamasa bile tekrar tekrar sorgulanmasın)
    @Column({ type: 'timestamptz', nullable: true })
    photos_checked_at!: Date | null;

    // DB'ye ilk kaydedildiği dildeki varsayılan isim (Fallback)
    @Column()
    default_name!: string;

    // Çoklu dil sözlüğü: { "tr": "Saat Kulesi", "en": "Clock Tower", "de": "Uhrturm" }
    @Column({ type: 'jsonb', default: {} })
    @Index('IDX_PLACE_NAME_TRANSLATIONS', { synchronize: false })
    name_translations!: Record<string, string>;

    // PostGIS Coğrafi Konum Sütunu (Metre bazlı ST_DWithin sorguları için geography tipi)
    @Column({
        type: 'geography',
        spatialFeatureType: 'Point',
        srid: 4326,
        nullable: true,
    })
    @Index({ spatial: true })
    location!: Point | null;

    @Column({ type: 'varchar', nullable: true })
    country_code!: string | null; // Örn: 'TR', 'IT'

    @Column({ type: 'varchar', nullable: true })
    @Index()
    city!: string | null; // Örn: 'İzmir'

    @Column({ type: 'varchar', nullable: true })
    district!: string | null; // Örn: 'Konak'

    // Google'dan gelen esnek etiketler: ["restaurant", "bakery", "point_of_interest"]
    @Column({ type: 'jsonb', default: [] })
    google_types!: string[];

    // Sunum katmanı (UI) ana kategorisi: 'FOOD' | 'ACCOMMODATION' | 'DESTINATION' | 'ACTIVITY'
    @Column({ length: 30, default: 'DESTINATION' })
    @Index()
    ui_category!: string;

    // Mekan kartında görünen 1-2 cümlelik kısa özet
    @Column({ type: 'text', nullable: true })
    short_summary!: string | null;

    // Okunabilir kategori etiketi (örn. "Tarihi & Manzara", "Gastronomi & Bağ Evi")
    @Column({ type: 'varchar', length: 80, nullable: true })
    category_label!: string | null;

    // Mekanın ortalama yıldız puanı (örn. 4.9)
    @Column({ type: 'decimal', precision: 3, scale: 2, default: 0 })
    average_rating!: number;

    // Doğrulanmış ziyaret sayısı (örn. 184)
    @Column({ type: 'int', default: 0 })
    verified_visit_count!: number;

    // Mekanda geçirilecek tahmini ortalama ziyaret süresi (dakika — Günlük Planlama toplam süre hesabı için)
    @Column({ type: 'int', default: 90 })
    estimated_duration_minutes!: number;

    // Mekan vitrin fotoğraf URL listesi
    @Column({ type: 'jsonb', default: [] })
    photo_urls!: string[];

    // Fotoğraf ve çeken gezgin bilgisi
    @Column({ type: 'jsonb', default: [] })
    media_gallery!: PlaceMediaGalleryItem[];

    // Google Places fallback ile eklenip eklenmediği
    @Column({ type: 'boolean', default: false })
    is_from_google_fallback!: boolean;

    // Topluluk tarafından verilen Vibe etiketleri ve oy sayıları: { "Gün Batımı": 42, "Sessiz": 15 }
    @Column({ type: 'jsonb', default: {} })
    community_vibes!: Record<string, number>;

    // Topluluk tarafından verilen Saha Uyarıları ve oy sayıları: { "Yüksek UV / Gölgesiz": 34, "Dik Tırmanış": 18 }
    @Column({ type: 'jsonb', default: {} })
    community_warnings!: Record<string, number>;

    // Sadece GEO_VERIFIED ve PHOTO_VERIFIED ziyaretlerle artan manipüle edilemez popülerlik puanı
    @Column({ type: 'int', default: 0 })
    @Index()
    verified_hype_score!: number;

    @Column({
        type: 'enum',
        enum: PlaceStatus,
        default: PlaceStatus.ACTIVE,
    })
    status!: PlaceStatus;

    // Çalışma günleri, saatleri ve kapalı olduğu günler:
    // { "weekday_descriptions": ["Pazartesi: Kapalı", "Salı: 08:30–17:30"], "closed_days": ["Pazartesi"] }
    @Column({ type: 'jsonb', nullable: true })
    // OSM kaynaklı mekanlarda ayrıca ham `osm` metni, çözülebildiyse `periods` ve
    // "şimdi açık" rozeti için `utc_offset_minutes` bulunur.
    opening_hours!: {
        weekday_descriptions?: string[];
        closed_days?: string[];
        periods?: PlaceOpeningPeriod[];
        utc_offset_minutes?: number;
        osm?: string;
    } | null;

    // Google Places API'den dönen ham veri
    @Column({ type: 'jsonb', nullable: true })
    raw_google_payload!: Record<string, unknown> | null;

    // Gemini AI Bakışı (dil bazlı kalıcı önbellek): { "tr": { summary, section_title, bullets, sources, model, generated_at } }
    @Column({ type: 'jsonb', default: {} })
    ai_overview_translations!: Record<string, PlaceAiOverviewEntry>;

    // 30 Günlük Lazy Refresh kontrolü için son senkronizasyon tarihi
    @Column({ type: 'timestamptz', default: () => 'CURRENT_TIMESTAMP' })
    last_synced_at!: Date;

    @CreateDateColumn({ type: 'timestamptz' })
    created_at!: Date;

    @UpdateDateColumn({ type: 'timestamptz' })
    updated_at!: Date;
}
