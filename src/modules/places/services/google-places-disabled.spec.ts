import 'reflect-metadata';
import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Place } from '../entities/place.entity';
import { PlaceEnrichmentMapper } from '../mappers/place-enrichment.mapper';
import { PlaceCandidatePolicy } from '../policies/place-candidate.policy';
import { PlaceAutoSeedService } from './place-auto-seed.service';
import { PlaceGoogleSyncService } from './place-google-sync.service';

/**
 * GOOGLE_PLACES_ENABLED verilmediğinde (varsayılan) API key olsa bile Google'a
 * hiçbir istek atılmamalı ve DB'ye Google verisi yazılmamalı.
 */
describe('Google Places suspended (GOOGLE_PLACES_ENABLED != true)', () => {
    const place = {
        id: 'place-1',
        google_place_id: 'g-1',
        default_name: '',
        photo_urls: [],
        media_gallery: [],
        raw_google_payload: { photos: [{ name: 'places/g-1/photos/a' }] },
    } as unknown as Place;

    let fetchSpy: jest.SpyInstance;
    const placeRepo = {
        findOne: jest.fn().mockResolvedValue(place),
        save: jest.fn(),
        update: jest.fn(),
    };
    const queue = { add: jest.fn() };
    const configService = new ConfigService({
        googlePlaces: { apiKey: 'real-key' },
    });
    const enrichmentMapper = new PlaceEnrichmentMapper();
    const candidatePolicy = new PlaceCandidatePolicy(enrichmentMapper);
    const googleSync = new PlaceGoogleSyncService(
        placeRepo as never,
        configService,
        enrichmentMapper,
        candidatePolicy,
        undefined,
        queue as never,
    );

    beforeEach(() => {
        jest.clearAllMocks();
        fetchSpy = jest.spyOn(global, 'fetch');
    });

    afterEach(() => {
        fetchSpy.mockRestore();
    });

    it('is disabled by default even when an API key is set', () => {
        expect(googleSync.isGooglePlacesEnabled()).toBe(false);
    });

    it('rejects Google search without calling Google or saving', async () => {
        await expect(
            googleSync.fetchAndUpsertFromGoogle({ query: 'Louvre Paris' }),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(placeRepo.save).not.toHaveBeenCalled();
    });

    it('skips deck auto-seed', async () => {
        const autoSeed = new PlaceAutoSeedService(
            configService,
            enrichmentMapper,
            candidatePolicy,
            googleSync,
        );
        const result = await autoSeed.seedTopRatedPlacesForLocations({
            cities: ['İzmir'],
            countryCodes: ['TR'],
        });
        expect(result).toEqual({
            seededCount: 0,
            savedPlaces: [],
            skippedReason: 'GOOGLE_PLACES_DISABLED',
        });
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('does not queue or run the 30-day refresh', async () => {
        await googleSync.enqueueLazyRefresh('place-1', 'g-1');
        expect(queue.add).not.toHaveBeenCalled();

        const refreshed = await googleSync.refreshPlaceFromGoogle('place-1');
        expect(refreshed).toBe(place);
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(placeRepo.save).not.toHaveBeenCalled();
    });

    it('returns the stored gallery without resolving Google photos', async () => {
        const gallery = await googleSync.ensurePlaceGallery('place-1');
        expect(gallery).toEqual({ photo_urls: [], media_gallery: [] });
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(placeRepo.update).not.toHaveBeenCalled();
    });
});
