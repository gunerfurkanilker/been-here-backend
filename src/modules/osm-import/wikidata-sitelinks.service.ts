import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
/** wbgetentities tek istekte en fazla 50 öğe kabul eder. */
const BATCH_SIZE = 50;
const MAX_ATTEMPTS = 4;

interface WbEntity {
    id?: string;
    missing?: string;
    redirects?: { from?: string; to?: string };
    sitelinks?: Record<string, unknown>;
}

/**
 * Wikidata öğelerinin sitelink sayısı: öğenin kaç Wikipedia (ve diğer
 * Wikimedia) sayfasına bağlı olduğu. Mekanın ne kadar tanındığının ölçüsü
 * olarak kullanılır. Wikidata CC0'dır; sayı kalıcı saklanabilir.
 */
@Injectable()
export class WikidataSitelinksService {
    private readonly logger = new Logger(WikidataSitelinksService.name);

    constructor(private readonly configService: ConfigService) {}

    /**
     * Q-id -> sitelink sayısı. Bulunamayan öğeler 0 döner. Wikidata'ya
     * ulaşılamazsa hata fırlatır: aktarım yarıda kesilir ve temizlik
     * yapılmaz (aksi halde tüm mekanlar eşiği geçemeyip silinirdi).
     */
    public async fetchSitelinkCounts(
        ids: readonly string[],
    ): Promise<Map<string, number>> {
        const unique = Array.from(new Set(ids));
        const result = new Map<string, number>();
        for (let i = 0; i < unique.length; i += BATCH_SIZE) {
            const chunk = unique.slice(i, i + BATCH_SIZE);
            const data = await this.getEntities(chunk);
            for (const [key, entity] of Object.entries(data)) {
                const count =
                    entity?.missing !== undefined
                        ? 0
                        : Object.keys(entity?.sitelinks ?? {}).length;
                result.set(key, count);
                if (entity?.id) result.set(entity.id, count);
                if (entity?.redirects?.from) {
                    result.set(entity.redirects.from, count);
                }
            }
            for (const id of chunk) {
                if (!result.has(id)) result.set(id, 0);
            }
        }
        return result;
    }

    private async getEntities(
        ids: string[],
    ): Promise<Record<string, WbEntity>> {
        const url = `${WIKIDATA_API}?${new URLSearchParams({
            action: 'wbgetentities',
            ids: ids.join('|'),
            props: 'sitelinks',
            format: 'json',
        }).toString()}`;
        let lastError = '';
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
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
                if (response.ok) {
                    const body = (await response.json()) as {
                        entities?: Record<string, WbEntity>;
                    };
                    return body.entities ?? {};
                }
                lastError = `HTTP ${response.status}`;
                if (response.status !== 429 && response.status < 500) break;
            } catch (error) {
                lastError =
                    error instanceof Error ? error.message : String(error);
            }
            await new Promise((resolve) =>
                setTimeout(resolve, 1000 * 2 ** (attempt - 1)),
            );
        }
        this.logger.error(`Wikidata sitelinks alınamadı: ${lastError}`);
        throw new Error(`Wikidata sitelinks alınamadı: ${lastError}`);
    }
}
