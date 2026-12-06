import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BASELINE_USD_EXCHANGE_RATES } from '../../../common/constants/geography.constants';
import { RouteStatus } from '../../../common/enums';
import { GeographyService } from '../../geography/geography.service';
import { MediaService } from '../../media/media.service';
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
        @Optional()
        private readonly mediaService?: MediaService,
        @Optional()
        private readonly geographyService?: GeographyService,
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

    /**
     * Medya kota doğrulamasını merkezi MediaService üzerinden yürütür.
     */
    validateStopMediaViaService(
        user: User,
        stopMediaUrls: string[],
        otherStopsPhotosCount = 0,
    ): void {
        if (this.mediaService) {
            this.mediaService.validateStopMediaQuota(
                user,
                stopMediaUrls,
                otherStopsPhotosCount,
            );
        }
    }

    /**
     * Kullanıcının yerel para birimindeki bütçeyi yaklaşık USD karşılığına dönüştürür (veya doğrudan girilen USD değerini kullanır).
     * Öncelik sırası: explicitUsd -> GeographyService (DB exchange_rates / baseline) -> BASELINE_USD_EXCHANGE_RATES -> fallback.
     */
    async resolveBudgetUsd(
        amount: number | null,
        currency: string,
        explicitUsd?: number,
    ): Promise<number | null> {
        if (explicitUsd !== undefined && explicitUsd !== null) {
            return explicitUsd;
        }
        if (amount === null || amount === undefined) {
            return null;
        }

        const code = (currency ?? 'USD').trim().toUpperCase();
        if (code === 'USD') {
            return Number(Number(amount).toFixed(2));
        }

        let ratePerUsd: number | null = null;
        if (this.geographyService) {
            ratePerUsd = await this.geographyService.getRatePerUsd(code);
        }
        if (!ratePerUsd || ratePerUsd <= 0) {
            ratePerUsd =
                BASELINE_USD_EXCHANGE_RATES[code]?.rate_per_usd ?? null;
        }
        if (ratePerUsd && ratePerUsd > 0) {
            return Number((Number(amount) / ratePerUsd).toFixed(2));
        }

        const fallbackRatesToUsd: Record<string, number> = {
            USD: 1,
            EUR: 1.08,
            GBP: 1.27,
            TRY: 0.029,
        };
        const factor = fallbackRatesToUsd[code] ?? 0.029;
        return Number((Number(amount) * factor).toFixed(2));
    }

    /**
     * Bir kaynak rotadan çekilen toplam durak sayısına göre rota sahibinin hak ettiği kümülatif puanı hesaplar:
     * - 1 - 3 mekan: +5 puan
     * - 4 - 6 mekan: +15 puan
     * - 7 - 9 mekan: +25 puan
     * - 10+ mekan: +25 puan + (10 ve üzerindeki her mekan için +2 puan)
     */
    calculateForkRewardPoints(totalForkedStopsFromSource: number): number {
        if (totalForkedStopsFromSource <= 0) {
            return 0;
        }

        const tier1 = this.configService.get<number>(
            'quotas.forkRewardTier1Points',
            5,
        );
        const tier2 = this.configService.get<number>(
            'quotas.forkRewardTier2Points',
            15,
        );
        const tier3 = this.configService.get<number>(
            'quotas.forkRewardTier3Points',
            25,
        );
        const bonusPerExtra = this.configService.get<number>(
            'quotas.forkRewardBonusPerExtraStop',
            2,
        );

        if (totalForkedStopsFromSource <= 3) {
            return tier1;
        }
        if (totalForkedStopsFromSource <= 6) {
            return tier2;
        }
        if (totalForkedStopsFromSource <= 9) {
            return tier3;
        }

        // 10 ve üzeri her mekan için +2 puan (10 mekan -> 25 + 2 = 27, 11 mekan -> 29...)
        return tier3 + (totalForkedStopsFromSource - 9) * bonusPerExtra;
    }
}
