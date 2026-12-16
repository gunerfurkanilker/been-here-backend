import { DeckCategory, parseDeckCategories } from './deck-categories.constants';

describe('deck-categories.constants', () => {
    it('parses comma separated categories case-insensitively, dropping unknowns and duplicates', () => {
        expect(
            parseDeckCategories(' cafe_pastry,HISTORIC,foo,HISTORIC '),
        ).toEqual([DeckCategory.CAFE_PASTRY, DeckCategory.HISTORIC]);
        expect(parseDeckCategories('')).toEqual([]);
        expect(parseDeckCategories(undefined)).toEqual([]);
    });
});
