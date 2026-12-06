import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import { User } from '../users/entities/user.entity';
import { AddPlaceToListDto, CreatePlaceListDto } from './dto/places.dto';
import { PlaceListItem } from './entities/place-list-item.entity';
import { PlaceList } from './entities/place-list.entity';
import { PlaceListsService } from './services/place-lists.service';

@ApiTags('Places')
@Controller('places/lists')
export class PlaceListsController {
    constructor(private readonly placeListsService: PlaceListsService) {}

    @ApiBearerAuth('bearer')
    @Get('me')
    @ApiOperation({
        summary:
            'Kullanıcının kişisel mekan listelerini (Flag / Kaydedilenler) ve kota durumunu getir',
        description:
            'Üye olmayan ziyaretçiler erişemez. Free üyeler en fazla 3 liste (liste başı 10 mekan), Premium üyeler sınırsız liste oluşturabilir.',
    })
    getMyPlaceLists(@CurrentUser() user: User) {
        return this.placeListsService.getMyPlaceLists(user);
    }

    @ApiBearerAuth('bearer')
    @Post()
    @ApiOperation({
        summary:
            'Yeni kişisel mekan listesi oluştur (Varsayılan öneri: "Favori Liste 1", "Favori Liste 2"...)',
        description:
            'title boş bırakılırsa otomatik olarak sıradaki "Favori Liste X" adını alır. Free üye için maksimum 3 liste kotası uygulanır.',
    })
    createPlaceList(
        @CurrentUser() user: User,
        @Body() dto: CreatePlaceListDto,
    ): Promise<PlaceList> {
        return this.placeListsService.createPlaceList(user, dto);
    }

    @ApiBearerAuth('bearer')
    @Get(':listId')
    @ApiOperation({
        summary:
            'Belirli bir mekan listesinin içindeki mekanları ve uyarılarını getir',
    })
    getPlaceListDetails(
        @CurrentUser() user: User,
        @Param('listId') listId: string,
    ) {
        return this.placeListsService.getPlaceListDetails(user, listId);
    }

    @ApiBearerAuth('bearer')
    @Post(':listId/items')
    @ApiOperation({
        summary:
            'Seçili listeye mekan ekle / flagle (Free üye kotası: Liste başına maks. 10 mekan)',
    })
    addPlaceToList(
        @CurrentUser() user: User,
        @Param('listId') listId: string,
        @Body() dto: AddPlaceToListDto,
    ): Promise<PlaceListItem> {
        return this.placeListsService.addPlaceToList(user, listId, dto);
    }

    @ApiBearerAuth('bearer')
    @Delete(':listId/items/:placeId')
    @ApiOperation({
        summary: 'Listeden mekanı çıkar (Unflag)',
    })
    removePlaceFromList(
        @CurrentUser() user: User,
        @Param('listId') listId: string,
        @Param('placeId') placeId: string,
    ) {
        return this.placeListsService.removePlaceFromList(
            user,
            listId,
            placeId,
        );
    }

    @ApiBearerAuth('bearer')
    @Delete(':listId')
    @ApiOperation({
        summary: 'Kişisel mekan listesini tamamen sil',
    })
    deletePlaceList(
        @CurrentUser() user: User,
        @Param('listId') listId: string,
    ) {
        return this.placeListsService.deletePlaceList(user, listId);
    }
}
