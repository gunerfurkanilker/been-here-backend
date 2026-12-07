import { ConfigService } from '@nestjs/config';
import { Place } from '../entities/place.entity';
import { PlaceEnrichmentMapper } from '../mappers/place-enrichment.mapper';
import { DeepLTranslationService } from './deepl-translation.service';
import { PlaceAiOverviewService } from './place-ai-overview.service';
import { PlaceWikipediaSummaryService } from './place-wikipedia-summary.service';

class FakeDeepL extends DeepLTranslationService {
    public readonly calls: { url: string; body: Record<string, unknown> }[] =
        [];
    constructor(
        apiKey: string,
        private readonly respond: () => Response,
    ) {
        super(new ConfigService({ placeOverview: { deeplApiKey: apiKey } }));
    }
    protected override post(
        url: string,
        params: { apiKey: string; body: Record<string, unknown> },
    ): Promise<Response> {
        this.calls.push({ url, body: params.body });
        return Promise.resolve(this.respond());
    }
}

const ok = (text: string) =>
    new Response(JSON.stringify({ translations: [{ text }] }), {
        status: 200,
    });

describe('DeepLTranslationService', () => {
    beforeEach(() => DeepLTranslationService.resetForTests());

    it('uses api-free.deepl.com for ":fx" keys and maps tr -> TR', async () => {
        const deepl = new FakeDeepL('abc:fx', () => ok('Merhaba'));
        const result = await deepl.translate('Hello', 'en', 'tr');

        expect(result).toEqual({ ok: true, text: 'Merhaba' });
        expect(deepl.calls[0].url).toBe(
            'https://api-free.deepl.com/v2/translate',
        );
        expect(deepl.calls[0].body).toEqual({
            text: ['Hello'],
            source_lang: 'EN',
            target_lang: 'TR',
        });
    });

    it('returns NO_API_KEY without calling DeepL when the key is missing', async () => {
        const deepl = new FakeDeepL('', () => ok('x'));
        expect(await deepl.translate('Hello', 'en', 'tr')).toEqual({
            ok: false,
            reason: 'NO_API_KEY',
        });
        expect(deepl.calls).toHaveLength(0);
    });

    it('after HTTP 456 (quota exceeded) stops calling DeepL for a while', async () => {
        const deepl = new FakeDeepL(
            'abc:fx',
            () => new Response('', { status: 456 }),
        );
        expect(await deepl.translate('Hello', 'en', 'tr')).toEqual({
            ok: false,
            reason: 'QUOTA_EXCEEDED',
        });
        expect(await deepl.translate('Hello', 'en', 'tr')).toEqual({
            ok: false,
            reason: 'QUOTA_EXCEEDED',
        });
        expect(deepl.calls).toHaveLength(1);
    });
});

describe('PlaceAiOverviewService: en.wikipedia fallback + DeepL translation', () => {
    beforeEach(() => DeepLTranslationService.resetForTests());

    const makePlace = (): Place =>
        ({
            id: 'place-vienna',
            default_name: 'Puerstner',
            name_translations: { tr: 'Puerstner' },
            city: 'Viyana',
            location: { type: 'Point', coordinates: [16.37, 48.21] },
            ai_overview_translations: {},
        }) as unknown as Place;

    const englishSummary = {
        lang: 'en',
        title: 'Puerstner',
        extract: 'Puerstner is a traditional restaurant in Vienna.',
        url: 'https://en.wikipedia.org/wiki/Puerstner',
    };

    const setup = (respond: () => Response, apiKey = 'abc:fx') => {
        const place = makePlace();
        const placeRepo = {
            findOne: jest.fn().mockResolvedValue(place),
            save: jest
                .fn()
                .mockImplementation((p: Place) => Promise.resolve(p)),
        };
        const wikipedia = new PlaceWikipediaSummaryService();
        const findSpy = jest
            .spyOn(wikipedia, 'findPlaceSummary')
            .mockResolvedValue(englishSummary);
        const deepl = new FakeDeepL(apiKey, respond);
        const service = new PlaceAiOverviewService(
            placeRepo as never,
            new ConfigService({}),
            new PlaceEnrichmentMapper(),
            wikipedia,
            deepl,
        );
        return { place, placeRepo, findSpy, deepl, service };
    };

    it('translates the English summary to tr, stores it under "tr", and serves later calls from DB without DeepL', async () => {
        const { place, placeRepo, findSpy, deepl, service } = setup(() =>
            ok('Puerstner, Viyana’da geleneksel bir restorandır.'),
        );

        const first = await service.getPlaceAiOverview('place-vienna', 'tr');
        expect(first).toMatchObject({
            available: true,
            cached: false,
            lang: 'tr',
            summary: 'Puerstner, Viyana’da geleneksel bir restorandır.',
            model: 'wikipedia+deepl',
            translated_from: 'en',
            sources: [
                {
                    title: 'Wikipedia (EN): Puerstner',
                    url: 'https://en.wikipedia.org/wiki/Puerstner',
                },
            ],
        });
        expect(placeRepo.save).toHaveBeenCalledTimes(1);
        expect(place.ai_overview_translations.tr?.translated_from).toBe('en');

        const second = await service.getPlaceAiOverview('place-vienna', 'tr');
        expect(second).toMatchObject({ cached: true, translated_from: 'en' });
        expect(deepl.calls).toHaveLength(1);
        expect(findSpy).toHaveBeenCalledTimes(1);
    });

    it('when DeepL fails, shows the English text (content_lang: en) without saving, and retries translation on the next call without re-querying Wikipedia', async () => {
        let fail = true;
        const { placeRepo, findSpy, deepl, service } = setup(() =>
            fail
                ? new Response('', { status: 500 })
                : ok('Puerstner, Viyana’da bir restorandır.'),
        );

        const first = await service.getPlaceAiOverview('place-vienna', 'tr');
        expect(first).toMatchObject({
            available: true,
            summary: englishSummary.extract,
            content_lang: 'en',
            model: 'wikipedia',
        });
        expect(placeRepo.save).not.toHaveBeenCalled();

        fail = false;
        const second = await service.getPlaceAiOverview('place-vienna', 'tr');
        expect(second).toMatchObject({
            summary: 'Puerstner, Viyana’da bir restorandır.',
            translated_from: 'en',
        });
        expect(placeRepo.save).toHaveBeenCalledTimes(1);
        expect(findSpy).toHaveBeenCalledTimes(1);
        expect(deepl.calls).toHaveLength(2);
    });

    it('without DEEPL_API_KEY shows the English text and does not save it', async () => {
        const { placeRepo, deepl, service } = setup(() => ok('x'), '');

        const result = await service.getPlaceAiOverview('place-vienna', 'tr');

        expect(result).toMatchObject({
            available: true,
            content_lang: 'en',
            summary: englishSummary.extract,
        });
        expect(deepl.calls).toHaveLength(0);
        expect(placeRepo.save).not.toHaveBeenCalled();
    });
});
