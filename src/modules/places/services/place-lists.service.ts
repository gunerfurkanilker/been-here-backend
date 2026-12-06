import {
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { UsersService } from '../../users/users.service';
import { AddPlaceToListDto, CreatePlaceListDto } from '../dto/places.dto';
import { Place } from '../entities/place.entity';
import { PlaceListItem } from '../entities/place-list-item.entity';
import { PlaceList } from '../entities/place-list.entity';
import { PlaceEnrichmentMapper } from '../mappers/place-enrichment.mapper';
import { PlaceRelationsService } from './place-relations.service';

@Injectable()
export class PlaceListsService {
    constructor(
        @InjectRepository(Place)
        private readonly placeRepo: Repository<Place>,
        @InjectRepository(PlaceList)
        private readonly placeListRepo: Repository<PlaceList>,
        @InjectRepository(PlaceListItem)
        private readonly placeListItemRepo: Repository<PlaceListItem>,
        private readonly usersService: UsersService,
        private readonly configService: ConfigService,
        private readonly enrichmentMapper: PlaceEnrichmentMapper,
        @Optional()
        private readonly placeRelationsService?: PlaceRelationsService,
    ) {}

    /**
     * Kullanıcının verilen mekanları hangi kişisel listelerinde (Flag) tuttuğunu haritalar.
     * Sahibinden.com tarzı hızlı liste seçimi ve kart üzerindeki bayrak durumu için kullanılır.
     */
    public async getFlaggedListMapForUser(
        userId?: string,
        placeIds: string[] = [],
    ): Promise<Map<string, string[]>> {
        const result = new Map<string, string[]>();
        if (!userId || placeIds.length === 0 || !this.placeListItemRepo) {
            return result;
        }

        const items = await this.placeListItemRepo.find({
            where: {
                user_id: userId,
                place_id: In(placeIds),
            },
        });

        for (const item of items) {
            const existing = result.get(item.place_id) ?? [];
            existing.push(item.list_id);
            result.set(item.place_id, existing);
        }
        return result;
    }

    public async getUserFlaggedPlaceIds(
        userId: string,
        take = 50,
    ): Promise<string[]> {
        if (!userId || !this.placeListItemRepo) {
            return [];
        }

        const flaggedItems = await this.placeListItemRepo.find({
            where: { user_id: userId },
            take,
        });

        return Array.from(
            new Set(
                flaggedItems
                    .map((fi) => fi.place_id)
                    .filter((id): id is string => Boolean(id)),
            ),
        );
    }

    /**
     * Manifesto 5.1.6: Kullanıcının Kayıtlı Mekan Listeleri (Google Maps Flag / Saved Places)
     * - Free Üye Kotası: En fazla 3 liste, liste başına en fazla 10 mekan (.env üzerinden okunur).
     * - Premium Üye: Sınırsız liste ve liste başına sınırsız mekan.
     * - İsim önerisi: "Favori Liste 1", "Favori Liste 2", "Favori Liste 3"...
     */
    public async getMyPlaceLists(user: User) {
        if (!this.placeListRepo || !this.placeListItemRepo) {
            throw new NotFoundException('Liste servisi yapılandırılmamış.');
        }

        const isPremium = this.usersService?.isPremiumActive(user) ?? false;
        const maxLists = isPremium
            ? null
            : this.configService.get<number>('quotas.freeMaxPlaceLists', 3);
        const maxPlacesPerList = isPremium
            ? null
            : this.configService.get<number>('quotas.freeMaxPlacesPerList', 10);

        const lists = await this.placeListRepo.find({
            where: { user_id: user.id },
            order: { created_at: 'ASC' },
        });

        const enrichedLists = await Promise.all(
            lists.map(async (list) => {
                let placeIds: string[] = [];
                let itemCount = 0;

                if (typeof this.placeListItemRepo.find === 'function') {
                    const items = await this.placeListItemRepo.find({
                        where: { list_id: list.id },
                        order: { created_at: 'ASC' },
                    });
                    const safeItems = (
                        Array.isArray(items) ? items : []
                    ).filter(
                        (item) => !item.list_id || item.list_id === list.id,
                    );
                    placeIds = Array.from(
                        new Set(
                            safeItems
                                .map((item) => item.place_id)
                                .filter((pid): pid is string => Boolean(pid)),
                        ),
                    );
                    itemCount = placeIds.length;
                } else if (typeof this.placeListItemRepo.count === 'function') {
                    itemCount = await this.placeListItemRepo.count({
                        where: { list_id: list.id },
                    });
                }

                return {
                    ...list,
                    item_count: itemCount,
                    place_ids: placeIds,
                    max_places_per_list: maxPlacesPerList,
                };
            }),
        );

        return {
            items: enrichedLists,
            count: enrichedLists.length,
            suggested_next_title: `Favori Liste ${enrichedLists.length + 1}`,
            quota: {
                is_premium: isPremium,
                max_lists: maxLists,
                max_places_per_list: maxPlacesPerList,
            },
        };
    }

    public async createPlaceList(
        user: User,
        dto: CreatePlaceListDto,
    ): Promise<PlaceList> {
        if (!this.placeListRepo) {
            throw new NotFoundException('Liste servisi yapılandırılmamış.');
        }

        const isPremium = this.usersService?.isPremiumActive(user) ?? false;
        const existingCount = await this.placeListRepo.count({
            where: { user_id: user.id },
        });

        if (!isPremium) {
            const maxLists = this.configService.get<number>(
                'quotas.freeMaxPlaceLists',
                3,
            );
            if (existingCount >= maxLists) {
                throw new ForbiddenException(
                    `Ücretsiz üyelikle en fazla ${maxLists} adet mekan listesi oluşturabilirsiniz. Sınırsız liste için Premium'a geçin.`,
                );
            }
        }

        const resolvedTitle =
            dto.title && dto.title.trim().length > 0
                ? dto.title.trim()
                : `Favori Liste ${existingCount + 1}`;

        const created = this.placeListRepo.create({
            user_id: user.id,
            title: resolvedTitle,
            icon: dto.icon?.trim() || null,
        });

        return this.placeListRepo.save(created);
    }

    public async getPlaceListDetails(user: User, listId: string) {
        if (!this.placeListRepo || !this.placeListItemRepo) {
            throw new NotFoundException('Liste servisi yapılandırılmamış.');
        }

        const list = await this.placeListRepo.findOne({
            where: { id: listId, user_id: user.id },
        });
        if (!list) {
            throw new NotFoundException('Mekan listesi bulunamadı.');
        }

        const listItems = await this.placeListItemRepo.find({
            where: { list_id: list.id },
            order: { created_at: 'DESC' },
        });

        const placeIds = listItems.map((i) => i.place_id);
        const places =
            placeIds.length > 0
                ? await this.placeRepo.find({ where: { id: In(placeIds) } })
                : [];
        const placeMap = new Map(places.map((p) => [p.id, p]));
        const relatedRouteIdsMap =
            (await this.placeRelationsService?.getRelatedPublishedRouteIdsMap(
                placeIds,
            )) ?? new Map<string, string[]>();

        const enrichedItems = listItems.map((item) => {
            const place = placeMap.get(item.place_id);
            return {
                id: item.id,
                list_id: item.list_id,
                place_id: item.place_id,
                note: item.note,
                created_at: item.created_at,
                place: place
                    ? {
                          ...place,
                          ...this.enrichmentMapper.enrichPlaceDiscoveryFields(
                              place,
                              {
                                  relatedRouteIds:
                                      relatedRouteIdsMap.get(place.id) ?? [],
                              },
                          ),
                          ...this.enrichmentMapper.buildPlaceWarnings(place),
                      }
                    : null,
            };
        });

        return {
            ...list,
            items: enrichedItems,
            item_count: enrichedItems.length,
        };
    }

    public async addPlaceToList(
        user: User,
        listId: string,
        dto: AddPlaceToListDto,
    ): Promise<PlaceListItem> {
        if (!this.placeListRepo || !this.placeListItemRepo) {
            throw new NotFoundException('Liste servisi yapılandırılmamış.');
        }

        const list = await this.placeListRepo.findOne({
            where: { id: listId, user_id: user.id },
        });
        if (!list) {
            throw new NotFoundException('Mekan listesi bulunamadı.');
        }

        const place = await this.placeRepo.findOne({
            where: { id: dto.place_id },
        });
        if (!place) {
            throw new NotFoundException('Listeye eklenecek mekan bulunamadı.');
        }

        const alreadyExists = await this.placeListItemRepo.findOne({
            where: { list_id: list.id, place_id: place.id },
        });
        if (alreadyExists) {
            throw new ConflictException(
                'Bu mekan zaten ilgili listenizde kayıtlı.',
            );
        }

        const isPremium = this.usersService?.isPremiumActive(user) ?? false;
        if (!isPremium) {
            const maxPlacesPerList = this.configService.get<number>(
                'quotas.freeMaxPlacesPerList',
                10,
            );
            const currentItemCount = await this.placeListItemRepo.count({
                where: { list_id: list.id },
            });
            if (currentItemCount >= maxPlacesPerList) {
                throw new ForbiddenException(
                    `Ücretsiz üyelikle bir listeye en fazla ${maxPlacesPerList} adet mekan ekleyebilirsiniz. Sınırsız mekan eklemek için Premium'a geçin.`,
                );
            }
        }

        const item = this.placeListItemRepo.create({
            list_id: list.id,
            user_id: user.id,
            place_id: place.id,
            note: dto.note?.trim() || null,
        });

        return this.placeListItemRepo.save(item);
    }

    public async removePlaceFromList(
        user: User,
        listId: string,
        placeId: string,
    ): Promise<{ removed: boolean }> {
        if (!this.placeListRepo || !this.placeListItemRepo) {
            throw new NotFoundException('Liste servisi yapılandırılmamış.');
        }

        const list = await this.placeListRepo.findOne({
            where: { id: listId, user_id: user.id },
        });
        if (!list) {
            throw new NotFoundException('Mekan listesi bulunamadı.');
        }

        await this.placeListItemRepo.delete({
            list_id: list.id,
            place_id: placeId,
        });

        return { removed: true };
    }

    public async deletePlaceList(
        user: User,
        listId: string,
    ): Promise<{ deleted: boolean }> {
        if (!this.placeListRepo || !this.placeListItemRepo) {
            throw new NotFoundException('Liste servisi yapılandırılmamış.');
        }

        const list = await this.placeListRepo.findOne({
            where: { id: listId, user_id: user.id },
        });
        if (!list) {
            throw new NotFoundException('Mekan listesi bulunamadı.');
        }

        await this.placeListItemRepo.delete({ list_id: list.id });
        await this.placeListRepo.delete({ id: list.id });

        return { deleted: true };
    }
}
