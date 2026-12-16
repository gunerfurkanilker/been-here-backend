# Been Here Backend: dosya haritası

NestJS 11 + TypeORM + Postgres/PostGIS, Redis/BullMQ, Firebase Auth. Ürün ve teknik dokümanlar `docs/` altında (Manifesto, TRD, API El Kitabı; Türkçe).

> **Kural:** Modül, controller, servis, entity, migration ya da yeni bir env değişkeni ekleyen, taşıyan veya silen her değişiklik bu dosyayı da aynı PR içinde güncellemelidir.

## Giriş ve altyapı
- `src/main.ts`: bootstrap, global pipe/filter/interceptor, Swagger (`/api/docs`), port `PORT` (3000).
- `src/app.module.ts`: modül kayıtları, TypeORM, BullMQ, Config.
- `src/config/index.ts`: env okuma ve doğrulama (DB, Redis, Firebase, Google, Gemini, R2, kotalar, `DEV_MOCK_EXTERNAL_SERVICES`, `GOOGLE_PLACES_ENABLED`, `OSM_IMPORT_*`).
- **Google Places askıda:** `GOOGLE_PLACES_ENABLED` varsayılan `false`; kapalıyken Google araması (503), deste otomatik doldurma, fotoğraf çözme ve 30 günlük yenileme hiç çağrılmaz. Kayıtlı Google içeriği `PurgeGooglePlacesContent` migration'ı ile silindi (yalnızca `google_place_id` kalır, `places.location` nullable). Google ToS gereği Places içeriği (ad, konum, puan, saat, adres, foto) kalıcı saklanmamalı.
- **Mekan verisi OSM'den:** `places.source = 'osm'` satırları haftalık OSM aktarımıyla gelir (bkz. `osm-import` modülü); deste kategori filtresi `places.deck_categories`, eski Google satırları için `google_types` eşlemesi. OSM mekanları fotoğrafsız da listelenir (`PlaceEnrichmentMapper.isListablePlace`).
- `src/config/database-init.service.ts`: açılışta PostGIS, pg_trgm, unaccent eklentileri ve normalize SQL fonksiyonu.
- `src/database/data-source.ts`: TypeORM CLI data source. `src/database/migrations/`: migration dosyaları (açılışta otomatik çalışır): `InitialSchema`, `RouteRequirementsStatsSplit`, `PurgeGooglePlacesContent` (geri alınamaz veri silme), `OsmPlacesImport` (places OSM alanları + `osm_admin_boundaries`), `PopularOsmPlaces` (places ve bağlı test verisini siler, `wikidata_sitelinks`; geri alınamaz).
- `.env.example`: tüm env değişkenleri. `docker-compose.yml`: postgres (PostGIS), redis, pgadmin, libretranslate.

## Ortak (`src/common/`)
- `guards/firebase-auth.guard.ts` (token doğrulama, dev mock token), `guards/subscription-tier.guard.ts`.
- `decorators/`: `@CurrentUser`, `@Public`, `@RequireSubscription`, DTO transform dekoratörleri.
- `filters/all-exceptions.filter.ts`, `interceptors/transform.interceptor.ts` (yanıt zarfı), `interceptors/logging.interceptor.ts`.
- `constants/`: `deck-categories`, `geography`, `place-types`, `osm-place-categories` (OSM etiketi → deste/UI kategorisi, etiket, süre; osmium süzgeç ifadeleri). `enums/index.ts`: ortak enum'lar.
- `utils/normalization.util.ts` (Türkçe/aksan normalize), `utils/currency.util.ts`.

## Modüller (`src/modules/<modül>/`)
Her modülde `<modül>.module.ts`, `<modül>.controller.ts`, `<modül>.service.ts`, `dto/`, `entities/` ve `<modül>-sync.spec.ts` (birim testi) bulunur.

### places (`/places`, `/places/lists`)
- `places.controller.ts`, `place-lists.controller.ts`, `places.service.ts`
- `entities/`: `place.entity.ts`, `place-list.entity.ts`, `place-list-item.entity.ts`
- `services/place-google-sync.service.ts`: kullanıcı aramasıyla Google Places çağrısı + JSONB upsert (`isGooglePlacesEnabled()`; askıdayken kapalı, test: `services/google-places-disabled.spec.ts`)
- `services/place-auto-seed.service.ts`: destede mekan azsa Google'dan otomatik doldurma
- `services/place-ai-overview.service.ts`: mekan özeti (varsayılan Wikipedia, `PLACE_OVERVIEW_PROVIDER=gemini` ile Gemini), önbellek
- `services/place-wikipedia-summary.service.ts`, `services/libretranslate-translation.service.ts`
- `services/place-lists.service.ts` (favori listeleri), `services/place-relations.service.ts` (mekanın geçtiği rotalar)
- `place-refresh.processor.ts`: BullMQ tembel yenileme kuyruğu
- `mappers/place-enrichment.mapper.ts`: Google tiplerini UI kategorilerine, açılış saatlerini ayrıştırma
- `policies/place-candidate.policy.ts`, `constants/places.constants.ts`, `types/places.types.ts`

