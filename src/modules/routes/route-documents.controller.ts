import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import { User } from '../users/entities/user.entity';
import { CreateRouteDocumentDto } from './dto/routes.dto';
import { RouteDocumentsService } from './services/route-documents.service';

@ApiTags('Routes')
@Controller('routes')
export class RouteDocumentsController {
    constructor(
        private readonly routeDocumentsService: RouteDocumentsService,
    ) {}

    @ApiBearerAuth('bearer')
    @Get(':id/documents')
    @ApiOperation({
        summary:
            'Rotaya bağlı kişiye özel seyahat evraklarını kısa ömürlü imzalı indirme URL’leriyle listele (Yalnızca Rota Sahibi)',
        description:
            'Uçak bileti, otel rezervasyonu, vize ve sigorta gibi kişiye özel evrakları yalnızca rota sahibine döner.',
    })
    getRouteDocuments(@CurrentUser() user: User, @Param('id') routeId: string) {
        return this.routeDocumentsService.getRouteDocuments(user, routeId);
    }

    @ApiBearerAuth('bearer')
    @Post(':id/documents')
    @ApiOperation({
        summary:
            'Rotaya kişiye özel seyahat evrakı kaydı ekle (Yalnızca Rota Sahibi)',
        description:
            'Presigned URL ile private R2 alanına yüklenen seyahat evrakının metadata kaydını yalnızca rota sahibine özel olarak oluşturur.',
    })
    addRouteDocument(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
        @Body() dto: CreateRouteDocumentDto,
    ) {
        return this.routeDocumentsService.addRouteDocument(user, routeId, dto);
    }

    @ApiBearerAuth('bearer')
    @Delete(':id/documents/:documentId')
    @ApiOperation({
        summary:
            'Rotaya bağlı kişiye özel bir seyahat evrakını sil (Yalnızca Rota Sahibi)',
    })
    removeRouteDocument(
        @CurrentUser() user: User,
        @Param('id') routeId: string,
        @Param('documentId') documentId: string,
    ) {
        return this.routeDocumentsService.removeRouteDocument(
            user,
            routeId,
            documentId,
        );
    }
}
