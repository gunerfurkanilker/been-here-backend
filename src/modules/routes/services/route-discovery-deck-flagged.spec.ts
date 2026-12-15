import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { PlaceStatus, UiCategory } from '../../../common/enums';
import { PlaceListItem } from '../../places/entities/place-list-item.entity';
import { Place } from '../../places/entities/place.entity';
import { User } from '../../users/entities/user.entity';
import { RouteDiscoveryDeckService } from './route-discovery-deck.service';

function makePlace(overrides: Partial<Place>): Place {
    return {
        id: 'place-1',
        google_place_id: 'g-1',
        default_name: 'Mekan',
        name_translations: {},
        country_code: 'AT',
        city: 'Viyana',
        ui_category: UiCategory.DESTINATION,
        status: PlaceStatus.ACTIVE,
        estimated_duration_minutes: null,
        photo_urls: [],
        ...overrides,
    } as unknown as Place;
}

function makeItem(place_id: string, list_id: string): PlaceListItem {
    return {
        id: `${list_id}-${place_id}`,
        list_id,
        user_id: 'user-1',
        place_id,
        note: null,
        created_at: new Date(),
    };
}

function makeService(
    items: PlaceListItem[],
    places: Place[],
    lists: { id: string; title: string }[] = [],
) {
    const listItemRepo = { find: jest.fn().mockResolvedValue(items) };
    const listRepo = { find: jest.fn().mockResolvedValue(lists) };
    const placeRepo = { find: jest.fn().mockResolvedValue(places) };
    const service = new RouteDiscoveryDeckService(
        {} as never,
        {} as never,
        placeRepo as never,
        new ConfigService(),
        {} as never,
        {} as never,
        {} as never,
        undefined,
        undefined,
        undefined,
        undefined,
        listItemRepo as never,
        listRepo as never,
    );
    return { service, listItemRepo, placeRepo };
}

const user = { id: 'user-1' } as User;

describe('Discovery deck — flagged places', () => {
    it('returns flagged places in selected countries, newest flag first, with list ids', async () => {
        const { service, listItemRepo } = makeService(
            [
                makeItem('demel', 'list-a'),
                makeItem('lam', 'list-a'),
                makeItem('demel', 'list-b'),
                makeItem('louvre', 'list-b'),
                makeItem('hotel', 'list-a'),
            ],
            [
                makePlace({ id: 'lam', country_code: 'HU', city: 'Budapeşte' }),
                makePlace({
                    id: 'demel',
                    default_name: 'Demel',
                    name_translations: { tr: 'Café Demel' },
                }),
                makePlace({ id: 'louvre', country_code: 'FR' }),
                makePlace({
                    id: 'hotel',
                    ui_category: UiCategory.ACCOMMODATION,
                }),
            ],
            [
                { id: 'list-a', title: 'Kafe Listesi' },
                { id: 'list-b', title: 'Müze Listesi' },
                { id: 'list-c', title: 'Boş Liste' },
            ],
        );

        const result = await service.getFlaggedPlacesForDeck(user, {
            countries: 'at, hu',
            lang: 'tr',
        });

        expect(listItemRepo.find).toHaveBeenCalledWith({
            where: { user_id: 'user-1' },
            order: { created_at: 'DESC' },
        });
        expect(result.count).toBe(2);
        expect(result.items.map((i) => i.id)).toEqual(['demel', 'lam']);
        expect(result.items[0]).toMatchObject({
            name: 'Café Demel',
            is_flagged: true,
            flagged_in_list_ids: ['list-a', 'list-b'],
            flagged_in_lists: [
                { id: 'list-a', title: 'Kafe Listesi' },
                { id: 'list-b', title: 'Müze Listesi' },
            ],
        });
        expect(result.lists).toEqual([
            { id: 'list-a', title: 'Kafe Listesi', item_count: 2 },
            { id: 'list-b', title: 'Müze Listesi', item_count: 1 },
            { id: 'list-c', title: 'Boş Liste', item_count: 0 },
        ]);
    });

    it('returns all countries when none are selected and skips inactive places', async () => {
        const { service } = makeService(
            [makeItem('a', 'l'), makeItem('b', 'l')],
            [
                makePlace({ id: 'a', country_code: 'FR' }),
                makePlace({ id: 'b', status: PlaceStatus.CLOSED_PERMANENTLY }),
            ],
        );
        const result = await service.getFlaggedPlacesForDeck(user, {});
        expect(result.items.map((i) => i.id)).toEqual(['a']);
    });

    it('tags deck items with their deck categories from Google types', async () => {
        const { service } = makeService(
            [makeItem('cafe', 'l')],
            [
                makePlace({
                    id: 'cafe',
                    google_types: ['cafe', 'art_museum'],
                }),
            ],
        );
        const result = await service.getFlaggedPlacesForDeck(user, {});
        expect(result.items[0].deck_categories).toEqual([
            'MUSEUM_ART',
            'CAFE_PASTRY',
        ]);
    });

    it('returns an empty list without querying places when nothing is flagged', async () => {
        const { service, placeRepo } = makeService([], []);
        const result = await service.getFlaggedPlacesForDeck(user, {
            countries: 'AT',
        });
        expect(result).toEqual({
            mode: 'PLACES',
            items: [],
            count: 0,
            lists: [],
        });
        expect(placeRepo.find).not.toHaveBeenCalled();
    });
});
