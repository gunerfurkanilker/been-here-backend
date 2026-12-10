import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public } from '../../common/decorators';
import { User } from '../users/entities/user.entity';
import {
    AddPlaceVibesDto,
    AddPlaceWarningsDto,
    FetchGooglePlacesDto,
    NearbyPlacesQueryDto,
    PlaceRelatedRoutesQueryDto,
    PlacesFeedQueryDto,
    SearchPlacesQueryDto,
} from './dto/places.dto';
import { Place } from './entities/place.entity';
import { PlacesService } from './places.service';
import { PlaceAiOverviewService } from './services/place-ai-overview.service';
import { PlaceGoogleSyncService } from './services/place-google-sync.service';
import { PlaceRelationsService } from './services/place-relations.service';

@ApiTags('Places')
@Controller('places')
export class PlacesController {
    constructor(
        private readonly placesService: PlacesService,
        private readonly placeRelationsService: PlaceRelationsService,
        private readonly placeAiOverviewService: PlaceAiOverviewService,
        private readonly placeGoogleSyncService: PlaceGoogleSyncService,
    ) {}

    @Public()
    @Get('feed')
    @ApiOperation({
        summary:
            'Arama Ekranı İlk Açılış Mekan Vitrini (Tercih Öncelikli + Rastgele Infinite Scroll)',
        description:
            'Kullanıcı arama ekranını açtığında (henüz arama yapmadan önce) alt alta (%80-%20 görünürlükle) sonsuz kaydırma (Infinite Scroll) şeklinde mekanları döner. Kullanıcının daha önce rotalarına eklediği veya flaglediği mekan türlerini önceliklendirir.',
    })
    getPlacesFeed(
        @Query() query: PlacesFeedQueryDto,
        @CurrentUser() user?: User | null,
    ) {
        return this.placesService.getPersonalizedPlacesFeed(query, user);
    }

    @Public()
    @Get('search')
    @ApiOperation({
        summary:
            'DB-First Mekan Arama ("1 - Yakınımdaki Konumları Göster" [NEARBY] veya "2 - Konum Bağımsız Genel Arama" [GLOBAL])',
        description:
            'Önce yerel PostgreSQL/PostGIS veritabanında ($0 maliyetle) arama yapar. Sonuçlarla birlikte kullanıcının sahibinden.com tarzı flag durumunu ve 3+ karakter girildiyse "Aradığınız mekanı bulamadınız mı? Google Haritalar\'da Ara" tetikleyicisini döner.',
    })
    searchPlaces(
        @Query() query: SearchPlacesQueryDto,
        @CurrentUser() user?: User | null,
    ) {
        return this.placesService.searchPlaces(query, user);
    }

    @Public()
    @Get(':id/ai-overview')
    @ApiOperation({
        summary:
            'Mekan için Gemini AI Bakışı (Önbellekli & Google Search Grounding destekli) (Public)',
        description:
            'Seçilen mekan için istenen dilde (varsayılan tr) kısa özet, öne çıkan başlıklar ve web kaynaklarını döner. İlk üretim sonrasında PostgreSQL JSONB üzerinde önbelleklenir.',
    })
    getPlaceAiOverview(@Param('id') id: string, @Query('lang') lang?: string) {
        return this.placeAiOverviewService.getPlaceAiOverview(id, lang);
    }

    @Public()
    @Get(':id/gallery')
    @ApiOperation({
        summary:
            'Mekan kapak galerisi (en az 3 fotoğraf, gerekirse tamamlanır)',
        description:
            "Mekanın fotoğrafları 3'ten azsa raw_google_payload.photos içindeki ek fotoğrafları Google'dan çözüp kaydeder ve photo_urls + media_gallery döner. Ek fotoğraf yoksa Google'a istek atılmaz.",
    })
    getPlaceGallery(@Param('id') id: string) {
        return this.placeGoogleSyncService.ensurePlaceGallery(id);
    }

    @Public()
    @Get(':id')
    @ApiOperation({
        summary:
            'Mekan detayını getir ve 30 günü geçmişse arka planda Lazy Refresh tetikle (Public)',
        description:
            'Mekan verisini anında döner. Eğer last_synced_at > 30 gün ise BullMQ kuyruğuna sessizce yenileme işi bırakır.',
    })
    getPlaceById(@Param('id') id: string): Promise<Place> {
        return this.placesService.findById(id, true);
    }

    @Public()
    @Get(':id/routes')
    @ApiOperation({
        summary:
            'Mekanın İlintili Olduğu Rotalar (Mekan Kartındaki Sekme / Çekmece)',
        description:
            'Seçili mekanın durak (RouteStop) olarak yer aldığı yayınlanmış (PUBLISHED) rotaları listeler.',
    })
    getPlaceRelatedRoutes(
        @Param('id') id: string,
        @Query() query: PlaceRelatedRoutesQueryDto,
    ) {
        return this.placeRelationsService.getPlaceRelatedRoutes(id, query);
    }

    @Public()
    @Get(':id/nearby')
    @ApiOperation({
        summary:
            'Yakındaki Benzer Noktalar (Contextual Nearby Discovery) (Public)',
        description:
            'Seçili mekanın koordinatını merkez alarak 2-5 km yarıçapta aynı UI kategorisindeki popüler mekanları listeler.',
    })
    getNearbyPlaces(
        @Param('id') id: string,
        @Query() query: NearbyPlacesQueryDto,
    ) {
        return this.placesService.findNearbyContextual(id, query);
    }

    @ApiBearerAuth('bearer')
    @Post('fetch-google')
    @ApiOperation({
        summary:
            'Kullanıcı Tetiklemeli Google Places API Arama ve Çoklu Dil JSONB Upsert',
        description:
            'Kullanıcı "Google Maps ile daha fazla gör" butonuna bastığında çalışır. Aynı google_place_id varsa yeni dil çevirisini JSONB içine ekler, yoksa yeni mekan oluşturur.',
    })
    fetchFromGoogle(@Body() dto: FetchGooglePlacesDto): Promise<Place[]> {
        return this.placeGoogleSyncService.fetchAndUpsertFromGoogle(dto);
    }

    @ApiBearerAuth('bearer')
    @Post(':id/vibes')
    @ApiOperation({
        summary: 'Mekana topluluk Vibe / Atmosfer etiketi ekle ve oyla',
        description:
            '"Gün Batımı", "Sessiz", "Evcil Hayvan Dostu" gibi topluluk etiketlerinin oy sayısını artırır.',
    })
    addCommunityVibes(
        @Param('id') id: string,
        @Body() dto: AddPlaceVibesDto,
    ): Promise<Place> {
        return this.placesService.addCommunityVibes(id, dto);
    }

    @ApiBearerAuth('bearer')
    @Post(':id/warnings')
    @ApiOperation({
        summary:
            'Mekana topluluk Saha Uyarısı (Yüksek UV, Dik Tırmanış, Yabani Yaşam vb.) ekle ve oyla',
        description:
            'Gezginlerin diğer ziyaretçileri uyarmak için seçtiği saha uyarılarının (community_warnings) oy sayısını artırır.',
    })
    addCommunityWarnings(
        @Param('id') id: string,
        @Body() dto: AddPlaceWarningsDto,
    ): Promise<Place> {
        return this.placesService.addCommunityWarnings(id, dto);
    }
}
