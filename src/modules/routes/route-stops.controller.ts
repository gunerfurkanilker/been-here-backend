import {
    Body,
    Controller,
    Delete,
    Param,
    Patch,
    Post,
    Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import { User } from '../users/entities/user.entity';
import {
    CreateRouteStayInputDto,
    CreateRouteStopInputDto,
    SyncRouteDayPlanDto,
    UpdateRouteStopDto,
} from './dto/routes.dto';
import { RouteStopsService } from './services/route-stops.service';

@ApiTags('Routes')
@Controller('routes')
export class RouteStopsController {
    constructor(private readonly routeStopsService: RouteStopsService) {}

    @ApiBearerAuth('bearer')
    @Put(':id/day-plan')
    @ApiOperation({
        summary:
            'Rotanın Günlük / Esnek gün planını (days + unassigned_stops) tek seferde atomik olarak senkronize et',
        description:
            'DAILY modda farklı günlere aynı mekan atanabilir ve atanmamış mekanlar havuzda (day_number = null) korunur. FLEXIBLE modda tüm mekanlar tekil olarak day_number = null biçiminde saklanır; eski yorum/puan/medya bilgileri korunur.',
    })
    syncRouteDayPlan(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
        @Body() dto: SyncRouteDayPlanDto,
    ) {
        return this.routeStopsService.syncRouteDayPlan(user, routeId, dto);
    }

    @ApiBearerAuth('bearer')
    @Post(':id/stops')
    @ApiOperation({
        summary: 'Rotaya yeni mekan durağı (RouteStop) ekle',
    })
    addStop(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
        @Body() dto: CreateRouteStopInputDto,
    ) {
        return this.routeStopsService.addStopToRoute(user, routeId, dto);
    }

    @ApiBearerAuth('bearer')
    @Patch(':id/stops/:stopId')
    @ApiOperation({
        summary:
            'Rotadaki mevcut bir durağı (sıra, gün, puan, yorum, medya) düzenle (Kota denetimli)',
    })
    updateStop(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
        @Param('stopId') stopId: string,
        @Body() dto: UpdateRouteStopDto,
    ) {
        return this.routeStopsService.updateRouteStop(
            user,
            routeId,
            stopId,
            dto,
        );
    }

    @ApiBearerAuth('bearer')
    @Delete(':id/stops/:stopId')
    @ApiOperation({
        summary:
            'Rotadaki mevcut bir durağı sil ve kalan durakların sırasını (order_index) yeniden düzenle',
    })
    removeStop(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
        @Param('stopId') stopId: string,
    ) {
        return this.routeStopsService.removeRouteStop(user, routeId, stopId);
    }

    @ApiBearerAuth('bearer')
    @Post(':id/stays')
    @ApiOperation({
        summary:
            'Rotaya esnek konaklama (RouteStay - Tam Konum veya Gizlilik Dostu Jenerik Tip) ekle',
    })
    addStay(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
        @Body() dto: CreateRouteStayInputDto,
    ) {
        return this.routeStopsService.addStayToRoute(user, routeId, dto);
    }
}
