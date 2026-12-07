import { ConfigService } from '@nestjs/config';
import { Place } from '../entities/place.entity';
import { PlaceEnrichmentMapper } from '../mappers/place-enrichment.mapper';
import { LibreTranslateTranslationService } from './libretranslate-translation.service';
import { PlaceAiOverviewService } from './place-ai-overview.service';
import { PlaceWikipediaSummaryService } from './place-wikipedia-summary.service';

class FakeLibreTranslate extends LibreTranslateTranslationService {
    public readonly calls: { url: string; body: Record<string, unknown> }[] =
        [];
    constructor(
        config: { url?: string; apiKey?: string },
        private readonly respond: () => Response | Promise<Response>,
    ) {
        super(
            new ConfigService({
                placeOverview: {
                    libreTranslateUrl: config.url ?? '',
                    libreTranslateApiKey: config.apiKey ?? '',
                },
            }),
        );
    }
    protected override post(
        url: string,
        body: Record<string, unknown>,
    ): Promise<Response> {
        this.calls.push({ url, body });
        return Promise.resolve(this.respond());
    }
}

const ok = (text: string) =>
    new Response(JSON.stringify({ translatedText: text }), { status: 200 });

describe('LibreTranslateTranslationService', () => {
    beforeEach(() => LibreTranslateTranslationService.resetForTests());

    it('posts to {LIBRETRANSLATE_URL}/translate with base language codes and the optional api_key', async () => {
        const lt = new FakeLibreTranslate(
            { url: 'http://localhost:5000/', apiKey: 'secret' },
            () => ok('Merhaba'),
        );
        const result = await lt.translate('Hello', 'en', 'tr-TR');

        expect(result).toEqual({ ok: true, text: 'Merhaba' });
        expect(lt.calls[0]).toEqual({
            url: 'http://localhost:5000/translate',
            body: {
                q: 'Hello',
                source: 'en',
                target: 'tr',
                format: 'text',
                api_key: 'secret',
            },
        });
    });

    it('returns NOT_CONFIGURED without calling anything when LIBRETRANSLATE_URL is empty', async () => {
        const lt = new FakeLibreTranslate({}, () => ok('x'));
        expect(await lt.translate('Hello', 'en', 'tr')).toEqual({
            ok: false,
            reason: 'NOT_CONFIGURED',
        });
        expect(lt.calls).toHaveLength(0);
    });

    it('returns UNSUPPORTED_LANG when the language is not loaded (HTTP 400)', async () => {
        const lt = new FakeLibreTranslate(
            { url: 'http://lt:5000' },
            () =>
                new Response(JSON.stringify({ error: 'de is not supported' }), {
                    status: 400,
                }),
        );
        expect(await lt.translate('Hello', 'en', 'de')).toEqual({
            ok: false,
            reason: 'UNSUPPORTED_LANG',
        });
    });

    it('when the server is unreachable, pauses for a while instead of timing out on every request', async () => {
        const lt = new FakeLibreTranslate({ url: 'http://lt:5000' }, () =>
            Promise.reject(new Error('ECONNREFUSED')),
        );
        expect(await lt.translate('Hello', 'en', 'tr')).toEqual({
            ok: false,
            reason: 'UNREACHABLE',
        });
        expect(await lt.translate('Hello', 'en', 'tr')).toEqual({
            ok: false,
            reason: 'UNREACHABLE',
        });
        expect(lt.calls).toHaveLength(1);
    });
});

describe('PlaceAiOverviewService: en.wikipedia fallback + LibreTranslate', () => {
    beforeEach(() => LibreTranslateTranslationService.resetForTests());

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

    const setup = (
        respond: () => Response | Promise<Response>,
        url = 'http://localhost:5000',
    ) => {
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
        const translator = new FakeLibreTranslate({ url }, respond);
        const service = new PlaceAiOverviewService(
            placeRepo as never,
            new ConfigService({}),
            new PlaceEnrichmentMapper(),
            wikipedia,
            translator,
        );
        return { place, placeRepo, findSpy, translator, service };
    };

    it('translates the English summary to tr, stores it under "tr", and serves later calls from DB without translating again', async () => {
        const { place, placeRepo, findSpy, translator, service } = setup(() =>
            ok('Puerstner, Viyana’da geleneksel bir restorandır.'),
        );

        const first = await service.getPlaceAiOverview('place-vienna', 'tr');
        expect(first).toMatchObject({
            available: true,
            cached: false,
            lang: 'tr',
            summary: 'Puerstner, Viyana’da geleneksel bir restorandır.',
            model: 'wikipedia+libretranslate',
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
        expect(translator.calls).toHaveLength(1);
        expect(findSpy).toHaveBeenCalledTimes(1);
    });

    it('when translation fails, shows the English text (content_lang: en) without saving, and retries translation on the next call without re-querying Wikipedia', async () => {
        let fail = true;
        const { placeRepo, findSpy, translator, service } = setup(() =>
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
        expect(translator.calls).toHaveLength(2);
    });

    it('without LIBRETRANSLATE_URL shows the English text and does not save it', async () => {
        const { placeRepo, translator, service } = setup(() => ok('x'), '');

        const result = await service.getPlaceAiOverview('place-vienna', 'tr');

        expect(result).toMatchObject({
            available: true,
            content_lang: 'en',
            summary: englishSummary.extract,
        });
        expect(translator.calls).toHaveLength(0);
        expect(placeRepo.save).not.toHaveBeenCalled();
    });
});