### routes (`/routes`, en büyük modül)
- Controller'lar: `routes.controller.ts` (CRUD, yayınla/geri çek, fork, anı, EXIF eşleme), `route-discovery.controller.ts` (keşif destesi, swipe, Google arama, flaglenen mekanlar), `route-stops.controller.ts` (plan/duraklar), `route-documents.controller.ts` (özel evraklar), `route-qa.controller.ts` (soru-cevap)
- `routes.service.ts` + `services/`: `route-discovery-deck.service.ts` (swipe destesi), `route-stops.service.ts` (günlük/esnek plan senkronu), `route-lifecycle.service.ts` (taslak/yayın), `route-enrichment.service.ts` (requirements/stats toplu yükleme), `route-documents.service.ts`, `route-qa.service.ts`, `route-location-sync.service.ts` (EXIF koordinat eşleme)
- `entities/`: `route`, `route-stop`, `route-stay`, `route-requirements`, `route-stats`, `route-document`, `route-question`
- `mappers/route-planning.mapper.ts`, `policies/route-quota.policy.ts`, `constants/routes.constants.ts`, `types/routes.types.ts`

### osm-import (HTTP uç noktası yok)
- OpenStreetMap mekan aktarımı: Geofabrik ülke dosyası → `osmium tags-filter` + `osmium export` (GeoJSONSeq) → `places` upsert (`osm_type + osm_id`), il/ilçe PostGIS ile `osm_admin_boundaries`'ten (ad `geo_cities`/`geo_districts` ile eşlenir), görülmeyenler silinir (rota/listede geçenler `CLOSED_PERMANENTLY`). Popülerlik süzgeci: yalnızca Wikidata öğesi olan ve sitelink sayısı tür eşiğini (`minSitelinks`: müze/antik kent 1, çoğu tür 2, cami/park/anıt 3) geçen mekanlar alınır; sayı `places.wikidata_sitelinks`'e yazılır, deste/arama sıralamasında kullanılır. Wikidata'ya ulaşılamazsa aktarım temizlik yapmadan durur. Fast food, fırın, kahveci, hediyelik, kitapçı, AVM hiç alınmaz. Sunucuda `osmium-tool` gerekir.
- `osm-import.service.ts` (hat), `osm-import.processor.ts` + `osm-import.scheduler.ts` (haftalık BullMQ işi, `OSM_IMPORT_ENABLED`), `osm-import.cli.ts` (`npm run osm:import -- TR`), `osm-import.countries.ts` (ülke kaydı: Geofabrik yolu, saat dilimi, il/ilçe admin_level), `osm-import.constants.ts`
- `osm-opening-hours.parser.ts`: OSM `opening_hours` → Türkçe `weekday_descriptions` + Google biçimli `periods`
- `wikidata-sitelinks.service.ts`: Wikidata sitelink sayıları (`wbgetentities`)
- `osm-commons-photo.service.ts`: Wikidata P18 / `wikimedia_commons` etiketinden Commons fotoğrafı + yazar/lisans (`media_gallery`)
- `entities/osm-admin-boundary.entity.ts`; test: `osm-import-sync.spec.ts`, örnek veri `test/fixtures/osm/sample.osm`

### geography (`/geography`)
- `geography.controller.ts`, `geography.service.ts`, `dto/geography.dto.ts`
- `entities/`: `geo-continent`, `geo-region`, `geo-country`, `geo-city`, `geo-district`, `geo-exchange-rate`

### users (`/users`)
- `users.controller.ts`, `users.service.ts`, `entities/user.entity.ts`, `dto/update-profile.dto.ts`

### media (`/media`)
- `media.controller.ts`, `media.service.ts` (Cloudflare R2 presigned upload), `dto/media.dto.ts`, `policies/media-quota.policy.ts`

### gamification (`/gamification`)
- `gamification.controller.ts`, `gamification.service.ts`, `entities/user-regional-score.entity.ts`, `calculators/fork-reward.calculator.ts`

## Testler
- Birim testleri kaynakla yan yana (`*.spec.ts`); çapraz modül testi: `src/modules/been-here-core.spec.ts`. E2E: `test/app.e2e-spec.ts`.
- Komutlar: `npm test`, `npx eslint "{src,test}/**/*.ts"` (`npm run lint` dosyaları `--fix` ile değiştirir), `npx nest build`.
- CI: `.github/workflows/ci.yml` (npm ci, eslint, build, jest; Node 22).

## Şema değişikliği
`DB_SYNCHRONIZE` kapalıdır. Entity değişince: `npm run migration:generate -- src/database/migrations/<Ad>`.
