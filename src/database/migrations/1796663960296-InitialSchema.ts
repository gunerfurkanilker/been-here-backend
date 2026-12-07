import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Başlangıç şeması (DB_SYNCHRONIZE=true döneminden migration'a geçiş).
 *
 * - Boş bir veritabanında: eklentileri, normalize_search_text fonksiyonunu, entity'lerden
 *   üretilen tüm tabloları (route_requirements / route_stats ayrımı dahil) ve GIN/Trigram
 *   indekslerini oluşturur.
 * - Daha önce synchronize ile oluşturulmuş bir veritabanında ("users" tablosu zaten varsa):
 *   tablo oluşturmayı atlar (baseline). Eksik kalan rota ayrımı bir sonraki
 *   RouteRequirementsStatsSplit migration'ı ile tamamlanır.
 */

const EXTENSIONS_SQL = [
    'CREATE EXTENSION IF NOT EXISTS "uuid-ossp"',
    'CREATE EXTENSION IF NOT EXISTS postgis',
    'CREATE EXTENSION IF NOT EXISTS pg_trgm',
    'CREATE EXTENSION IF NOT EXISTS unaccent',
];

// Türkçe (İ, ı, ş, ğ, ç, ö, ü) ve uluslararası aksanları normalize eden IMMUTABLE yardımcı fonksiyon
const NORMALIZE_SEARCH_TEXT_SQL = `
    CREATE OR REPLACE FUNCTION normalize_search_text(input_text text)
    RETURNS text
    LANGUAGE sql
    IMMUTABLE
    AS $$
        SELECT lower(
            unaccent(
                translate(
                    COALESCE(input_text, ''),
                    'İIıŞşĞğÜüÖöÇç',
                    'iiissgguuoocc'
                )
            )
        );
    $$;
`;

// Entity'lerden `typeorm migration:generate` ile üretilen şema
const CREATE_SCHEMA_SQL = [
    `CREATE TYPE "public"."users_subscription_tier_enum" AS ENUM('FREE', 'PREMIUM')`,
    `CREATE TYPE "public"."users_global_rank_enum" AS ENUM('WANDERER', 'EXPLORER', 'PATHFINDER', 'ELITE_TRAVELER', 'MASTER_OF_ROUTES')`,
    `CREATE TABLE "users" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "firebase_uid" character varying NOT NULL, "email" character varying, "username" character varying(50) NOT NULL, "display_name" character varying, "avatar_url" character varying DEFAULT 'https://assets.beenhere.app/avatars/default-backpacker-silhouette.png', "avatar_urls" jsonb NOT NULL DEFAULT '["https://assets.beenhere.app/avatars/default-backpacker-silhouette.png"]', "profile_highlights" jsonb NOT NULL DEFAULT '[]', "bio" character varying(280), "home_city" character varying(100), "home_country_code" character varying(10), "subscription_tier" "public"."users_subscription_tier_enum" NOT NULL DEFAULT 'FREE', "subscription_expires_at" TIMESTAMP WITH TIME ZONE, "global_points" integer NOT NULL DEFAULT '0', "global_rank" "public"."users_global_rank_enum" NOT NULL DEFAULT 'WANDERER', "trust_score" integer NOT NULL DEFAULT '100', "onboarding_preferences" jsonb NOT NULL DEFAULT '[]', "social_links" jsonb NOT NULL DEFAULT '{}', "preferred_currency" character varying(3) NOT NULL DEFAULT 'TRY', "preferred_theme" character varying(10) NOT NULL DEFAULT 'DARK', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_0fd54ced5cc75f7cb92925dd803" UNIQUE ("firebase_uid"), CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE ("email"), CONSTRAINT "UQ_fe0bb3f6520ee0469504521e710" UNIQUE ("username"), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`,
    `CREATE INDEX "IDX_0fd54ced5cc75f7cb92925dd80" ON "users" ("firebase_uid")`,
    `CREATE INDEX "IDX_fe0bb3f6520ee0469504521e71" ON "users" ("username")`,
    `CREATE INDEX "IDX_089a462bff9fba7f719a222e0f" ON "users" ("global_points")`,
    `CREATE TABLE "route_requirements" ("route_id" uuid NOT NULL, "departure_country_code" character varying(10), "departure_city" character varying(120), "adults_count" integer NOT NULL DEFAULT '1', "children_count" integer NOT NULL DEFAULT '0', "travelers_count" integer NOT NULL DEFAULT '1', "accommodation_types" jsonb NOT NULL DEFAULT '[]', "transport_types" jsonb NOT NULL DEFAULT '[]', "is_budget_enabled" boolean NOT NULL DEFAULT true, "currency" character varying(3) NOT NULL DEFAULT 'TRY', "estimated_min_budget" numeric(10,2), "estimated_min_budget_usd" numeric(10,2), "estimated_total_budget" numeric(10,2), "estimated_total_budget_usd" numeric(10,2), "budget_breakdown" jsonb NOT NULL DEFAULT '{}', CONSTRAINT "PK_6409ed61bb0b891850eb9ab57e8" PRIMARY KEY ("route_id"))`,
    `CREATE INDEX "IDX_e2efaf8726966f1d1cf7c6b723" ON "route_requirements" ("estimated_total_budget_usd")`,
    `CREATE TABLE "route_stats" ("route_id" uuid NOT NULL, "fork_count" integer NOT NULL DEFAULT '0', "swipe_right_count" integer NOT NULL DEFAULT '0', "swipe_left_count" integer NOT NULL DEFAULT '0', CONSTRAINT "PK_994c7fb647edb2ed3856a66a507" PRIMARY KEY ("route_id"))`,
    `CREATE INDEX "IDX_95b51016e706ca7d8b87ccb060" ON "route_stats" ("fork_count")`,
    `CREATE TYPE "public"."routes_status_enum" AS ENUM('DRAFT', 'PRIVATE_MEMORY', 'PUBLISHED', 'ARCHIVED')`,
    `CREATE TYPE "public"."routes_planning_mode_enum" AS ENUM('DAILY', 'FLEXIBLE')`,
    `CREATE TYPE "public"."routes_date_mode_enum" AS ENUM('FLEXIBLE', 'CURRENT_OR_PAST_TRIP', 'UPCOMING_WEEKEND', 'CUSTOM_RANGE', 'SEASONS')`,
    `CREATE TABLE "routes" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "forked_from_route_id" uuid, "title" character varying(150) NOT NULL, "description" text, "status" "public"."routes_status_enum" NOT NULL DEFAULT 'DRAFT', "planning_mode" "public"."routes_planning_mode_enum" NOT NULL DEFAULT 'DAILY', "date_mode" "public"."routes_date_mode_enum" NOT NULL DEFAULT 'FLEXIBLE', "start_date" date, "end_date" date, "flexible_period" character varying(120), "date_range_label" character varying(140), "duration_days" integer NOT NULL DEFAULT '1', "continent" character varying(30), "countries" jsonb NOT NULL DEFAULT '[]', "cities" jsonb NOT NULL DEFAULT '[]', "featured_media_urls" jsonb NOT NULL DEFAULT '[]', "is_boosted" boolean NOT NULL DEFAULT false, "was_published" boolean NOT NULL DEFAULT false, "is_qa_enabled" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_76100511cdfa1d013c859f01d8b" PRIMARY KEY ("id"))`,
    `CREATE INDEX "IDX_e75937499deab9df1eba04724f" ON "routes" ("user_id")`,
    `CREATE INDEX "IDX_adf7309aceca5a1c2118c1d2aa" ON "routes" ("status")`,
    `CREATE INDEX "IDX_1bb120db9d37d0aeab8768d4ab" ON "routes" ("continent")`,
    `CREATE TYPE "public"."route_stops_verification_type_enum" AS ENUM('GEO_VERIFIED', 'PHOTO_VERIFIED', 'MANUAL')`,
    `CREATE TABLE "route_stops" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "route_id" uuid NOT NULL, "place_id" uuid NOT NULL, "forked_from_route_id" uuid, "order_index" integer NOT NULL DEFAULT '0', "day_number" integer, "verification_type" "public"."route_stops_verification_type_enum" NOT NULL DEFAULT 'MANUAL', "rating" smallint, "comment" text, "selected_vibes" jsonb NOT NULL DEFAULT '[]', "selected_warnings" jsonb NOT NULL DEFAULT '[]', "media_urls" jsonb NOT NULL DEFAULT '[]', CONSTRAINT "PK_22c09afc24c0a7a13644c629073" PRIMARY KEY ("id"))`,
    `CREATE INDEX "IDX_b16cab5c66870949cbb4ee748c" ON "route_stops" ("route_id")`,
    `CREATE INDEX "IDX_a51f961e17239587cf651e071d" ON "route_stops" ("place_id")`,
    `CREATE TYPE "public"."route_stays_stay_type_enum" AS ENUM('PINNED_PLACE', 'HOTEL_3_STAR', 'HOTEL_5_STAR', 'BOUTIQUE_BUNGALOW', 'CAMPING_CARAVAN', 'HOSTEL_PENSION', 'FRIEND_FAMILY')`,
    `CREATE TABLE "route_stays" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "route_id" uuid NOT NULL, "stay_type" "public"."route_stays_stay_type_enum" NOT NULL, "place_id" uuid, "region_name" character varying, "hotel_name" character varying(150), "custom_stay_label" character varying(100), "nights_count" integer NOT NULL DEFAULT '1', CONSTRAINT "PK_bd889acf6c560c6b7b0a4d67e60" PRIMARY KEY ("id"))`,
    `CREATE INDEX "IDX_65d5d0848cc6f40fb3160e9a95" ON "route_stays" ("route_id")`,
    `CREATE TABLE "route_documents" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "route_id" uuid NOT NULL, "user_id" uuid NOT NULL, "title" character varying(150) NOT NULL, "file_name" character varying(255) NOT NULL, "mime_type" character varying(100) NOT NULL, "file_size_bytes" integer, "storage_key" character varying(500) NOT NULL, "is_private" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_bef4afe5ca41dd13f423fc5098a" PRIMARY KEY ("id"))`,
    `CREATE INDEX "IDX_712305287c7e6198736e86cad1" ON "route_documents" ("route_id")`,
    `CREATE INDEX "IDX_750e399872f992277fc8ee4ac0" ON "route_documents" ("user_id")`,
    `CREATE TABLE "route_questions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "route_id" uuid NOT NULL, "route_owner_id" uuid NOT NULL, "asker_user_id" uuid NOT NULL, "question_text" text NOT NULL, "answer_text" text, "answered_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_2013e2e86170a73ffc69d46f19b" PRIMARY KEY ("id"))`,
    `CREATE INDEX "IDX_82fdc36e017240abd03b5c9b63" ON "route_questions" ("route_id")`,
    `CREATE INDEX "IDX_645e0b564aaf9fbce35dce4073" ON "route_questions" ("route_owner_id")`,
    `CREATE INDEX "IDX_f6348f12757826b0178ce66ee6" ON "route_questions" ("asker_user_id")`,
    `CREATE TYPE "public"."places_status_enum" AS ENUM('ACTIVE', 'CLOSED_TEMPORARILY', 'CLOSED_PERMANENTLY')`,
    `CREATE TABLE "places" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "google_place_id" character varying NOT NULL, "default_name" character varying NOT NULL, "name_translations" jsonb NOT NULL DEFAULT '{}', "location" geography(Point,4326) NOT NULL, "country_code" character varying, "city" character varying, "district" character varying, "google_types" jsonb NOT NULL DEFAULT '[]', "ui_category" character varying(30) NOT NULL DEFAULT 'DESTINATION', "short_summary" text, "category_label" character varying(80), "average_rating" numeric(3,2) NOT NULL DEFAULT '0', "verified_visit_count" integer NOT NULL DEFAULT '0', "estimated_duration_minutes" integer NOT NULL DEFAULT '90', "photo_urls" jsonb NOT NULL DEFAULT '[]', "media_gallery" jsonb NOT NULL DEFAULT '[]', "is_from_google_fallback" boolean NOT NULL DEFAULT false, "community_vibes" jsonb NOT NULL DEFAULT '{}', "community_warnings" jsonb NOT NULL DEFAULT '{}', "verified_hype_score" integer NOT NULL DEFAULT '0', "status" "public"."places_status_enum" NOT NULL DEFAULT 'ACTIVE', "opening_hours" jsonb, "raw_google_payload" jsonb, "ai_overview_translations" jsonb NOT NULL DEFAULT '{}', "last_synced_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_4e6aaf8621685d69f3ae57e7923" UNIQUE ("google_place_id"), CONSTRAINT "PK_1afab86e226b4c3bc9a74465c12" PRIMARY KEY ("id"))`,
    `CREATE INDEX "IDX_4e6aaf8621685d69f3ae57e792" ON "places" ("google_place_id")`,
    `CREATE INDEX "IDX_b8ee226e91e428a57c5d1ac84c" ON "places" USING GiST ("location")`,
    `CREATE INDEX "IDX_c4f157f2d30095762191283792" ON "places" ("city")`,
    `CREATE INDEX "IDX_f1a697d46c07231955dd4d8482" ON "places" ("ui_category")`,
    `CREATE INDEX "IDX_1ed337fce2c0b25be528e9cee2" ON "places" ("verified_hype_score")`,
    `CREATE TABLE "place_lists" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "title" character varying(100) NOT NULL, "icon" character varying(50), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_317aa1b2802cef781a7cb78c3a0" PRIMARY KEY ("id"))`,
    `CREATE INDEX "IDX_f4befcf9d449e593b91e0a2c9d" ON "place_lists" ("user_id")`,
    `CREATE TABLE "place_list_items" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "list_id" uuid NOT NULL, "user_id" uuid NOT NULL, "place_id" uuid NOT NULL, "note" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_PLACE_LIST_ITEM" UNIQUE ("list_id", "place_id"), CONSTRAINT "PK_dc6559d5fa035323d496c4df28d" PRIMARY KEY ("id"))`,
    `CREATE INDEX "IDX_2c6ff549e22ceaa6220d0c6f92" ON "place_list_items" ("list_id")`,
    `CREATE INDEX "IDX_856f749731a43f1c23ab8c2f60" ON "place_list_items" ("user_id")`,
    `CREATE INDEX "IDX_dfa5e732116d7a80dcd4d841ad" ON "place_list_items" ("place_id")`,
    `CREATE TABLE "geo_districts" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "slug" character varying(160) NOT NULL, "city_slug" character varying(128) NOT NULL, "country_code" character varying(8) NOT NULL, "default_name" character varying(160) NOT NULL, "name_translations" jsonb NOT NULL DEFAULT '{}', "image_url" text, "is_popular" boolean NOT NULL DEFAULT false, "display_order" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_c6cdb5176e23994b9eadc810854" UNIQUE ("slug"), CONSTRAINT "PK_ba73ad56ed2790fea574ae8a3fc" PRIMARY KEY ("id"))`,
    `CREATE INDEX "IDX_6b413f39647f7eb557c6fb470a" ON "geo_districts" ("city_slug")`,
    `CREATE INDEX "IDX_dcc28cdbe0f29446a9f1c0842e" ON "geo_districts" ("country_code")`,
    `CREATE TABLE "geo_cities" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "slug" character varying(128) NOT NULL, "country_code" character varying(8) NOT NULL, "default_name" character varying(160) NOT NULL, "name_translations" jsonb NOT NULL DEFAULT '{}', "image_url" text, "is_popular" boolean NOT NULL DEFAULT false, "display_order" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_c7b848ce58d001772f70b18ab87" UNIQUE ("slug"), CONSTRAINT "PK_b4abb9549192a64532b3842d539" PRIMARY KEY ("id"))`,
    `CREATE INDEX "IDX_540da16ebf516c7361f5026e56" ON "geo_cities" ("country_code")`,
    `CREATE TABLE "geo_countries" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "code" character varying(8) NOT NULL, "continent_code" character varying(32) NOT NULL, "hemisphere" character varying(16) NOT NULL DEFAULT 'NORTHERN', "default_name" character varying(160) NOT NULL, "name_translations" jsonb NOT NULL DEFAULT '{}', "aliases" jsonb NOT NULL DEFAULT '[]', "flag_emoji" character varying(16) NOT NULL, "currency_code" character varying(8) NOT NULL DEFAULT 'USD', "currency_symbol" character varying(12) NOT NULL DEFAULT '$', "currency_name_tr" character varying(80) NOT NULL DEFAULT 'ABD Doları', "image_url" text, "display_order" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_73c639e0c5884a8d1c3f0ee7fe3" UNIQUE ("code"), CONSTRAINT "PK_ce69939a80d22ee0586270bce4f" PRIMARY KEY ("id"))`,
    `CREATE INDEX "IDX_bb208cd40ed538399a01d43c04" ON "geo_countries" ("continent_code")`,
    `CREATE TABLE "geo_continents" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "code" character varying(32) NOT NULL, "default_name" character varying(120) NOT NULL, "name_translations" jsonb NOT NULL DEFAULT '{}', "image_url" text, "display_order" integer NOT NULL DEFAULT '0', "is_selectable" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_5c8366368996bb29c340d501a61" UNIQUE ("code"), CONSTRAINT "PK_2dd50c905170f1f5ac4ce8a0fb5" PRIMARY KEY ("id"))`,
    `CREATE TABLE "geo_regions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "code" character varying(64) NOT NULL, "continent_code" character varying(32) NOT NULL, "default_name" character varying(160) NOT NULL, "name_translations" jsonb NOT NULL DEFAULT '{}', "image_url" text, "display_order" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_9f8394fae065ef739f42f6c3439" UNIQUE ("code"), CONSTRAINT "PK_5557834e872abc86049b96bf073" PRIMARY KEY ("id"))`,
    `CREATE INDEX "IDX_42826314444820a613dc2576ee" ON "geo_regions" ("continent_code")`,
    `CREATE TABLE "exchange_rates" ("code" character varying(8) NOT NULL, "symbol" character varying(12) NOT NULL, "name_tr" character varying(80) NOT NULL, "rate_per_usd" numeric(18,6) NOT NULL, "source" character varying(40) NOT NULL DEFAULT 'seed', "fetched_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_0c04fc0f09c2b8c99980d979b47" PRIMARY KEY ("code"))`,
    `CREATE TABLE "user_regional_scores" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "continent" character varying(30) NOT NULL, "country_code" character varying(10) NOT NULL, "city" character varying(100) NOT NULL DEFAULT 'GENERAL', "points" integer NOT NULL DEFAULT '0', "verified_visits_count" integer NOT NULL DEFAULT '0', "published_routes_count" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_f4cf75bb1a9b78c8f63997b7989" UNIQUE ("user_id", "country_code", "city"), CONSTRAINT "PK_55e8f89445a75601814eb5f3a71" PRIMARY KEY ("id"))`,
    `CREATE INDEX "IDX_9241645face240b315392896f4" ON "user_regional_scores" ("user_id")`,
    `CREATE INDEX "IDX_41197e61fc00cd946ae70d212c" ON "user_regional_scores" ("continent")`,
    `CREATE INDEX "IDX_f5576520d37177380857c5bf42" ON "user_regional_scores" ("country_code")`,
    `CREATE INDEX "IDX_26baa46215d15a1d9491e7938d" ON "user_regional_scores" ("city")`,
    `CREATE INDEX "IDX_42af282ae93ea1e65241463275" ON "user_regional_scores" ("points")`,
    `CREATE TABLE "geo_region_countries" ("region_id" uuid NOT NULL, "country_id" uuid NOT NULL, CONSTRAINT "PK_48d53e0c2c2abc5afe311c23c1c" PRIMARY KEY ("region_id", "country_id"))`,
    `CREATE INDEX "IDX_9796105855924fbed41faa2b84" ON "geo_region_countries" ("region_id")`,
    `CREATE INDEX "IDX_04333f71eaa4d93e3f036ab1d8" ON "geo_region_countries" ("country_id")`,
    `ALTER TABLE "route_requirements" ADD CONSTRAINT "FK_6409ed61bb0b891850eb9ab57e8" FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    `ALTER TABLE "route_stats" ADD CONSTRAINT "FK_994c7fb647edb2ed3856a66a507" FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    `ALTER TABLE "geo_districts" ADD CONSTRAINT "FK_6b413f39647f7eb557c6fb470a7" FOREIGN KEY ("city_slug") REFERENCES "geo_cities"("slug") ON DELETE CASCADE ON UPDATE NO ACTION`,
    `ALTER TABLE "geo_cities" ADD CONSTRAINT "FK_540da16ebf516c7361f5026e56c" FOREIGN KEY ("country_code") REFERENCES "geo_countries"("code") ON DELETE CASCADE ON UPDATE NO ACTION`,
    `ALTER TABLE "geo_countries" ADD CONSTRAINT "FK_bb208cd40ed538399a01d43c043" FOREIGN KEY ("continent_code") REFERENCES "geo_continents"("code") ON DELETE CASCADE ON UPDATE NO ACTION`,
    `ALTER TABLE "geo_regions" ADD CONSTRAINT "FK_42826314444820a613dc2576eea" FOREIGN KEY ("continent_code") REFERENCES "geo_continents"("code") ON DELETE CASCADE ON UPDATE NO ACTION`,
    `ALTER TABLE "geo_region_countries" ADD CONSTRAINT "FK_9796105855924fbed41faa2b848" FOREIGN KEY ("region_id") REFERENCES "geo_regions"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    `ALTER TABLE "geo_region_countries" ADD CONSTRAINT "FK_04333f71eaa4d93e3f036ab1d81" FOREIGN KEY ("country_id") REFERENCES "geo_countries"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
];

// Entity'de `synchronize: false` olan veya fonksiyon tabanlı olduğu için TypeORM'un yönetmediği indeksler
const SEARCH_INDEX_TABLES: Array<[table: string, prefix: string]> = [
    ['places', 'IDX_PLACE'],
    ['geo_continents', 'IDX_GEO_CONTINENTS'],
    ['geo_regions', 'IDX_GEO_REGIONS'],
    ['geo_countries', 'IDX_GEO_COUNTRIES'],
    ['geo_cities', 'IDX_GEO_CITIES'],
    ['geo_districts', 'IDX_GEO_DISTRICT'],
];

const searchIndexSql = (): string[] =>
    SEARCH_INDEX_TABLES.flatMap(([table, prefix]) => [
        `CREATE INDEX IF NOT EXISTS "${prefix}_NAME_TRANSLATIONS" ON "${table}" USING GIN ("name_translations")`,
        `CREATE INDEX IF NOT EXISTS "${prefix}_DEFAULT_NAME_TRGM" ON "${table}" USING GIN (normalize_search_text("default_name") gin_trgm_ops)`,
    ]);

const DROP_SCHEMA_SQL = [
    `ALTER TABLE "geo_region_countries" DROP CONSTRAINT "FK_04333f71eaa4d93e3f036ab1d81"`,
    `ALTER TABLE "geo_region_countries" DROP CONSTRAINT "FK_9796105855924fbed41faa2b848"`,
    `ALTER TABLE "geo_regions" DROP CONSTRAINT "FK_42826314444820a613dc2576eea"`,
    `ALTER TABLE "geo_countries" DROP CONSTRAINT "FK_bb208cd40ed538399a01d43c043"`,
    `ALTER TABLE "geo_cities" DROP CONSTRAINT "FK_540da16ebf516c7361f5026e56c"`,
    `ALTER TABLE "geo_districts" DROP CONSTRAINT "FK_6b413f39647f7eb557c6fb470a7"`,
    `ALTER TABLE "route_stats" DROP CONSTRAINT "FK_994c7fb647edb2ed3856a66a507"`,
    `ALTER TABLE "route_requirements" DROP CONSTRAINT "FK_6409ed61bb0b891850eb9ab57e8"`,
    `DROP INDEX "public"."IDX_04333f71eaa4d93e3f036ab1d8"`,
    `DROP INDEX "public"."IDX_9796105855924fbed41faa2b84"`,
    `DROP TABLE "geo_region_countries"`,
    `DROP INDEX "public"."IDX_42af282ae93ea1e65241463275"`,
    `DROP INDEX "public"."IDX_26baa46215d15a1d9491e7938d"`,
    `DROP INDEX "public"."IDX_f5576520d37177380857c5bf42"`,
    `DROP INDEX "public"."IDX_41197e61fc00cd946ae70d212c"`,
    `DROP INDEX "public"."IDX_9241645face240b315392896f4"`,
    `DROP TABLE "user_regional_scores"`,
    `DROP TABLE "exchange_rates"`,
    `DROP INDEX "public"."IDX_42826314444820a613dc2576ee"`,
    `DROP TABLE "geo_regions"`,
    `DROP TABLE "geo_continents"`,
    `DROP INDEX "public"."IDX_bb208cd40ed538399a01d43c04"`,
    `DROP TABLE "geo_countries"`,
    `DROP INDEX "public"."IDX_540da16ebf516c7361f5026e56"`,
    `DROP TABLE "geo_cities"`,
    `DROP INDEX "public"."IDX_dcc28cdbe0f29446a9f1c0842e"`,
    `DROP INDEX "public"."IDX_6b413f39647f7eb557c6fb470a"`,
    `DROP TABLE "geo_districts"`,
    `DROP INDEX "public"."IDX_dfa5e732116d7a80dcd4d841ad"`,
    `DROP INDEX "public"."IDX_856f749731a43f1c23ab8c2f60"`,
    `DROP INDEX "public"."IDX_2c6ff549e22ceaa6220d0c6f92"`,
    `DROP TABLE "place_list_items"`,
    `DROP INDEX "public"."IDX_f4befcf9d449e593b91e0a2c9d"`,
    `DROP TABLE "place_lists"`,
    `DROP INDEX "public"."IDX_1ed337fce2c0b25be528e9cee2"`,
    `DROP INDEX "public"."IDX_f1a697d46c07231955dd4d8482"`,
    `DROP INDEX "public"."IDX_c4f157f2d30095762191283792"`,
    `DROP INDEX "public"."IDX_b8ee226e91e428a57c5d1ac84c"`,
    `DROP INDEX "public"."IDX_4e6aaf8621685d69f3ae57e792"`,
    `DROP TABLE "places"`,
    `DROP TYPE "public"."places_status_enum"`,
    `DROP INDEX "public"."IDX_f6348f12757826b0178ce66ee6"`,
    `DROP INDEX "public"."IDX_645e0b564aaf9fbce35dce4073"`,
    `DROP INDEX "public"."IDX_82fdc36e017240abd03b5c9b63"`,
    `DROP TABLE "route_questions"`,
    `DROP INDEX "public"."IDX_750e399872f992277fc8ee4ac0"`,
    `DROP INDEX "public"."IDX_712305287c7e6198736e86cad1"`,
    `DROP TABLE "route_documents"`,
    `DROP INDEX "public"."IDX_65d5d0848cc6f40fb3160e9a95"`,
    `DROP TABLE "route_stays"`,
    `DROP TYPE "public"."route_stays_stay_type_enum"`,
    `DROP INDEX "public"."IDX_a51f961e17239587cf651e071d"`,
    `DROP INDEX "public"."IDX_b16cab5c66870949cbb4ee748c"`,
    `DROP TABLE "route_stops"`,
    `DROP TYPE "public"."route_stops_verification_type_enum"`,
    `DROP INDEX "public"."IDX_1bb120db9d37d0aeab8768d4ab"`,
    `DROP INDEX "public"."IDX_adf7309aceca5a1c2118c1d2aa"`,
    `DROP INDEX "public"."IDX_e75937499deab9df1eba04724f"`,
    `DROP TABLE "routes"`,
    `DROP TYPE "public"."routes_date_mode_enum"`,
    `DROP TYPE "public"."routes_planning_mode_enum"`,
    `DROP TYPE "public"."routes_status_enum"`,
    `DROP INDEX "public"."IDX_95b51016e706ca7d8b87ccb060"`,
    `DROP TABLE "route_stats"`,
    `DROP INDEX "public"."IDX_e2efaf8726966f1d1cf7c6b723"`,
    `DROP TABLE "route_requirements"`,
    `DROP INDEX "public"."IDX_089a462bff9fba7f719a222e0f"`,
    `DROP INDEX "public"."IDX_fe0bb3f6520ee0469504521e71"`,
    `DROP INDEX "public"."IDX_0fd54ced5cc75f7cb92925dd80"`,
    `DROP TABLE "users"`,
    `DROP TYPE "public"."users_global_rank_enum"`,
    `DROP TYPE "public"."users_subscription_tier_enum"`,
];

export class InitialSchema1796663960296 implements MigrationInterface {
    name = 'InitialSchema1796663960296';

    public async up(queryRunner: QueryRunner): Promise<void> {
        for (const sql of EXTENSIONS_SQL) {
            await queryRunner.query(sql);
        }
        await queryRunner.query(NORMALIZE_SEARCH_TEXT_SQL);

        const existing = (await queryRunner.query(
            `SELECT to_regclass(current_schema() || '.users') IS NOT NULL AS "exists"`,
        )) as Array<{ exists: boolean }>;
        if (!existing[0]?.exists) {
            for (const sql of CREATE_SCHEMA_SQL) {
                await queryRunner.query(sql);
            }
        }

        for (const sql of searchIndexSql()) {
            await queryRunner.query(sql);
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        for (const [, prefix] of SEARCH_INDEX_TABLES) {
            await queryRunner.query(
                `DROP INDEX IF EXISTS "${prefix}_DEFAULT_NAME_TRGM"`,
            );
            await queryRunner.query(
                `DROP INDEX IF EXISTS "${prefix}_NAME_TRANSLATIONS"`,
            );
        }
        for (const sql of DROP_SCHEMA_SQL) {
            await queryRunner.query(sql);
        }
        await queryRunner.query(
            'DROP FUNCTION IF EXISTS normalize_search_text(text)',
        );
    }
}
