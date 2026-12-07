import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RouteStatus } from '../../../common/enums';
import { User } from '../../users/entities/user.entity';
import { UsersService } from '../../users/users.service';
import { Route } from '../entities/route.entity';

@Injectable()
export class RouteQuotaPolicy {
    constructor(
        @InjectRepository(Route)
        private readonly routeRepo: Repository<Route>,
        private readonly usersService: UsersService,
        private readonly configService: ConfigService,
    ) {}

    /**
     * TRD 4.3: Free üye için maksimum taslak rota kotasını (3 + 1 Ek Kontenjan) denetler:
     * - CREATE: Yeni taslak veya Fork oluştururken normal taslak sayısı (was_published = false) >= 3 ise engeller.
     * - EDIT: Mevcut bir taslağı düzenlerken kullanıcının taslak sayısı kotayı aşıyorsa (örn. Premium bitişi sonrası) engeller.
     * - UNPUBLISH: Yayınlanmış (PUBLISHED) bir rotayı tekrar DRAFT'a çekerken normal 3 taslağı ezmez;
     *   bunun yerine "3 + 1" kuralı gereği maksimum 1 adet yayından çekilmiş taslak (was_published = true) kontenjanı tanır.
     */
    async enforceDraftRouteQuota(
        user: User,
        mode: 'CREATE' | 'EDIT' | 'UNPUBLISH' = 'CREATE',
        targetRoute?: Route,
    ): Promise<void> {
        if (this.usersService.isPremiumActive(user)) {
            return;
        }

        const maxNormalDrafts = this.configService.get<number>(
            'quotas.freeMaxDraftRoutes',
            3,
        );
        const maxUnpublishedEditDrafts = this.configService.get<number>(
            'quotas.freeMaxUnpublishedEditDrafts',
            1,
        );

        if (mode === 'UNPUBLISH') {
            const currentUnpublishedEditDrafts = await this.routeRepo.count({
                where: {
                    user_id: user.id,
                    status: RouteStatus.DRAFT,
                    was_published: true,
                },
            });

            if (currentUnpublishedEditDrafts >= maxUnpublishedEditDrafts) {
                throw new ForbiddenException(
                    `Ücretsiz üyelikte yayından taslağa çekilmiş en fazla ${maxUnpublishedEditDrafts} adet düzenleme rotası (+1 ek kontenjan) bulundurabilirsiniz. Lütfen önce diğer düzenlemenizi tamamlayıp yayınlayın veya Premium'a geçin.`,
                );
            }
            return;
        }

        if (mode === 'EDIT' && targetRoute) {
            if (targetRoute.status !== RouteStatus.DRAFT) {
                return;
            }
            if (targetRoute.was_published) {
                const currentUnpublishedEditDrafts = await this.routeRepo.count(
                    {
                        where: {
                            user_id: user.id,
                            status: RouteStatus.DRAFT,
                            was_published: true,
                        },
                    },
                );
                if (currentUnpublishedEditDrafts > maxUnpublishedEditDrafts) {
                    throw new ForbiddenException(
                        `Ücretsiz üyelikte yayından çekilmiş taslak kontenjanınız (${maxUnpublishedEditDrafts}) aşılmış durumda.`,
                    );
                }
                return;
            }

            const currentNormalDrafts = await this.routeRepo.count({
                where: {
                    user_id: user.id,
                    status: RouteStatus.DRAFT,
                    was_published: false,
                },
            });
            if (currentNormalDrafts > maxNormalDrafts) {
                throw new ForbiddenException(
                    `Ücretsiz üyelikte en fazla ${maxNormalDrafts} adet taslak rota düzenleyebilirsiniz. Devam etmek için fazla taslaklarınızı silin/yayınlayın veya Premium'a geçin.`,
                );
            }
            return;
        }

        // mode === 'CREATE'
        const currentNormalDrafts = await this.routeRepo.count({
            where: {
                user_id: user.id,
                status: RouteStatus.DRAFT,
                was_published: false,
            },
        });

        if (currentNormalDrafts >= maxNormalDrafts) {
            throw new ForbiddenException(
                `Ücretsiz üyelikte en fazla ${maxNormalDrafts} adet taslak rota bulundurabilirsiniz (Upgrade to Premium).`,
            );
        }
    }

    /**
     * Free üye için bir rotaya eklenebilecek maksimum durak sayısını (QUOTA_FREE_MAX_STOPS_PER_ROUTE = 20) denetler.
     */
    enforceRouteStopCountQuota(
        user: User,
        totalStopsAfterOperation: number,
    ): void {
        if (this.usersService.isPremiumActive(user)) {
            return;
        }

        const maxStopsPerRoute = this.configService.get<number>(
            'quotas.freeMaxStopsPerRoute',
            20,
        );

        if (totalStopsAfterOperation > maxStopsPerRoute) {
            throw new ForbiddenException(
                `Ücretsiz üyelikte bir rotaya en fazla ${maxStopsPerRoute} mekan (durak) ekleyebilirsiniz. Uzun seyahatlerinizi sınırsız durakla planlamak için Premium'a geçin.`,
            );
        }
    }
}
