import { DeckCategory } from './deck-categories.constants';
import {
    buildOsmiumTagFilterExpressions,
    classifyOsmPlace,
} from './osm-place-categories.constants';

describe('osm-place-categories.constants', () => {
    it('maps a named cafe to CAFE_PASTRY / FOOD', () => {
        expect(
            classifyOsmPlace({ amenity: 'cafe', name: 'Deniz Kafe' }),
        ).toEqual({
            deck_categories: [DeckCategory.CAFE_PASTRY],
            ui_category: 'FOOD',
            category_label: 'Kafe',
            estimated_duration_minutes: 45,
            primary_tag: 'amenity=cafe',
        });
    });

    it('skips nameless and private elements', () => {
        expect(classifyOsmPlace({ amenity: 'cafe' })).toBeNull();
        expect(
            classifyOsmPlace({
                leisure: 'garden',
                name: 'Bahçe',
                access: 'private',
            }),
        ).toBeNull();
    });

    it('takes only notable places of worship', () => {
        expect(
            classifyOsmPlace({
                amenity: 'place_of_worship',
                religion: 'muslim',
                name: 'Mahalle Camii',
            }),
        ).toBeNull();
        const notable = classifyOsmPlace({
            amenity: 'place_of_worship',
            religion: 'muslim',
            name: 'Hisar Camii',
            wikidata: 'Q1',
        });
        expect(notable?.category_label).toBe('Cami');
        expect(notable?.deck_categories).toEqual([DeckCategory.HISTORIC]);
    });

    it('drops plaque memorials but keeps monuments', () => {
        expect(
            classifyOsmPlace({
                historic: 'memorial',
                memorial: 'plaque',
                name: 'Plaket',
            }),
        ).toBeNull();
        expect(
            classifyOsmPlace({ historic: 'monument', name: 'Anıt' })
                ?.category_label,
        ).toBe('Anıt');
    });

    it('combines categories and adds HISTORIC for heritage buildings', () => {
        const result = classifyOsmPlace({
            tourism: 'museum',
            heritage: '2',
            name: 'Arkeoloji Müzesi',
        });
        expect(result?.deck_categories).toEqual([
            DeckCategory.MUSEUM_ART,
            DeckCategory.HISTORIC,
        ]);
        expect(result?.primary_tag).toBe('tourism=museum');
        expect(
            classifyOsmPlace({ heritage: '1', name: 'Eski Han' })
                ?.category_label,
        ).toBe('Tarihi Yapı');
    });

    it('labels restaurants by cuisine', () => {
        expect(
            classifyOsmPlace({
                amenity: 'restaurant',
                cuisine: 'kebab;turkish',
                name: 'X',
            })?.category_label,
        ).toBe('Kebapçı');
        expect(
            classifyOsmPlace({ amenity: 'restaurant', name: 'Y' })
                ?.category_label,
        ).toBe('Restoran');
    });

    it('does not import out-of-scope groups (lodging, health, shops)', () => {
        expect(classifyOsmPlace({ tourism: 'hotel', name: 'Otel' })).toBeNull();
        expect(
            classifyOsmPlace({ amenity: 'pharmacy', name: 'Eczane' }),
        ).toBeNull();
        expect(
            classifyOsmPlace({ shop: 'supermarket', name: 'Market' }),
        ).toBeNull();
    });

    it('builds osmium filter expressions grouped by key', () => {
        const expressions = buildOsmiumTagFilterExpressions();
        expect(expressions).toContain('nwr/heritage');
        const tourism = expressions.find((e) => e.startsWith('nwr/tourism='));
        expect(tourism).toContain('museum');
        expect(tourism).not.toContain('hotel');
    });
});
