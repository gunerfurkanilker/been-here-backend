# been-here-backend

NestJS + TypeORM + PostgreSQL/PostGIS API.

## Yerel kurulum

```bash
cp .env.example .env          # DEV_MOCK_EXTERNAL_SERVICES=true yereldeki mock token'ları açar
docker compose up -d          # postgis, redis, pgadmin
npm install
npm run start:dev             # bekleyen migration'lar açılışta otomatik çalışır
```

## Kimlik doğrulama

- Canlıda `Authorization: Bearer <Firebase ID Token>` kullanılır.
- `DEV_MOCK_EXTERNAL_SERVICES=true` iken `dev:<uid>` (Free) ve `dev:premium:<uid>` (Premium) token'ları kabul edilir.
  Bu bayrak belirtilmezse **kapalıdır**; `NODE_ENV=production` ile birlikte `true` verilirse uygulama açılmaz.

## Veritabanı şeması ve migration'lar

Şema `DB_SYNCHRONIZE` ile değil, `src/database/migrations` altındaki TypeORM migration'ları ile yönetilir.
Uygulama açılışta bekleyen migration'ları çalıştırır (`DB_MIGRATIONS_RUN=false` ile kapatılabilir).

```bash
# Entity değiştirdikten sonra fark migration'ı üret
npm run migration:generate -- src/database/migrations/<AdKoy>

npm run migration:show      # durum
npm run migration:run       # bekleyenleri çalıştır
npm run migration:revert    # sonuncuyu geri al
npm run migration:run:prod  # derlenmiş dist üzerinden (npm run build sonrası)
```

Üretilen migration'ı commit etmeden önce okuyun. GIN/Trigram arama indeksleri (`IDX_*_NAME_TRANSLATIONS`,
`IDX_*_DEFAULT_NAME_TRGM`) entity'lerde `synchronize: false` ile işaretlidir ve elle yönetilir.

### Synchronize ile oluşturulmuş mevcut veritabanları

`InitialSchema` migration'ı `users` tablosu zaten varsa tablo oluşturmayı atlar (baseline), yalnızca eklenti,
fonksiyon ve arama indekslerini garanti eder. Ardından `RouteRequirementsStatsSplit`, rota ayrımını
(eski `scripts/migrate-route-split.js`) idempotent biçimde uygular. Sonrasında
`npm run migration:generate -- /tmp/Kontrol --dr` "No changes" demelidir; demiyorsa veritabanı entity'lerden
sapmıştır ve farkın elle bir migration ile kapatılması gerekir.
