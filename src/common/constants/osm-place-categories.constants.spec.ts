import { DeckCategory } from './deck-categories.constants';
import {
    buildOsmiumTagFilterExpressions,
    classifyOsmPlace,
} from './osm-place-categories.constants';

describe('osm-place-categories.constants', () => {
    it('maps a notable cafe to CAFE_PASTRY / FOOD', () => {
        expect(
            classifyOsmPlace({ amenity: 'cafe', name: 'Kafe', wikidata: 'Q1' }),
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
            classifyOsmPlace({
                historic: 'monument',
                name: 'Anıt',
                wikidata: 'Q2',
            })?.category_label,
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
                wikipedia: 'tr:X',
            })?.category_label,
        ).toBe('Kebapçı');
        expect(
            classifyOsmPlace({
                amenity: 'restaurant',
                name: 'Y',
                heritage: '2',
            })?.category_label,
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

    it('keeps only places worth discovering (curation)', () => {
        // Güçlü türler işaretsiz de alınır.
        expect(
            classifyOsmPlace({ tourism: 'museum', name: 'Müze' }),
        ).not.toBeNull();
        expect(
            classifyOsmPlace({ natural: 'beach', name: 'Plaj' }),
        ).not.toBeNull();
        // İşaretsiz restoran, kafe, bar, anıt, zirve, kaynak alınmaz.
        for (const tags of [
            { amenity: 'restaurant', name: 'Lokanta' },
            { amenity: 'cafe', name: 'Kafe' },
            { amenity: 'bar', name: 'Bar' },
            { historic: 'memorial', name: 'Şehitlik' },
            { natural: 'peak', name: 'Tepe' },
            { natural: 'spring', name: 'Çeşme' },
        ]) {
            expect(classifyOsmPlace(tags)).toBeNull();
        }
        // Fast food, fırın, kahveci, hediyelik, kitapçı, AVM hiç alınmaz.
        for (const tags of [
            { amenity: 'fast_food', name: 'Dürümcü', wikidata: 'Q3' },
            { shop: 'bakery', name: 'Fırın', wikidata: 'Q4' },
            { shop: 'mall', name: 'AVM', wikidata: 'Q5' },
            { shop: 'books', name: 'Kitapçı', wikidata: 'Q6' },
        ]) {
            expect(classifyOsmPlace(tags)).toBeNull();
        }
    });

    it('keeps parks only when notable or larger than 5 ha', () => {
        const park = { leisure: 'park', name: 'Semt Parkı' };
        expect(classifyOsmPlace(park)).toBeNull();
        expect(classifyOsmPlace(park, { areaM2: 10_000 })).toBeNull();
        expect(classifyOsmPlace(park, { areaM2: 60_000 })?.category_label).toBe(
            'Park',
        );
        expect(classifyOsmPlace({ ...park, wikidata: 'Q7' })).not.toBeNull();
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
