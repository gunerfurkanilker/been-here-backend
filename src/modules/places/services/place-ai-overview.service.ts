import { GoogleGenAI } from '@google/genai';
import {
    Injectable,
    Logger,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { resolveCountryMetadata } from '../../../common/constants/geography.constants';
import { normalizeUiCategory, UiCategory } from '../../../common/enums';
import {
    AI_OVERVIEW_JSON_SCHEMA,
    AI_OVERVIEW_MAX_SOURCES,
    DEFAULT_GEMINI_AI_OVERVIEW_MODEL,
    WIKIPEDIA_MISS_TTL_MS,
    UNTRANSLATED_SUMMARY_TTL_MS,
    WIKIPEDIA_TRANSLATED_OVERVIEW_MODEL,
    WIKIPEDIA_OVERVIEW_MODEL,
} from '../constants/places.constants';
import {
    Place,
    PlaceAiOverviewBullet,
    PlaceAiOverviewEntry,
    PlaceAiOverviewSource,
} from '../entities/place.entity';
import { PlaceEnrichmentMapper } from '../mappers/place-enrichment.mapper';
import {
    PlaceWikipediaSummaryService,
    WikipediaPlaceSummary,
    WikipediaRateLimitedError,
} from './place-wikipedia-summary.service';
import { LibreTranslateTranslationService } from './libretranslate-translation.service';
import {
    PlaceAiOverviewResponse,
    PlaceAiOverviewUnavailableReason,
} from '../types/places.types';

@Injectable()
export class PlaceAiOverviewService {
    private readonly logger = new Logger(PlaceAiOverviewService.name);
    private readonly inFlightAiOverviewLocks = new Map<
        string,
        Promise<PlaceAiOverviewResponse>
    >();
    /** Wikipedia'da karşılığı bulunamayan mekan+dil için tekrar sorgu yapmama süresi (bellek içi). */
    private readonly wikipediaMissUntil = new Map<string, number>();
    /**
     * Çevrilemeyen (LibreTranslate ayarlı değil / erişilemiyor / hata) yedek dil özetleri: DB'ye kalıcı yazılmaz,
     * Wikipedia'ya tekrar gitmemek için kısa süre bellekte tutulur; süre içinde çeviri tekrar denenir.
     */
    private readonly untranslatedSummaries = new Map<
        string,
        { summary: WikipediaPlaceSummary; until: number }
    >();
    private readonly wikipediaSummary: PlaceWikipediaSummaryService;
    private readonly translator: LibreTranslateTranslationService;

    constructor(
        @InjectRepository(Place)
        private readonly placeRepo: Repository<Place>,
        private readonly configService: ConfigService,
        private readonly enrichmentMapper: PlaceEnrichmentMapper,
        @Optional() wikipediaSummary?: PlaceWikipediaSummaryService,
        @Optional() translator?: LibreTranslateTranslationService,
    ) {
        this.wikipediaSummary =
            wikipediaSummary ?? new PlaceWikipediaSummaryService(configService);
        this.translator =
            translator ?? new LibreTranslateTranslationService(configService);
    }

    /**
     * Mekan özetini ("AI Bakışı" kartı) döner ve dil bazlı olarak PostgreSQL JSONB üzerinde önbellekler.
     * Kaynak PLACE_OVERVIEW_PROVIDER ile seçilir:
     *   - wikipedia (varsayılan): Ücretsiz, kota/API key gerektirmez.
     *   - gemini: @google/genai Interactions API + Google Search Grounding (ücretli tier gerektirir).
     */
    public async getPlaceAiOverview(
        placeId: string,
        rawLang = 'tr',
    ): Promise<PlaceAiOverviewResponse> {
        const place = await this.placeRepo.findOne({ where: { id: placeId } });
        if (!place) {
            throw new NotFoundException('Mekan bulunamadı.');
        }

        const lang = (rawLang || 'tr').trim().toLowerCase() || 'tr';
        const cachedEntry = place.ai_overview_translations?.[lang];
        if (this.isValidAiOverviewEntry(cachedEntry)) {
            return this.formatAiOverviewResponse(
                place.id,
                lang,
                cachedEntry,
                true,
            );
        }

        if (this.resolveProvider() === 'wikipedia') {
            return this.runWithLock(place.id, lang, () =>
                this.generateAndCacheWikipediaOverview(place, lang),
            );
        }

        const apiKey = this.configService?.get<string>('gemini.apiKey')?.trim();
        if (!apiKey) {
            return this.buildUnavailableAiOverview(
                place.id,
                lang,
                'NO_API_KEY',
            );
        }

        return this.runWithLock(place.id, lang, () =>
            this.generateAndCachePlaceAiOverview(place, lang, apiKey),
        );
    }

    private resolveProvider(): 'wikipedia' | 'gemini' {
        const raw = this.configService
            ?.get<string>('placeOverview.provider')
            ?.trim()
            .toLowerCase();
        return raw === 'gemini' ? 'gemini' : 'wikipedia';
    }

    private runWithLock(
        placeId: string,
        lang: string,
        task: () => Promise<PlaceAiOverviewResponse>,
    ): Promise<PlaceAiOverviewResponse> {
        const lockKey = `${placeId}:${lang}`;
        const existingInFlight = this.inFlightAiOverviewLocks.get(lockKey);
        if (existingInFlight) {
            return existingInFlight;
        }

        const taskPromise = task().finally(() => {
            this.inFlightAiOverviewLocks.delete(lockKey);
        });

        this.inFlightAiOverviewLocks.set(lockKey, taskPromise);
        return taskPromise;
    }

    private async generateAndCacheWikipediaOverview(
        place: Place,
        lang: string,
    ): Promise<PlaceAiOverviewResponse> {
        const cacheKey = `${place.id}:${lang}`;
        const missUntil = this.wikipediaMissUntil.get(cacheKey);
        if (missUntil && missUntil > Date.now()) {
            return this.buildUnavailableAiOverview(place.id, lang, 'NOT_FOUND');
        }

        let summary: WikipediaPlaceSummary | null;
        const pendingTranslation = this.untranslatedSummaries.get(cacheKey);
        if (pendingTranslation && pendingTranslation.until > Date.now()) {
            summary = pendingTranslation.summary;
        } else {
            this.untranslatedSummaries.delete(cacheKey);
            try {
                summary = await this.wikipediaSummary.findPlaceSummary(
                    place,
                    lang,
                );
            } catch (error) {
                // Hata/rate limit durumunda "bulunamadı" önbelleğine yazılmaz; sonraki istekte tekrar denenir.
                if (error instanceof WikipediaRateLimitedError) {
                    return this.buildUnavailableAiOverview(
                        place.id,
                        lang,
                        'RATE_LIMITED',
                    );
                }
                this.logger.warn(
                    `Wikipedia overview lookup failed for place ${place.id} (${lang}): ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
                return this.buildUnavailableAiOverview(
                    place.id,
                    lang,
                    'GENERATION_FAILED',
                );
            }
        }

        if (!summary) {
            this.wikipediaMissUntil.set(
                cacheKey,
                Date.now() + WIKIPEDIA_MISS_TTL_MS,
            );
            return this.buildUnavailableAiOverview(place.id, lang, 'NOT_FOUND');
        }
        this.wikipediaMissUntil.delete(cacheKey);

        const targetLang = this.wikipediaSummary.normalizeWikiLang(lang);
        const source = {
            title:
                summary.lang === targetLang
                    ? `Wikipedia: ${summary.title}`
                    : `Wikipedia (${summary.lang.toUpperCase()}): ${summary.title}`,
            url: summary.url,
        };
        const baseEntry: PlaceAiOverviewEntry = {
            summary: summary.extract,
            section_title: this.wikipediaSummary.stripQualifier(summary.title),
            bullets: [],
            sources: [source],
            model: WIKIPEDIA_OVERVIEW_MODEL,
            generated_at: new Date().toISOString(),
        };

        if (summary.lang === targetLang) {
            return this.persistOverviewEntry(place, lang, baseEntry);
        }

        // Yedek dilden (en.wikipedia) gelen özet: istek diline LibreTranslate ile çevrilip kalıcı kaydedilir.
        const translation = await this.translator.translate(
            summary.extract,
            summary.lang,
            targetLang,
        );
        if (translation.ok) {
            this.untranslatedSummaries.delete(cacheKey);
            return this.persistOverviewEntry(place, lang, {
                ...baseEntry,
                summary: translation.text,
                model: WIKIPEDIA_TRANSLATED_OVERVIEW_MODEL,
                translated_from: summary.lang,
            });
        }

        // Çeviri yapılamadı: yedek dildeki özet gösterilir ama DB'ye kalıcı yazılmaz,
        // böylece çeviri servisi tekrar kullanılabilir olduğunda çeviri yapılıp kaydedilir.
        if (translation.reason !== 'NOT_CONFIGURED') {
            this.logger.warn(
                `Could not translate Wikipedia overview for place ${place.id} (${summary.lang} -> ${targetLang}): ${translation.reason}. Serving untranslated text without caching.`,
            );
        }
        this.untranslatedSummaries.set(cacheKey, {
            summary,
            until: Date.now() + UNTRANSLATED_SUMMARY_TTL_MS,
        });
        return {
            ...this.formatAiOverviewResponse(place.id, lang, baseEntry, false),
            content_lang: summary.lang,
        };
    }

    private async persistOverviewEntry(
        place: Place,
        lang: string,
        entry: PlaceAiOverviewEntry,
    ): Promise<PlaceAiOverviewResponse> {
        place.ai_overview_translations = {
            ...(place.ai_overview_translations || {}),
            [lang]: entry,
        };

        try {
            await this.placeRepo.save(place);
        } catch (saveError) {
            this.logger.warn(
                `Generated overview for place ${place.id} (${lang}) but failed to persist cache: ${
                    saveError instanceof Error
                        ? saveError.message
                        : String(saveError)
                }`,
            );
        }

        return this.formatAiOverviewResponse(place.id, lang, entry, false);
    }

    private isValidAiOverviewEntry(
        entry?: PlaceAiOverviewEntry | null,
    ): entry is PlaceAiOverviewEntry {
        if (!entry || typeof entry !== 'object') {
            return false;
        }
        const hasSummary =
            typeof entry.summary === 'string' &&
            entry.summary.trim().length > 0;
        const hasBullets =
            Array.isArray(entry.bullets) &&
            entry.bullets.some(
                (b) =>
                    Boolean(b) &&
                    typeof b.title === 'string' &&
                    b.title.trim().length > 0 &&
                    typeof b.text === 'string' &&
                    b.text.trim().length > 0,
            );
        return hasSummary || hasBullets;
    }

    private formatAiOverviewResponse(
        placeId: string,
        lang: string,
        entry: PlaceAiOverviewEntry,
        cached: boolean,
    ): PlaceAiOverviewResponse {
        return {
            place_id: placeId,
            lang,
            available: true,
            cached,
            model: entry.model,
            summary: entry.summary,
            section_title: entry.section_title ?? null,
            bullets: Array.isArray(entry.bullets) ? entry.bullets : [],
            sources: Array.isArray(entry.sources) ? entry.sources : [],
            generated_at: entry.generated_at,
            ...(entry.translated_from
                ? { translated_from: entry.translated_from }
                : {}),
        };
    }

    private buildUnavailableAiOverview(
        placeId: string,
        lang: string,
        reason: PlaceAiOverviewUnavailableReason,
    ): PlaceAiOverviewResponse {
        return {
            place_id: placeId,
            lang,
            available: false,
            cached: false,
            model: null,
            summary: null,
            section_title: null,
            bullets: [],
            sources: [],
            generated_at: null,
            reason,
        };
    }

    private buildPlaceAiOverviewPrompt(place: Place, lang: string): string {
        const isEnglish = lang.startsWith('en');
        const localizedName =
            place.name_translations?.[lang]?.trim() ||
            place.default_name?.trim() ||
            'Unknown Place';
        const city = place.city?.trim() || null;
        const countryMeta = resolveCountryMetadata(place.country_code);
        const countryName = isEnglish
            ? (countryMeta?.name_en ?? place.country_code ?? null)
            : (countryMeta?.name_tr ?? place.country_code ?? null);
        const normalizedCategory =
            normalizeUiCategory(place.ui_category) ?? UiCategory.DESTINATION;
        const categoryLabel = this.enrichmentMapper.resolveCategoryLabel(place);

        const lowerTypes = new Set(
            (Array.isArray(place.google_types) ? place.google_types : [])
                .filter((t): t is string => typeof t === 'string')
                .map((t) => t.trim().toLowerCase()),
        );
        const isNatureOrPark =
            lowerTypes.has('park') ||
            lowerTypes.has('national_park') ||
            lowerTypes.has('natural_feature') ||
            lowerTypes.has('botanical_garden') ||
            lowerTypes.has('beach') ||
            lowerTypes.has('hiking_area');

        let suggestedBullets: string;
        if (normalizedCategory === UiCategory.FOOD) {
            suggestedBullets = isEnglish
                ? '"Cuisine & Specialties", "Atmosphere & Tip"'
                : '"Mutfak ve Lezzetler", "Atmosfer ve İpucu"';
        } else if (
            isNatureOrPark ||
            normalizedCategory === UiCategory.ACTIVITY
        ) {
            suggestedBullets = isEnglish
                ? '"Nature & Scenery" (or "Experience & Highlights"), "Visitor Tip"'
                : '"Doğa ve Manzara" (veya "Deneyim ve Aktivite"), "Ziyaret İpucu"';
        } else {
            suggestedBullets = isEnglish
                ? '"History & Architecture", "Present Use" or "Highlights"'
                : '"Tarih ve Mimari", "Bugünkü Kullanımı" veya "Öne Çıkanlar"';
        }

        const locationParts = [city, countryName].filter((v): v is string =>
            Boolean(v),
        );
        const locationLine =
            locationParts.length > 0 ? locationParts.join(', ') : 'Unknown';

        if (isEnglish) {
            return [
                'Write a concise, accurate, grounded traveler AI Overview (Google AI Overview style) in fluent English for the public place below.',
                `Place: ${localizedName}`,
                `Location: ${locationLine}`,
                `Category: ${normalizedCategory} (${categoryLabel})`,
                '',
                'Requirements:',
                '- Use Google Search to verify factual details. Do not exaggerate or invent facts.',
                '- Return ONLY a valid JSON object matching this exact structure:',
                '  { "summary": string, "section_title": string, "bullets": [{ "title": string, "text": string }] }',
                '- "summary": 1-2 clear, informative sentences explaining what the place is and why travelers visit it.',
                '- "section_title": Short contextual title combining the place and city (e.g. "Neue Burg in Vienna").',
                `- "bullets": 2 to 3 concise items with short titles such as ${suggestedBullets} and 1-2 factual sentences each.`,
                '- Do not include markdown formatting or citation brackets inside JSON strings.',
            ].join('\n');
        }

        return [
            'Aşağıdaki kamuya açık mekan için Google AI Bakışı tarzında, akıcı Türkçe ile kısa, doğru ve abartısız bir gezgin bilgilendirme özeti hazırla.',
            `Mekan: ${localizedName}`,
            `Konum: ${locationLine}`,
            `Kategori: ${normalizedCategory} (${categoryLabel})`,
            '',
            'Kurallar:',
            '- Güncel ve doğrulanabilir bilgiler için Google Arama kullan; kesin olmayan bilgi uydurma, abartılı pazarlama dili kullanma.',
            '- YALNIZCA şu yapıda geçerli bir JSON nesnesi döndür:',
            '  { "summary": string, "section_title": string, "bullets": [{ "title": string, "text": string }] }',
            '- "summary": Mekanın ne olduğunu ve gezginler için önemini anlatan 1-2 net cümle.',
            '- "section_title": Mekan ve şehri birleştiren kısa başlık (örn. "Viyana\'daki Neue Burg").',
            `- "bullets": ${suggestedBullets} benzeri kısa başlık + 1-2 cümlelik açıklamadan oluşan 2-3 madde.`,
            '- JSON metinleri içinde markdown işareti veya köşeli parantezli atıf numarası kullanma.',
        ].join('\n');
    }

    private extractHttpStatusCode(error: unknown): number | null {
        if (!error || typeof error !== 'object') {
            return null;
        }
        const record = error as Record<string, unknown>;
        const direct = record.status ?? record.statusCode ?? record.code;
        if (typeof direct === 'number' && Number.isFinite(direct)) {
            return direct;
        }
        if (
            record.response &&
            typeof record.response === 'object' &&
            'status' in record.response
        ) {
            const nestedStatus = (record.response as Record<string, unknown>)
                .status;
            if (
                typeof nestedStatus === 'number' &&
                Number.isFinite(nestedStatus)
            ) {
                return nestedStatus;
            }
        }
        const message =
            typeof record.message === 'string' ? record.message : '';
        const match = message.match(/\b(400|403|429)\b/);
        if (match) {
            return Number(match[1]);
        }
        return null;
    }

    /**
     * Resmi @google/genai SDK (Interactions API + Google Search Grounding) çağrısı.
     * Unit testlerde kolayca spy/mock edilebilmesi için protected yardımcı metot olarak ayrılmıştır.
     */
    protected async invokeGeminiAiOverview(params: {
        apiKey: string;
        model: string;
        prompt: string;
    }): Promise<{
        output_text?: string | null;
        steps?: unknown[];
    }> {
        const ai = new GoogleGenAI({ apiKey: params.apiKey });

        try {
            const interaction = await ai.interactions.create({
                model: params.model,
                input: params.prompt,
                store: false,
                tools: [{ type: 'google_search' }],
                response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: AI_OVERVIEW_JSON_SCHEMA,
                },
            });
            return {
                output_text: interaction.output_text ?? null,
                steps: Array.isArray(interaction.steps)
                    ? interaction.steps
                    : [],
            };
        } catch (error) {
            const statusCode = this.extractHttpStatusCode(error);
            if (statusCode === 429 || statusCode === 403) {
                throw error;
            }
            if (statusCode === 400) {
                this.logger.warn(
                    'Gemini interactions.create returned HTTP 400 with response_format + google_search; retrying once without response_format.',
                );
                const fallbackInteraction = await ai.interactions.create({
                    model: params.model,
                    input: params.prompt,
                    store: false,
                    tools: [{ type: 'google_search' }],
                });
                return {
                    output_text: fallbackInteraction.output_text ?? null,
                    steps: Array.isArray(fallbackInteraction.steps)
                        ? fallbackInteraction.steps
                        : [],
                };
            }
            throw error;
        }
    }

    private extractTextFromInteractionSteps(steps?: unknown[]): string {
        if (!Array.isArray(steps)) {
            return '';
        }
        const parts: string[] = [];
        for (const step of steps) {
            if (!step || typeof step !== 'object') continue;
            const stepRecord = step as Record<string, unknown>;
            if (stepRecord.type !== 'model_output') continue;
            const content = stepRecord.content;
            if (!Array.isArray(content)) continue;
            for (const block of content) {
                if (!block || typeof block !== 'object') continue;
                const blockRecord = block as Record<string, unknown>;
                if (
                    blockRecord.type === 'text' &&
                    typeof blockRecord.text === 'string' &&
                    blockRecord.text.trim().length > 0
                ) {
                    parts.push(blockRecord.text);
                }
            }
        }
        return parts.join('\n').trim();
    }

    private parseAiOverviewJson(rawText: string): {
        summary: string;
        section_title: string | null;
        bullets: PlaceAiOverviewBullet[];
    } | null {
        const trimmed = rawText.trim();
        if (!trimmed) {
            return null;
        }

        const fenceStripped = trimmed
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();

        const candidatesToParse = [fenceStripped];
        const firstBrace = fenceStripped.indexOf('{');
        const lastBrace = fenceStripped.lastIndexOf('}');
        if (firstBrace !== -1 && lastBrace > firstBrace) {
            const sliced = fenceStripped.slice(firstBrace, lastBrace + 1);
            if (sliced !== fenceStripped) {
                candidatesToParse.push(sliced);
            }
        }

        let parsed: Record<string, unknown> | null = null;
        for (const candidate of candidatesToParse) {
            try {
                const value: unknown = JSON.parse(candidate);
                if (
                    value &&
                    typeof value === 'object' &&
                    !Array.isArray(value)
                ) {
                    parsed = value as Record<string, unknown>;
                    break;
                }
            } catch {
                // Bir sonraki adayı dene
            }
        }

        if (!parsed) {
            return null;
        }

        const summary =
            typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
        const sectionTitle =
            typeof parsed.section_title === 'string' &&
            parsed.section_title.trim().length > 0
                ? parsed.section_title.trim()
                : null;

        const bullets: PlaceAiOverviewBullet[] = [];
        if (Array.isArray(parsed.bullets)) {
            for (const rawBullet of parsed.bullets) {
                if (!rawBullet || typeof rawBullet !== 'object') continue;
                const bulletRecord = rawBullet as Record<string, unknown>;
                const title =
                    typeof bulletRecord.title === 'string'
                        ? bulletRecord.title.trim()
                        : '';
                const text =
                    typeof bulletRecord.text === 'string'
                        ? bulletRecord.text.trim()
                        : '';
                if (title && text) {
                    bullets.push({ title, text });
                }
                if (bullets.length >= 4) {
                    break;
                }
            }
        }

        if (!summary && bullets.length === 0) {
            return null;
        }

        return {
            summary,
            section_title: sectionTitle,
            bullets,
        };
    }

    private extractAiOverviewSources(
        steps?: unknown[],
    ): PlaceAiOverviewSource[] {
        if (!Array.isArray(steps)) {
            return [];
        }

        const sources: PlaceAiOverviewSource[] = [];
        const seenUrls = new Set<string>();

        const pushSource = (rawUrl: unknown, rawTitle: unknown): void => {
            if (sources.length >= AI_OVERVIEW_MAX_SOURCES) {
                return;
            }
            if (typeof rawUrl !== 'string') {
                return;
            }
            const trimmedUrl = rawUrl.trim();
            if (!trimmedUrl) {
                return;
            }
            let parsedUrl: URL;
            try {
                parsedUrl = new URL(trimmedUrl);
            } catch {
                return;
            }
            if (
                parsedUrl.protocol !== 'http:' &&
                parsedUrl.protocol !== 'https:'
            ) {
                return;
            }
            const normalizedUrl = parsedUrl.toString();
            if (seenUrls.has(normalizedUrl)) {
                return;
            }
            seenUrls.add(normalizedUrl);

            const title =
                typeof rawTitle === 'string' && rawTitle.trim().length > 0
                    ? rawTitle.trim()
                    : parsedUrl.hostname.replace(/^www\./i, '');

            sources.push({
                title,
                url: normalizedUrl,
            });
        };

        for (const step of steps) {
            if (sources.length >= AI_OVERVIEW_MAX_SOURCES) {
                break;
            }
            if (!step || typeof step !== 'object') {
                continue;
            }
            const stepRecord = step as Record<string, unknown>;

            // 1. Resmi Interactions API inline url_citation annotations (model_output -> content -> annotations)
            if (
                stepRecord.type === 'model_output' &&
                Array.isArray(stepRecord.content)
            ) {
                for (const block of stepRecord.content) {
                    if (!block || typeof block !== 'object') continue;
                    const blockRecord = block as Record<string, unknown>;
                    if (
                        blockRecord.type !== 'text' ||
                        !Array.isArray(blockRecord.annotations)
                    ) {
                        continue;
                    }
                    for (const annotation of blockRecord.annotations) {
                        if (!annotation || typeof annotation !== 'object') {
                            continue;
                        }
                        const annRecord = annotation as Record<string, unknown>;
                        if (annRecord.type === 'url_citation') {
                            pushSource(annRecord.url, annRecord.title);
                        }
                    }
                }
            }

            // 2. google_search_result step'leri içindeki kaynak sonuçları
            if (stepRecord.type === 'google_search_result') {
                const rawResults = Array.isArray(stepRecord.result)
                    ? stepRecord.result
                    : stepRecord.result && typeof stepRecord.result === 'object'
                      ? [stepRecord.result]
                      : [];
                for (const item of rawResults) {
                    if (!item || typeof item !== 'object') continue;
                    const itemRecord = item as Record<string, unknown>;
                    pushSource(
                        itemRecord.url ?? itemRecord.uri,
                        itemRecord.title ??
                            itemRecord.source_title ??
                            itemRecord.site_name,
                    );
                }
            }
        }

        return sources;
    }

    private async generateAndCachePlaceAiOverview(
        place: Place,
        lang: string,
        apiKey: string,
    ): Promise<PlaceAiOverviewResponse> {
        const configuredModel = this.configService
            ?.get<string>('gemini.model')
            ?.trim();
        const model =
            configuredModel &&
            !/^gemini-(1\.5|2\.0|2\.5)-/i.test(configuredModel)
                ? configuredModel
                : DEFAULT_GEMINI_AI_OVERVIEW_MODEL;

        const prompt = this.buildPlaceAiOverviewPrompt(place, lang);

        try {
            const rawInteraction = await this.invokeGeminiAiOverview({
                apiKey,
                model,
                prompt,
            });

            const rawText =
                (typeof rawInteraction.output_text === 'string' &&
                rawInteraction.output_text.trim().length > 0
                    ? rawInteraction.output_text
                    : this.extractTextFromInteractionSteps(
                          rawInteraction.steps,
                      )) || '';

            const parsed = this.parseAiOverviewJson(rawText);
            if (!parsed) {
                this.logger.warn(
                    `Failed to parse Gemini AI Overview JSON for place ${place.id} (${lang}).`,
                );
                return this.buildUnavailableAiOverview(
                    place.id,
                    lang,
                    'GENERATION_FAILED',
                );
            }

            const sources = this.extractAiOverviewSources(rawInteraction.steps);
            const entry: PlaceAiOverviewEntry = {
                summary: parsed.summary,
                section_title: parsed.section_title,
                bullets: parsed.bullets,
                sources,
                model,
                generated_at: new Date().toISOString(),
            };

            return await this.persistOverviewEntry(place, lang, entry);
        } catch (error) {
            this.logger.warn(
                `Gemini AI Overview generation failed for place ${place.id} (${lang}): ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
            return this.buildUnavailableAiOverview(
                place.id,
                lang,
                'GENERATION_FAILED',
            );
        }
    }
}
