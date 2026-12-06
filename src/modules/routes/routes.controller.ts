import {
    Body,
    Controller,
    Delete,
    Get,
    Param,
    Patch,
    Post,
    Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
    CurrentUser,
    Public,
    RequireSubscription,
} from '../../common/decorators';
import { SubscriptionTier } from '../../common/enums';
import { User } from '../users/entities/user.entity';
import {
    BatchGeofenceSyncDto,
    CreateRouteDto,
    ForkRouteDto,
    MatchExifRequestDto,
    PublishRouteDto,
    UpdateRouteDto,
    UserRoutesFilterQueryDto,
} from './dto/routes.dto';
import { RoutesService } from './routes.service';
import { RouteEnrichmentService } from './services/route-enrichment.service';
import { RouteLifecycleService } from './services/route-lifecycle.service';
import { RouteLocationSyncService } from './services/route-location-sync.service';

@ApiTags('Routes')
@Controller('routes')
export class RoutesController {
    constructor(
        private readonly routesService: RoutesService,
        private readonly routeEnrichmentService: RouteEnrichmentService,
        private readonly routeLifecycleService: RouteLifecycleService,
        private readonly routeLocationSyncService: RouteLocationSyncService,
    ) {}

    @ApiBearerAuth('bearer')
    @Get('me')
    @ApiOperation({
        summary:
            'Kullanıcının kendi taslak (DRAFT), özel anı (PRIVATE_MEMORY) ve yayınlanmış (PUBLISHED) rotalarını ülke/şehir/tarih filtresiyle listele',
    })
    getMyRoutes(
        @CurrentUser() user: User,
        @Query() filter: UserRoutesFilterQueryDto,
    ) {
        return this.routesService.getUserRoutes(user.id, true, filter);
    }

    @ApiBearerAuth('bearer')
    @Get('memories/me')
    @ApiOperation({
        summary:
            'Kullanıcının anılaştırılmış rotalarını (PRIVATE_MEMORY + PUBLISHED) ülke/şehir/tarih filtresiyle ve kalan Private Anı kotasıyla getir',
    })
    getMyMemories(
        @CurrentUser() user: User,
        @Query() filter: UserRoutesFilterQueryDto,
    ) {
        return this.routesService.getMyMemoryRoutes(user, filter);
    }

    @Public()
    @Get('user/:userId')
    @ApiOperation({
        summary:
            'Belirli bir gezginin paylaştığı (PUBLISHED) rotaları ülke/şehir ve tarih filtresiyle getir (Public Profil)',
    })
    getUserPublicRoutes(
        @Param('userId') userId: string,
        @Query() filter: UserRoutesFilterQueryDto,
    ) {
        return this.routesService.getUserRoutes(userId, false, filter);
    }

    @ApiBearerAuth('bearer')
    @Post('match-exif')
    @ApiOperation({
        summary:
            'Cihaz içi (Client-Side) ayrıştırılan EXIF koordinatlarını PostGIS mekanlarıyla eşleştir',
        description:
            'Ayrı bir memories tablosu kullanmaz; fotoğrafların koordinatlarını PostGIS mekanlarıyla eşleştirerek rotaya (RouteStop) eklenecek mekan gruplarını döner.',
    })
    matchExif(@CurrentUser() user: User, @Body() dto: MatchExifRequestDto) {
        return this.routeLocationSyncService.matchExifCoordinates(user, dto);
    }

    @ApiBearerAuth('bearer')
    @RequireSubscription(SubscriptionTier.PREMIUM)
    @Post('batch-geofence-sync')
    @ApiOperation({
        summary:
            '[Sadece PREMIUM] Arka planda biriken Geofence ziyaretlerini doğrudan rotaya / anıya senkronize et',
        description:
            'Cihazda gün içinde biriken konum ziyaretlerini doğrudan hedef rotaya (veya yeni bir PRIVATE_MEMORY anı rotasına) GEO_VERIFIED durak (RouteStop) olarak ekler.',
    })
    batchGeofenceSync(
        @CurrentUser() user: User,
        @Body() dto: BatchGeofenceSyncDto,
    ) {
        return this.routeLocationSyncService.batchGeofenceSync(user, dto);
    }

