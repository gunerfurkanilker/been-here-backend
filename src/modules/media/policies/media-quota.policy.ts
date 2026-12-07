import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    NotFoundException,
    Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Route } from '../../routes/entities/route.entity';
import { RouteStop } from '../../routes/entities/route-stop.entity';
import { User } from '../../users/entities/user.entity';
import { UsersService } from '../../users/users.service';
import { MediaTargetType, RequestPresignedUrlDto } from '../dto/media.dto';

export const MAX_ROUTE_COVER_MEDIA = 5;
export const ALLOWED_ROUTE_DOCUMENT_MIME_TYPES = new Set<string>([
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp',
]);

/**
 * Medya yükleme MIME tipi, durak/rota fotoğraf kotası ve rota kapak görseli sınırlarını doğrulayan merkezi politika servisi.
 */
@Injectable()
export class MediaQuotaPolicy {
    constructor(
        private readonly configService: ConfigService,
        private readonly usersService: UsersService,
        @Optional()
        @InjectRepository(Route)
        private readonly routeRepo?: Repository<Route>,
        @Optional()
        @InjectRepository(RouteStop)
        private readonly stopRepo?: Repository<RouteStop>,
    ) {}

    /**
     * Ücretsiz üyelikler için yapılandırılmış durak başı fotoğraf, rota başı durak ve rota toplam fotoğraf limitlerini döner.
     */
    getFreeStopMediaLimits(): {
        maxPerStop: number;
        maxStopsPerRoute: number;
        maxPerRoute: number;
    } {
        const maxPerStop = this.configService.get<number>(
            'quotas.freeMaxPhotosPerStop',
            3,
        );
        const maxStopsPerRoute = this.configService.get<number>(
            'quotas.freeMaxStopsPerRoute',
            20,
        );
        return {
            maxPerStop,
            maxStopsPerRoute,
            maxPerRoute: maxStopsPerRoute * maxPerStop,
        };
    }

    /**
     * Hedef yükleme tipi ve kullanıcı abonelik katmanına göre izin verilen MIME tiplerini doğrular.
     */
    validateUploadMimeType(
        user: User,
        targetType: MediaTargetType,
        mimeType: string,
    ): void {
        const isPremium = this.usersService.isPremiumActive(user);

        // 1. MIME Type Kontrolü
        if (targetType === 'ROUTE_DOCUMENT') {
            if (!ALLOWED_ROUTE_DOCUMENT_MIME_TYPES.has(mimeType)) {
                throw new BadRequestException(
                    'Seyahat evrakları için yalnızca application/pdf, image/jpeg, image/png veya image/webp formatları yüklenebilir.',
                );
            }
        } else if (!isPremium) {
            // Free üye diğer hedeflerde sadece image/webp ve image/jpeg yükleyebilir, video engellenir
            if (mimeType.startsWith('video/')) {
                throw new ForbiddenException(
                    'Ücretsiz üyelikte video yüklenemez. Kısa video yükleme özelliği sadece Premium üyelere açıktır (Upgrade to Premium).',
                );
            }

            if (mimeType !== 'image/webp' && mimeType !== 'image/jpeg') {
                throw new ForbiddenException(
                    'Ücretsiz üyelikte yalnızca image/webp veya image/jpeg formatında fotoğraf yüklenebilir.',
                );
            }
        } else if (mimeType === 'application/pdf') {
            throw new BadRequestException(
                'application/pdf formatı yalnızca ROUTE_DOCUMENT hedefi için yüklenebilir.',
            );
        }
    }

