import { DeckCategory } from './deck-categories.constants';
import {
    buildOsmiumTagFilterExpressions,
    classifyOsmPlace,
} from './osm-place-categories.constants';

describe('osm-place-categories.constants', () => {
    it('maps a cafe with a Wikidata item to CAFE_PASTRY / FOOD', () => {
        expect(
            classifyOsmPlace({ amenity: 'cafe', name: 'Kafe', wikidata: 'Q1' }),
        ).toEqual({
            deck_categories: [DeckCategory.CAFE_PASTRY],
            ui_category: 'FOOD',
            category_label: 'Kafe',
            estimated_duration_minutes: 45,
            primary_tag: 'amenity=cafe',
            wikidata_id: 'Q1',
            min_sitelinks: 2,
        });
    });

    it('requires a valid Wikidata item, a name and public access', () => {
        expect(
            classifyOsmPlace({ tourism: 'museum', name: 'Müze' }),
        ).toBeNull();
        expect(
            classifyOsmPlace({
                tourism: 'museum',
                name: 'Müze',
                wikidata: 'x',
            }),
        ).toBeNull();
        expect(
            classifyOsmPlace({ tourism: 'museum', wikidata: 'Q1' }),
        ).toBeNull();
        expect(
            classifyOsmPlace({
                leisure: 'garden',
                name: 'Bahçe',
                access: 'private',
                wikidata: 'Q1',
            }),
        ).toBeNull();
    });

    it('sets per-type sitelink thresholds', () => {
        const min = (tags: Record<string, string>) =>
            classifyOsmPlace({ name: 'X', wikidata: 'Q1', ...tags })
                ?.min_sitelinks;
        expect(min({ tourism: 'museum' })).toBe(1);
        expect(min({ historic: 'archaeological_site' })).toBe(1);
        expect(min({ natural: 'beach' })).toBe(2);
        expect(min({ amenity: 'restaurant' })).toBe(2);
        expect(min({ amenity: 'place_of_worship', religion: 'muslim' })).toBe(
            3,
        );
        expect(min({ leisure: 'park' })).toBe(3);
        // Birden fazla kural eşleşirse en düşük eşik geçerli
        expect(min({ tourism: 'museum', amenity: 'place_of_worship' })).toBe(1);
    });

    it('drops plaque memorials and out-of-scope types even with Wikidata', () => {
        for (const tags of [
            { historic: 'memorial', memorial: 'plaque' },
            { tourism: 'hotel' },
            { amenity: 'fast_food' },
            { shop: 'bakery' },
            { shop: 'mall' },
            { shop: 'books' },
        ]) {
            expect(
                classifyOsmPlace({ name: 'X', wikidata: 'Q1', ...tags }),
            ).toBeNull();
        }
    });

    it('combines categories and adds HISTORIC for heritage buildings', () => {
        const result = classifyOsmPlace({
            tourism: 'museum',
            heritage: '2',
            name: 'Arkeoloji Müzesi',
            wikidata: 'Q2',
        });
        expect(result?.deck_categories).toEqual([
            DeckCategory.MUSEUM_ART,
            DeckCategory.HISTORIC,
        ]);
        expect(result?.primary_tag).toBe('tourism=museum');
        expect(
            classifyOsmPlace({
                heritage: '1',
                name: 'Eski Han',
                wikidata: 'Q3',
            })?.category_label,
        ).toBe('Tarihi Yapı');
    });

    it('labels restaurants by cuisine and worship places by religion', () => {
        const label = (tags: Record<string, string>) =>
            classifyOsmPlace({ name: 'X', wikidata: 'Q1', ...tags })
                ?.category_label;
        expect(label({ amenity: 'restaurant', cuisine: 'kebab;turkish' })).toBe(
            'Kebapçı',
        );
        expect(label({ amenity: 'restaurant' })).toBe('Restoran');
        expect(label({ amenity: 'place_of_worship', religion: 'muslim' })).toBe(
            'Cami',
        );
    });

    it('builds osmium filter expressions grouped by key', () => {
        const expressions = buildOsmiumTagFilterExpressions();
        expect(expressions).toContain('nwr/heritage');
        const tourism = expressions.find((e) => e.startsWith('nwr/tourism='));
        expect(tourism).toContain('museum');
        expect(tourism).not.toContain('hotel');
        expect(expressions.join(' ')).not.toContain('fast_food');
    });
});