    @Public()
    @Get(':id')
    @ApiOperation({
        summary:
            'Rota detayını, duraklarını ve esnek konaklama bilgilerini getir (Public)',
        description:
            'Kapanmış mekanları geçmiş rotalarda silmeden özel uyarı rozetiyle döner; fotoğraflı durakları işaretler. Kişiye özel seyahat evrakları yalnızca rota sahibine döner.',
    })
    getRouteById(@Param('id') id: string, @CurrentUser() user?: User | null) {
        return this.routeEnrichmentService.getRouteDetails(id, user);
    }

    @ApiBearerAuth('bearer')
    @Post()
    @ApiOperation({
        summary:
            'Yeni taslak (DRAFT) rota oluştur (Free üye sınırı: max 3 taslak)',
    })
    createDraftRoute(@CurrentUser() user: User, @Body() dto: CreateRouteDto) {
        return this.routesService.createDraftRoute(user, dto);
    }

    @ApiBearerAuth('bearer')
    @Patch(':id')
    @ApiOperation({
        summary:
            'Mevcut bir rotanın başlık, tarih ve bütçe bilgilerini düzenle (Taslak kotası denetimli)',
    })
    updateRoute(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
        @Body() dto: UpdateRouteDto,
    ) {
        return this.routesService.updateRoute(user, routeId, dto);
    }

    @ApiBearerAuth('bearer')
    @Delete(':id')
    @ApiOperation({
        summary:
            'Kullanıcının kendi rotasını ve bağlı durak/konaklama/soru/evrak kayıtlarını sil',
    })
    deleteRoute(@CurrentUser() user: User, @Param('id') routeId: string) {
        return this.routesService.deleteRoute(user, routeId);
    }

    @ApiBearerAuth('bearer')
    @Post(':id/unpublish')
    @ApiOperation({
        summary:
            'Yayınlanmış (PUBLISHED) bir rotayı düzenlemek üzere tekrar DRAFT statüsüne çek (3 + 1 Ek Kontenjan)',
        description:
            'Kullanıcının mevcut 3 normal taslağını ezmez; yayınlanmış rotadan taslağa çekilen rotalar için tanımlanan +1 ek kontenjanı kullanır.',
    })
    unpublishRouteToDraft(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
    ) {
        return this.routeLifecycleService.unpublishRouteToDraft(user, routeId);
    }

    @ApiBearerAuth('bearer')
    @Post(':id/publish')
    @ApiOperation({
        summary:
            'Rotayı Toplulukla Paylaş (PUBLIC - Sınırsız Kota + Smart Expense & Feedback Kontrolü)',
        description:
            'Durak puanlamalarını ve tahmini toplam/kategorik bütçeyi doğrulayarak rotayı PUBLISHED durumuna geçirir (hem toplulukta hem kullanıcının anılarında yer alır) ve gamification puanlarını tetikler.',
    })
    publishRoute(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
        @Body() dto: PublishRouteDto,
    ) {
        return this.routeLifecycleService.publishRoute(user, routeId, dto);
    }

    @ApiBearerAuth('bearer')
    @Post(':id/save-as-memory')
    @ApiOperation({
        summary:
            'Rotayı Kişiye Özel Anı Olarak Sakla (PRIVATE_MEMORY - Free Üye Toplam Maks. 5 Adet)',
        description:
            'GitHub Private Repo mantığıyla rotayı toplulukla paylaşmadan (puan/bütçe şartı olmadan) kullanıcının özel anı defterine kaydeder. Free üyeler toplam 5 özel anı saklayabilir.',
    })
    saveAsPrivateMemory(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
    ) {
        return this.routeLifecycleService.saveRouteAsPrivateMemory(
            user,
            routeId,
        );
    }

    @ApiBearerAuth('bearer')
    @Post(':id/fork')
    @ApiOperation({
        summary:
            'Başka bir gezginin rotasındaki durakları sağa kaydırarak (Swipe Right) kendi rotana ekle (Fork Stops)',
        description:
            'Komple yeni bir rota oluşturmaz; kaynak rotadan sağa kaydırılarak seçilen durakları (selected_stop_ids) kullanıcının kendi mevcut taslak rotasına (target_route_id) ekler. 20 durak sınırı aşılırsa Premium uyarısı döner.',
    })
    forkRoute(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
        @Body() dto: ForkRouteDto,
    ) {
        return this.routeLifecycleService.forkRoute(user, routeId, dto);
    }
}
