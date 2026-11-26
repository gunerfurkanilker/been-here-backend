import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Place } from '../places/entities/place.entity';
import { Route } from '../routes/entities/route.entity';
import {
    GeoCity,
    GeoContinent,
    GeoCountry,
    GeoDistrict,
    GeoExchangeRate,
    GeoRegion,
} from './entities';
import { GeographyController } from './geography.controller';
import { GeographyService } from './geography.service';

@Module({
    imports: [
        TypeOrmModule.forFeature([
            GeoContinent,
            GeoRegion,
            GeoCountry,
            GeoCity,
            GeoDistrict,
            GeoExchangeRate,
            Place,
            Route,
        ]),
    ],
    controllers: [GeographyController],
    providers: [GeographyService],
    exports: [GeographyService, TypeOrmModule],
})
export class GeographyModule {}