    /**
     * Durak Başına Fotoğraf ve Rota Başına Durak Kotası Kontrolü (Free: rota başı max 20 durak, durak başı max 3 foto -> doğal max 60 foto).
     */
    async validatePresignedStopUploadQuota(
        user: User,
        dto: Pick<RequestPresignedUrlDto, 'route_id' | 'stop_id'>,
        requestedCount: number,
    ): Promise<void> {
        if (this.usersService.isPremiumActive(user)) {
            return;
        }

        const { maxPerStop, maxStopsPerRoute, maxPerRoute } =
            this.getFreeStopMediaLimits();

        if (requestedCount > maxPerStop) {
            throw new ForbiddenException(
                `Ücretsiz üyelikte durak başına en fazla ${maxPerStop} fotoğraf yükleyebilirsiniz (Upgrade to Premium).`,
            );
        }

        if (dto.stop_id) {
            if (!this.stopRepo) {
                throw new NotFoundException('Rota durağı bulunamadı.');
            }
            const stop = await this.stopRepo.findOne({
                where: { id: dto.stop_id },
            });
            if (!stop) {
                throw new NotFoundException('Rota durağı bulunamadı.');
            }
            const currentStopMediaCount = stop.media_urls?.length ?? 0;
            if (currentStopMediaCount + requestedCount > maxPerStop) {
                throw new ForbiddenException(
                    `Ücretsiz üyelikte durak başına en fazla ${maxPerStop} fotoğraf hakkınız bulunmaktadır (Upgrade to Premium).`,
                );
            }
        }

        if (dto.route_id) {
            if (!this.routeRepo || !this.stopRepo) {
                throw new NotFoundException('Rota bulunamadı.');
            }
            const route = await this.routeRepo.findOne({
                where: { id: dto.route_id, user_id: user.id },
            });
            if (!route) {
                throw new NotFoundException('Rota bulunamadı.');
            }
            const stops = await this.stopRepo.find({
                where: { route_id: dto.route_id },
            });
            const totalRouteMediaCount = stops.reduce(
                (sum, s) => sum + (s.media_urls?.length ?? 0),
                0,
            );
            if (totalRouteMediaCount + requestedCount > maxPerRoute) {
                throw new ForbiddenException(
                    `Ücretsiz üyelikte bir rotada toplam en fazla ${maxPerRoute} fotoğraf (${maxStopsPerRoute} durak x ${maxPerStop} fotoğraf) yükleyebilirsiniz (Upgrade to Premium).`,
                );
            }
        }
    }

    /**
     * Merkezi medya kotası doğrulayıcısı (Free üye: durak başı max 3 foto, rota başı 20 durak x 3 = doğal 60 foto, video yasak).
     */
    validateStopMediaQuota(
        user: User,
        stopMediaUrls: string[],
        otherStopsPhotosCount = 0,
    ): void {
        if (this.usersService.isPremiumActive(user)) {
            return;
        }

        const { maxPerStop, maxPerRoute } = this.getFreeStopMediaLimits();

        const hasVideo = stopMediaUrls.some((url) =>
            /\.(mp4|mov|webm)(\?|$)/i.test(url),
        );
        if (hasVideo) {
            throw new ForbiddenException(
                'Ücretsiz üyelikte video yüklenemez; kısa video özelliği sadece Premium üyelere açıktır.',
            );
        }

        if (stopMediaUrls.length > maxPerStop) {
            throw new ForbiddenException(
                `Ücretsiz üyelikte durak başına en fazla ${maxPerStop} fotoğraf ekleyebilirsiniz (Upgrade to Premium).`,
            );
        }

        if (otherStopsPhotosCount + stopMediaUrls.length > maxPerRoute) {
            throw new ForbiddenException(
                `Ücretsiz üyelikte bir rotaya toplam en fazla ${maxPerRoute} fotoğraf ekleyebilirsiniz (Upgrade to Premium).`,
            );
        }
    }

    /**
     * Rota kapak görseli (Route.featured_media_urls) yüklemelerinde rota sahipliğini
     * ve maksimum 5 öne çıkarılan görsel sınırını doğrular.
     */
    async validateRouteCoverQuota(
        user: User,
        routeId: string | undefined,
        requestedCount = 1,
    ): Promise<string> {
        const trimmedRouteId = routeId?.trim();
        if (!trimmedRouteId) {
            throw new BadRequestException(
                'Rota kapak görseli yüklemek için route_id gereklidir.',
            );
        }

        if (!this.routeRepo) {
            throw new NotFoundException('Rota bulunamadı.');
        }

        const route = await this.routeRepo.findOne({
            where: { id: trimmedRouteId },
        });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }

        if (route.user_id !== user.id) {
            throw new ForbiddenException(
                'Başka bir kullanıcıya ait rotaya kapak görseli yükleyemezsiniz.',
            );
        }

        const currentCoverCount = Array.isArray(route.featured_media_urls)
            ? route.featured_media_urls.length
            : 0;
        if (currentCoverCount + requestedCount > MAX_ROUTE_COVER_MEDIA) {
            throw new ForbiddenException(
                `Bir rotada en fazla ${MAX_ROUTE_COVER_MEDIA} öne çıkarılan kapak görseli bulunabilir.`,
            );
        }

        return route.id ?? trimmedRouteId;
    }
}
