import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public } from '../../common/decorators';
import { User } from '../users/entities/user.entity';
import {
    DeckTravelersQueryDto,
    DiscoveryDeckQueryDto,
    DismissPlaceInRouteDto,
    RestoreDismissedPlaceDto,
    SwipeRouteDto,
} from './dto/routes.dto';
import { RouteDiscoveryDeckService } from './services/route-discovery-deck.service';
import { RouteStopsService } from './services/route-stops.service';

@ApiTags('Routes')
@Controller('routes')
export class RouteDiscoveryController {
    constructor(
        private readonly discoveryDeckService: RouteDiscoveryDeckService,
        private readonly routeStopsService: RouteStopsService,
    ) {}

    @Public()
    @Get('discovery-deck')
    @ApiOperation({
        summary: 'Keşif Destesi (Swipe & Pick / Discovery Deck) (Public)',
        description:
            'Kayıtsız ziyaretçiler dahil herkes için bölge, kategori, vibe, bütçe ve Elit Gezgin filtreli kart destesi döner. Trust Score < 50 olan içerikleri otomatik filtreler.',
    })
    getDiscoveryDeck(
        @Query() query: DiscoveryDeckQueryDto,
        @CurrentUser() user?: User | null,
    ) {
        return this.discoveryDeckService.getDiscoveryDeck(query, user);
    }

    @Public()
    @Get('deck-travelers')
    @ApiOperation({
        summary:
            'Swipe & Pick Mekan Destesi için yerel veya global gezginleri listele (Public)',
        description:
            'Trust Score >= 50 olan güvenilir gezginleri yerel ülke filtresi (LOCAL) veya global kaşif önceliği (GLOBAL) ile yayınlanmış rota sayılarıyla birlikte döner.',
    })
    getDeckTravelers(@Query() query: DeckTravelersQueryDto) {
        return this.discoveryDeckService.getDeckTravelers(query);
    }

    @ApiBearerAuth('bearer')
    @Post(':id/swipe')
    @ApiOperation({
        summary:
            'Keşif Destesinde rotayı sağa (RIGHT) veya sola (LEFT) kaydırma etkileşimini kaydet',
        description:
            'Sağa/sola kaydırma sayaçlarını günceller ve rota sahibinin görünmez Trust Score değerini yeniden hesaplar.',
    })
    swipeRoute(@Param('id') routeId: string, @Body() dto: SwipeRouteDto) {
        return this.discoveryDeckService.recordSwipe(routeId, dto);
    }

    @ApiBearerAuth('bearer')
    @Post(':id/dismissed-places')
    @ApiOperation({
        summary:
            'Rota oluşturma esnasında sola kaydırılan (pas geçilen) mekanı rotaya kaydet',
        description:
            'A gezgininin rotasında sola kaydırılan mekanın B gezgininin rotasında tekrar gösterilmemesini sağlar ve kullanıcının sonradan fikrini değiştirip rotaya ekleyebilmesi için pas geçilenler listesinde tutar.',
    })
    dismissPlaceInRoute(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
        @Body() dto: DismissPlaceInRouteDto,
    ) {
        return this.routeStopsService.dismissPlaceInRoute(user, routeId, dto);
    }

    @ApiBearerAuth('bearer')
    @Get(':id/dismissed-places')
    @ApiOperation({
        summary:
            'Bu rota oluşturulurken sola kaydırılan (pas geçilen) mekanları listele',
    })
    getDismissedPlaces(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
    ) {
        return this.routeStopsService.getDismissedPlaces(user, routeId);
    }

    @ApiBearerAuth('bearer')
    @Post(':id/dismissed-places/:placeId/restore')
    @ApiOperation({
        summary:
            'Sola kaydırılan (pas geçilen) bir mekanla ilgili fikrini değiştirip rotaya durak (RouteStop) olarak ekle',
    })
    restoreDismissedPlace(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
        @Param('placeId') placeId: string,
        @Body() dto: RestoreDismissedPlaceDto,
    ) {
        return this.routeStopsService.restoreDismissedPlaceToRoute(
            user,
            routeId,
            placeId,
            dto,
        );
    }
}
