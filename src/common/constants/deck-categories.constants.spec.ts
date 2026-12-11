import {
    DeckCategory,
    matchesDeckCategories,
    parseDeckCategories,
} from './deck-categories.constants';

describe('deck-categories.constants', () => {
    it('parses comma separated categories case-insensitively, dropping unknowns and duplicates', () => {
        expect(
            parseDeckCategories(' cafe_pastry,HISTORIC,foo,HISTORIC '),
        ).toEqual([DeckCategory.CAFE_PASTRY, DeckCategory.HISTORIC]);
        expect(parseDeckCategories('')).toEqual([]);
        expect(parseDeckCategories(undefined)).toEqual([]);
    });

    it('matches places by exact google types and dynamic suffixes', () => {
        expect(
            matchesDeckCategories(
                ['art_museum', 'point_of_interest'],
                [DeckCategory.MUSEUM_ART],
            ),
        ).toBe(true);
        expect(
            matchesDeckCategories(
                ['turkish_restaurant'],
                [DeckCategory.RESTAURANT],
            ),
        ).toBe(true);
        expect(
            matchesDeckCategories(
                ['mosque', 'tourist_attraction'],
                [DeckCategory.HISTORIC],
            ),
        ).toBe(true);
        expect(
            matchesDeckCategories(
                ['coffee_shop'],
                [DeckCategory.RESTAURANT, DeckCategory.NIGHTLIFE],
            ),
        ).toBe(false);
        expect(matchesDeckCategories(['coffee_shop'], [])).toBe(true);
        expect(matchesDeckCategories(null, [DeckCategory.SCENIC])).toBe(false);
    });

    it('covers every category with at least one type', () => {
        for (const category of Object.values(DeckCategory)) {
            expect(parseDeckCategories(category)).toEqual([category]);
        }
    });
});
