import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public } from '../../common/decorators';
import { User } from '../users/entities/user.entity';
import {
    DeckTravelersQueryDto,
    DiscoveryDeckFlaggedQueryDto,
    DiscoveryDeckQueryDto,
    SwipeRouteDto,
} from './dto/routes.dto';
import { RouteDiscoveryDeckService } from './services/route-discovery-deck.service';

@ApiTags('Routes')
@Controller('routes')
export class RouteDiscoveryController {
    constructor(
        private readonly discoveryDeckService: RouteDiscoveryDeckService,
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

    @ApiBearerAuth('bearer')
    @Get('discovery-deck/flagged')
    @ApiOperation({
        summary:
            'Keşif Destesi Keşif Listelerin: seçili ülkelerdeki kaydedilmiş (flaglenmiş) mekanlar',
        description:
            'Kullanıcının kişisel listelerine (Flag / Kaydedilenler) eklediği mekanları, destede seçili ülkelerle sınırlı olarak deste kart formatında döner. En son kaydedilen önce gelir; her öğe flagged_in_lists (id, title) taşır. lists: kullanıcının tüm listeleri ve kapsam içi mekan sayıları (liste hapları için).',
    })
    getFlaggedPlacesForDeck(
        @CurrentUser() user: User,
        @Query() query: DiscoveryDeckFlaggedQueryDto,
    ) {
        return this.discoveryDeckService.getFlaggedPlacesForDeck(user, query);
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
}
