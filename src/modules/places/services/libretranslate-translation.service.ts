import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const LIBRETRANSLATE_REQUEST_TIMEOUT_MS = 20_000;
/** 429 (çok fazla istek) sonrası bekleme. */
const LIBRETRANSLATE_RATE_LIMIT_COOLDOWN_MS = 60_000;
/** Sunucuya ulaşılamadığında (kapalı/çökmüş) bekleme; her istekte timeout yememek için. */
const LIBRETRANSLATE_UNREACHABLE_COOLDOWN_MS = 60_000;

export type TranslateFailureReason =
    | 'NOT_CONFIGURED'
    | 'UNSUPPORTED_LANG'
    | 'RATE_LIMITED'
    | 'UNREACHABLE'
    | 'FAILED';

export type TranslateResult =
    { ok: true; text: string } | { ok: false; reason: TranslateFailureReason };

/**
 * Kendi sunucumuzda çalışan LibreTranslate ile metin çevirisi (ücretsiz, kota yok).
 * Adres LIBRETRANSLATE_URL ile verilir (docker-compose'daki servis: http://localhost:5001).
 * Sunucu API key ile korunuyorsa LIBRETRANSLATE_API_KEY gönderilir. Hata fırlatmaz; sonuç nesnesi döner.
 */
@Injectable()
export class LibreTranslateTranslationService {
    private readonly logger = new Logger(LibreTranslateTranslationService.name);
    private static cooldownUntil = 0;
    private static cooldownReason: TranslateFailureReason = 'RATE_LIMITED';

    constructor(private readonly configService?: ConfigService) {}

    public static resetForTests(): void {
        LibreTranslateTranslationService.cooldownUntil = 0;
    }

    public isConfigured(): boolean {
        return Boolean(this.baseUrl());
    }

    public async translate(
        text: string,
        sourceLang: string,
        targetLang: string,
    ): Promise<TranslateResult> {
        const baseUrl = this.baseUrl();
        if (!baseUrl) {
            return { ok: false, reason: 'NOT_CONFIGURED' };
        }
        if (LibreTranslateTranslationService.cooldownUntil > Date.now()) {
            return {
                ok: false,
                reason: LibreTranslateTranslationService.cooldownReason,
            };
        }

        const apiKey = this.configService
            ?.get<string>('placeOverview.libreTranslateApiKey')
            ?.trim();
        let response: Response;
        try {
            response = await this.post(`${baseUrl}/translate`, {
                q: text,
                source: this.baseLang(sourceLang),
                target: this.baseLang(targetLang),
                format: 'text',
                ...(apiKey ? { api_key: apiKey } : {}),
            });
        } catch (error) {
            this.startCooldown(
                'UNREACHABLE',
                LIBRETRANSLATE_UNREACHABLE_COOLDOWN_MS,
            );
            this.logger.warn(
                `LibreTranslate is unreachable at ${baseUrl}: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
            return { ok: false, reason: 'UNREACHABLE' };
        }

        if (response.status === 429) {
            this.startCooldown(
                'RATE_LIMITED',
                LIBRETRANSLATE_RATE_LIMIT_COOLDOWN_MS,
            );
            this.logger.warn('LibreTranslate rate limited (HTTP 429).');
            return { ok: false, reason: 'RATE_LIMITED' };
        }
        if (response.status === 400) {
            // Çoğunlukla dil yüklü değil/desteklenmiyor (LT_LOAD_ONLY).
            const detail = await this.readError(response);
            this.logger.warn(
                `LibreTranslate rejected ${sourceLang} -> ${targetLang}: ${detail}`,
            );
            return { ok: false, reason: 'UNSUPPORTED_LANG' };
        }
        if (!response.ok) {
            this.logger.warn(
                `LibreTranslate request failed with HTTP ${response.status}: ${await this.readError(response)}`,
            );
            return { ok: false, reason: 'FAILED' };
        }

        try {
            const data = (await response.json()) as {
                translatedText?: string;
            };
            const translated = data.translatedText?.trim();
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
        body: Record<string, unknown>,
    ): Promise<Response> {
        return fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(LIBRETRANSLATE_REQUEST_TIMEOUT_MS),
        });
    }

    private async readError(response: Response): Promise<string> {
        try {
            const data = (await response.json()) as { error?: string };
            return data.error ?? `HTTP ${response.status}`;
        } catch {
            return `HTTP ${response.status}`;
        }
    }

    private baseUrl(): string {
        return (
            this.configService
                ?.get<string>('placeOverview.libreTranslateUrl')
                ?.trim()
                .replace(/\/+$/, '') ?? ''
        );
    }

    private baseLang(lang: string): string {
        return (lang || '').trim().toLowerCase().split(/[-_]/)[0];
    }

    private startCooldown(
        reason: TranslateFailureReason,
        durationMs: number,
    ): void {
        LibreTranslateTranslationService.cooldownReason = reason;
        LibreTranslateTranslationService.cooldownUntil =
            Date.now() + durationMs;
    }
}
