import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const DEEPL_FREE_API_URL = 'https://api-free.deepl.com';
const DEEPL_PRO_API_URL = 'https://api.deepl.com';
const DEEPL_REQUEST_TIMEOUT_MS = 10_000;
/** 429 (çok fazla istek) sonrası bekleme. */
const DEEPL_RATE_LIMIT_COOLDOWN_MS = 60_000;
/** 456 (aylık karakter kotası doldu) sonrası bekleme. */
const DEEPL_QUOTA_COOLDOWN_MS = 6 * 60 * 60_000;

/**
 * Bizim dil kodumuz -> DeepL target_lang. Listede olmayan dillere çeviri yapılmaz.
 * https://developers.deepl.com/docs/getting-started/supported-languages
 */
const DEEPL_TARGET_LANGS: Record<string, string> = {
    ar: 'AR',
    bg: 'BG',
    cs: 'CS',
    da: 'DA',
    de: 'DE',
    el: 'EL',
    en: 'EN-US',
    es: 'ES',
    et: 'ET',
    fi: 'FI',
    fr: 'FR',
    hu: 'HU',
    id: 'ID',
    it: 'IT',
    ja: 'JA',
    ko: 'KO',
    lt: 'LT',
    lv: 'LV',
    nb: 'NB',
    nl: 'NL',
    pl: 'PL',
    pt: 'PT-PT',
    ro: 'RO',
    ru: 'RU',
    sk: 'SK',
    sl: 'SL',
    sv: 'SV',
    tr: 'TR',
    uk: 'UK',
    zh: 'ZH',
};

export type DeepLTranslateFailureReason =
    | 'NO_API_KEY'
    | 'UNSUPPORTED_LANG'
    | 'QUOTA_EXCEEDED'
    | 'RATE_LIMITED'
    | 'FAILED';

export type DeepLTranslateResult =
    | { ok: true; text: string }
    | { ok: false; reason: DeepLTranslateFailureReason };

/**
 * DeepL API (Free veya Pro) ile metin çevirisi. Hata fırlatmaz; sonuç nesnesi döner.
 * Free key'ler ":fx" ile biter ve otomatik olarak api-free.deepl.com'a yönlenir.
 */
@Injectable()
export class DeepLTranslationService {
    private readonly logger = new Logger(DeepLTranslationService.name);
    private static cooldownUntil = 0;
    private static cooldownReason: DeepLTranslateFailureReason = 'RATE_LIMITED';

    constructor(private readonly configService?: ConfigService) {}

    public static resetForTests(): void {
        DeepLTranslationService.cooldownUntil = 0;
    }

    public isConfigured(): boolean {
        return Boolean(this.apiKey());
    }

    public supportsTarget(lang: string): boolean {
        return Boolean(DEEPL_TARGET_LANGS[this.baseLang(lang)]);
    }

    public async translate(
        text: string,
        sourceLang: string,
        targetLang: string,
    ): Promise<DeepLTranslateResult> {
        const apiKey = this.apiKey();
        if (!apiKey) {
            return { ok: false, reason: 'NO_API_KEY' };
        }
        const target = DEEPL_TARGET_LANGS[this.baseLang(targetLang)];
        if (!target) {
            return { ok: false, reason: 'UNSUPPORTED_LANG' };
        }
        if (DeepLTranslationService.cooldownUntil > Date.now()) {
            return {
                ok: false,
                reason: DeepLTranslationService.cooldownReason,
            };
        }

        let response: Response;
        try {
            response = await this.post(`${this.apiUrl(apiKey)}/v2/translate`, {
                apiKey,
                body: {
                    text: [text],
                    source_lang: this.baseLang(sourceLang).toUpperCase(),
                    target_lang: target,
                },
            });
        } catch (error) {
            this.logger.warn(
                `DeepL request error: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
            return { ok: false, reason: 'FAILED' };
        }

        if (response.status === 456) {
            this.startCooldown('QUOTA_EXCEEDED', DEEPL_QUOTA_COOLDOWN_MS);
            this.logger.warn(
                'DeepL monthly character quota exceeded (HTTP 456); serving untranslated text for now.',
            );
            return { ok: false, reason: 'QUOTA_EXCEEDED' };
        }
        if (response.status === 429) {
            this.startCooldown('RATE_LIMITED', DEEPL_RATE_LIMIT_COOLDOWN_MS);
            this.logger.warn('DeepL rate limited (HTTP 429).');
            return { ok: false, reason: 'RATE_LIMITED' };
        }
        if (!response.ok) {
            this.logger.warn(
                `DeepL request failed with HTTP ${response.status}`,
            );
            return { ok: false, reason: 'FAILED' };
        }

        try {
            const data = (await response.json()) as {
                translations?: { text?: string }[];
            };
            const translated = data.translations?.[0]?.text?.trim();
            return translated
                ? { ok: true, text: translated }
                : { ok: false, reason: 'FAILED' };
        } catch {
            return { ok: false, reason: 'FAILED' };
        }
    }

    /** Ağ çağrısı; testlerde mock edilebilmesi için protected. */
    protected post(
        url: string,
        params: { apiKey: string; body: Record<string, unknown> },
    ): Promise<Response> {
        return fetch(url, {
            method: 'POST',
            headers: {
                Authorization: `DeepL-Auth-Key ${params.apiKey}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(params.body),
            signal: AbortSignal.timeout(DEEPL_REQUEST_TIMEOUT_MS),
        });
    }

    private apiKey(): string {
        return (
            this.configService
                ?.get<string>('placeOverview.deeplApiKey')
                ?.trim() ?? ''
        );
    }

    private apiUrl(apiKey: string): string {
        const configured = this.configService
            ?.get<string>('placeOverview.deeplApiUrl')
            ?.trim()
            .replace(/\/+$/, '');
        if (configured) return configured;
        return apiKey.endsWith(':fx') ? DEEPL_FREE_API_URL : DEEPL_PRO_API_URL;
    }

    private baseLang(lang: string): string {
        return (lang || '').trim().toLowerCase().split(/[-_]/)[0];
    }

    private startCooldown(
        reason: DeepLTranslateFailureReason,
        durationMs: number,
    ): void {
        DeepLTranslationService.cooldownReason = reason;
        DeepLTranslationService.cooldownUntil = Date.now() + durationMs;
    }
}
