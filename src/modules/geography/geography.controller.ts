import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators';
import {
    GeographyTreeQueryDto,
    ListCitiesQueryDto,
    ListContinentsQueryDto,
    ListCountriesQueryDto,
    ListDistrictsQueryDto,
    ListRegionsQueryDto,
    SearchGeographyQueryDto,
} from './dto/geography.dto';
import { GeographyService } from './geography.service';

@ApiTags('Geography')
@Controller('geography')
export class GeographyController {
    constructor(private readonly geographyService: GeographyService) {}

    @Public()
    @Get('tree')
    @ApiOperation({
        summary:
            'Kıta / Alt Bölge / Ülke / Şehir hiyerarşisini mekan ve rota sayılarıyla getir (Public)',
        description:
            'Çoklu dil (name_translations) desteğiyle Global seçeneğini, kıtaları, alt bölgeleri (örn. Balkanlar), ülkeleri, şehirleri (dinamik keşfedilen şehirler dahil) ve popüler önerileri döner.',
    })
    getGeographyTree(@Query() query: GeographyTreeQueryDto) {
        return this.geographyService.getGeographyTree(query);
    }

    @Public()
    @Get('search')
    @ApiOperation({
        summary:
            'Kıta, alt bölge, ülke ve şehirler üzerinde çoklu dil araması yap (Public)',
        description:
            'Örn. "Balkanlar", "Balkans", "Rome", "Roma" gibi hem Türkçe hem İngilizce terimleri tek seferde eşleştirir.',
    })
    searchGeography(@Query() query: SearchGeographyQueryDto) {
        return this.geographyService.searchGeography(query);
    }

    @Public()
    @Get('continents')
    @ApiOperation({
        summary:
            'Tüm aktif kıtaları bölge ve ülke sayılarıyla yerelleştirilmiş olarak getir (Public)',
    })
    getContinents(@Query() query: ListContinentsQueryDto) {
        return this.geographyService.getContinents(query);
    }

    @Public()
    @Get('regions')
    @ApiOperation({
        summary:
            'Çoklu kıta veya arama sorgusuna göre alt bölgeleri kıta bazında gruplu getir (Public)',
    })
    getRegions(@Query() query: ListRegionsQueryDto) {
        return this.geographyService.getRegions(query);
    }

    @Public()
    @Get('countries')
    @ApiOperation({
        summary:
            'Çoklu kıta, bölge, arama sorgusu ve opsiyonel şehir bilgisiyle ülke listesini getir (Public)',
    })
    getCountries(@Query() query: ListCountriesQueryDto) {
        return this.geographyService.getCountries(query);
    }

    @Public()
    @Get('cities')
    @ApiOperation({
        summary:
            'Çoklu ülke kodu, bölge, kıta veya arama sorgusuna göre şehir listesini getir (Public)',
    })
    getCities(@Query() query: ListCitiesQueryDto) {
        return this.geographyService.getCities(query);
    }

    @Public()
    @Get('districts')
    @ApiOperation({
        summary:
            'Ülke kodu, şehir slug veya arama sorgusuna göre ilçe listesini getir (Public)',
    })
    getDistricts(@Query() query: ListDistrictsQueryDto) {
        return this.geographyService.getDistricts(query);
    }

    @Public()
    @Get('exchange-rates')
    @ApiOperation({
        summary:
            'USD bazlı güncel döviz kurlarını getir (DB + günlük lazy refresh) (Public)',
        description:
            'Veritabanındaki güncel döviz kurlarını döner. Gün içerisinde henüz canlı çekim yapılmamışsa (günde en fazla 1 kez, veya yalnızca seed varsa) ücretsiz harici API üzerinden güncellenir; API erişilemezse DB son kurları döner.',
    })
    getExchangeRates() {
        return this.geographyService.getExchangeRates(true);
    }
}
