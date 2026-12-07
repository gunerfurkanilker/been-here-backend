import {
    BadRequestException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'crypto';
import { Route } from '../routes/entities/route.entity';
import { RouteStop } from '../routes/entities/route-stop.entity';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import {
    AttachStopMediaDto,
    MediaTargetType,
    RemoveStopMediaDto,
    RequestPresignedUrlDto,
} from './dto/media.dto';
import { MediaQuotaPolicy } from './policies/media-quota.policy';

export interface PresignedUploadResult {
    upload_url: string;
    public_url: string | null;
    object_key: string;
    mime_type: string;
    expires_in_seconds: number;
    provider: 'CLOUDFLARE_R2' | 'MOCK_R2_DEV';
    is_private?: true;
}

@Injectable()
export class MediaService {
    private s3Client: S3Client | null = null;

    constructor(
        private readonly configService: ConfigService,
        private readonly usersService: UsersService,
        @InjectRepository(Route)
        private readonly routeRepo: Repository<Route>,
        @InjectRepository(RouteStop)
        private readonly stopRepo: Repository<RouteStop>,
        private readonly mediaQuotaPolicy: MediaQuotaPolicy,
    ) {
        this.initR2Client();
    }

    private initR2Client(): void {
        const accountId = this.configService.get<string>('r2.accountId');
        const accessKeyId = this.configService.get<string>('r2.accessKeyId');
        const secretAccessKey =
            this.configService.get<string>('r2.secretAccessKey');

        if (accountId && accessKeyId && secretAccessKey) {
            this.s3Client = new S3Client({
                region: 'auto',
                endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
                credentials: {
                    accessKeyId,
                    secretAccessKey,
                },
            });
        }
    }

    /**
     * TRD 4.3: Cloudflare R2 Presigned URL üretimi ve Free/Premium medya kotası denetimi
     */
    async createPresignedUploadUrl(
        user: User,
        dto: RequestPresignedUrlDto,
    ): Promise<PresignedUploadResult> {
        const requestedCount = dto.requested_count ?? 1;
        const targetType: MediaTargetType = dto.target_type ?? 'ROUTE_STOP';

        if (requestedCount < 1) {
            throw new BadRequestException('requested_count en az 1 olmalıdır.');
        }

        // 1. MIME Type Kontrolü
        this.mediaQuotaPolicy.validateUploadMimeType(
            user,
            targetType,
            dto.mime_type,
        );

        // 2. Durak Başına Fotoğraf ve Rota Başına Durak Kotası Kontrolü (Free: rota başı max 20 durak, durak başı max 3 foto -> doğal max 60 foto)
        if (targetType === 'ROUTE_STOP') {
            await this.mediaQuotaPolicy.validatePresignedStopUploadQuota(
                user,
                dto,
                requestedCount,
            );
        }

        // 3. Rota Kapak Görseli (Route.featured_media_urls) veya Private Seyahat Evrakı (ROUTE_DOCUMENT) Sahiplik Kontrolü
        let verifiedRouteId: string | undefined;
        if (targetType === 'ROUTE_COVER') {
            verifiedRouteId =
                await this.mediaQuotaPolicy.validateRouteCoverQuota(
                    user,
                    dto.route_id,
                    requestedCount,
                );
        } else if (targetType === 'ROUTE_DOCUMENT' && dto.route_id?.trim()) {
            const trimmedRouteId = dto.route_id.trim();
            const route = await this.routeRepo.findOne({
                where: { id: trimmedRouteId, user_id: user.id },
            });
            if (!route) {
                throw new NotFoundException('Rota bulunamadı.');
            }
            verifiedRouteId = route.id ?? trimmedRouteId;
        }

        const bucketName = this.configService.get<string>(
            'r2.bucketName',
            'been-here-media',
        );
        const publicBaseUrl = this.configService.get<string>(
            'r2.publicBaseUrl',
            'https://media.beenhere.app',
        );
        const expiresIn = this.configService.get<number>(
            'r2.presignedUrlExpiresSeconds',
            900,
        );

        const ext = this.getExtensionFromMime(dto.mime_type);
        const objectKey = this.resolveObjectKey(
            targetType,
            user.id,
            ext,
            verifiedRouteId,
        );
        const isPrivateDocument = targetType === 'ROUTE_DOCUMENT';

        if (this.s3Client) {
            const command = new PutObjectCommand({
                Bucket: bucketName,
                Key: objectKey,
                ContentType: dto.mime_type,
            });

            const uploadUrl = await getSignedUrl(this.s3Client, command, {
                expiresIn,
            });

            if (isPrivateDocument) {
                return {
                    upload_url: uploadUrl,
                    public_url: null,
                    is_private: true,
                    object_key: objectKey,
                    mime_type: dto.mime_type,
                    expires_in_seconds: expiresIn,
                    provider: 'CLOUDFLARE_R2',
                };
            }

            return {
                upload_url: uploadUrl,
                public_url: `${publicBaseUrl.replace(/\/$/, '')}/${objectKey}`,
                object_key: objectKey,
                mime_type: dto.mime_type,
                expires_in_seconds: expiresIn,
                provider: 'CLOUDFLARE_R2',
            };
        }

        // DEV_MOCK_EXTERNAL_SERVICES fallback
        const mockUploadUrl = `https://mock-r2-upload.beenhere.app/${bucketName}/${objectKey}?expires=${expiresIn}`;
        if (isPrivateDocument) {
            return {
                upload_url: mockUploadUrl,
                public_url: null,
                is_private: true,
                object_key: objectKey,
                mime_type: dto.mime_type,
                expires_in_seconds: expiresIn,
                provider: 'MOCK_R2_DEV',
            };
        }

        return {
            upload_url: mockUploadUrl,
            public_url: `${publicBaseUrl.replace(/\/$/, '')}/${objectKey}`,
            object_key: objectKey,
            mime_type: dto.mime_type,
            expires_in_seconds: expiresIn,
            provider: 'MOCK_R2_DEV',
        };
    }

    /**
     * Private R2/S3 nesneleri (örn. ROUTE_DOCUMENT seyahat evrakları) için kısa ömürlü,
     * yalnızca yetkili sahibine sunulan imzalı indirme URL'i üretir.
     */
    async createPresignedDownloadUrl(
        objectKey: string,
        expiresInSeconds = 300,
    ): Promise<string> {
        const normalizedKey = objectKey.trim().replace(/^\/+/, '');
        if (!normalizedKey || normalizedKey.includes('..')) {
            throw new BadRequestException('Geçerli bir objectKey gereklidir.');
        }

        if (!Number.isFinite(expiresInSeconds) || expiresInSeconds < 1) {
            throw new BadRequestException(
                'expiresInSeconds en az 1 saniye olmalıdır.',
            );
        }

        const bucketName = this.configService.get<string>(
            'r2.bucketName',
            'been-here-media',
        );

        if (this.s3Client) {
            const command = new GetObjectCommand({
                Bucket: bucketName,
                Key: normalizedKey,
            });

            return getSignedUrl(this.s3Client, command, {
                expiresIn: expiresInSeconds,
            });
        }

        // DEV_MOCK_EXTERNAL_SERVICES fallback
        return `https://mock-r2-private.beenhere.app/${bucketName}/${normalizedKey}?signed=1&expires=${expiresInSeconds}`;
    }

    /**
     * Mobil arayüzün fotoğraf seçiciyi açmadan veya rota ekranındayken anlık kota durumunu bilmesini sağlar.
     */
    async getRouteMediaQuotaStatus(user: User, routeId: string) {
        const route = await this.routeRepo.findOne({
            where: { id: routeId, user_id: user.id },
        });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }

        const isPremium = this.usersService.isPremiumActive(user);
        const freeLimits = isPremium
            ? null
            : this.mediaQuotaPolicy.getFreeStopMediaLimits();
        const maxPerStop = freeLimits?.maxPerStop ?? null;
        const maxStopsPerRoute = freeLimits?.maxStopsPerRoute ?? null;
        const maxPerRoute = freeLimits?.maxPerRoute ?? null;

        const stops = await this.stopRepo.find({
            where: { route_id: routeId },
            order: { order_index: 'ASC' },
        });

        const totalRoutePhotos = stops.reduce(
            (sum, s) => sum + (s.media_urls?.length ?? 0),
            0,
        );

        return {
            route_id: route.id,
            is_premium: isPremium,
            can_upload_video: isPremium,
            max_stops_per_route: maxStopsPerRoute,
            used_stops: stops.length,
            remaining_stops:
                maxStopsPerRoute !== null
                    ? Math.max(0, maxStopsPerRoute - stops.length)
                    : null,
            max_photos_per_stop: maxPerStop,
            max_photos_per_route: maxPerRoute,
            used_route_photos: totalRoutePhotos,
            remaining_route_photos:
                maxPerRoute !== null
                    ? Math.max(0, maxPerRoute - totalRoutePhotos)
                    : null,
            stops: stops.map((s) => {
                const count = s.media_urls?.length ?? 0;
                return {
                    stop_id: s.id,
                    place_id: s.place_id,
                    used_photos: count,
                    remaining_stop_photos:
                        maxPerStop !== null
                            ? Math.max(0, maxPerStop - count)
                            : null,
                };
            }),
        };
    }

    /**
     * Kullanıcı fotoğrafları kaydet butonuna basmadan önce, durağa fotoğraf eklediği anda
     * kota kontrolünü yapar ve durağın media_urls listesine kaydedip kalan kotayı döner.
     */
    async attachMediaToStop(
        user: User,
        routeId: string,
        stopId: string,
        dto: AttachStopMediaDto,
    ) {
        const route = await this.routeRepo.findOne({
            where: { id: routeId, user_id: user.id },
        });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }

        const stops = await this.stopRepo.find({
            where: { route_id: routeId },
        });
        const targetStop = stops.find((s) => s.id === stopId);
        if (!targetStop) {
            throw new NotFoundException('Rota durağı bulunamadı.');
        }

        const otherStopsPhotosCount = stops
            .filter((s) => s.id !== stopId)
            .reduce((sum, s) => sum + (s.media_urls?.length ?? 0), 0);

        const combinedStopUrls = [
            ...(targetStop.media_urls ?? []),
            ...dto.media_urls,
        ];

        this.mediaQuotaPolicy.validateStopMediaQuota(
            user,
            combinedStopUrls,
            otherStopsPhotosCount,
        );

        targetStop.media_urls = combinedStopUrls;
        const savedStop = await this.stopRepo.save(targetStop);
        const quotaStatus = await this.getRouteMediaQuotaStatus(user, routeId);

        return {
            stop: savedStop,
            quota: quotaStatus,
        };
    }

    /**
     * Duraktan fotoğraf silindiğinde kotayı anında geri açar.
     */
    async removeMediaFromStop(
        user: User,
        routeId: string,
        stopId: string,
        dto: RemoveStopMediaDto,
    ) {
        const route = await this.routeRepo.findOne({
            where: { id: routeId, user_id: user.id },
        });
        if (!route) {
            throw new NotFoundException('Rota bulunamadı.');
        }

        const targetStop = await this.stopRepo.findOne({
            where: { id: stopId, route_id: routeId },
        });
        if (!targetStop) {
            throw new NotFoundException('Rota durağı bulunamadı.');
        }

        targetStop.media_urls = (targetStop.media_urls ?? []).filter(
            (url) => url !== dto.media_url,
        );
        const savedStop = await this.stopRepo.save(targetStop);
        const quotaStatus = await this.getRouteMediaQuotaStatus(user, routeId);

        return {
            stop: savedStop,
            quota: quotaStatus,
        };
    }

    private resolveObjectKey(
        targetType: MediaTargetType,
        userId: string,
        ext: string,
        routeId?: string,
    ): string {
        const fileName = `${randomUUID()}.${ext}`;
        switch (targetType) {
            case 'ROUTE_COVER':
                if (!routeId) {
                    throw new BadRequestException(
                        'Rota kapak görseli yüklemek için route_id gereklidir.',
                    );
                }
                return `routes/${routeId}/covers/${fileName}`;
            case 'PROFILE_HIGHLIGHT':
                return `users/${userId}/highlights/${fileName}`;
            case 'ROUTE_DOCUMENT':
                return `private/users/${userId}/routes/${routeId ?? 'draft'}/documents/${fileName}`;
            default:
                return `${targetType.toLowerCase()}/${userId}/${fileName}`;
        }
    }

    private getExtensionFromMime(mimeType: string): string {
        switch (mimeType) {
            case 'image/webp':
                return 'webp';
            case 'image/jpeg':
                return 'jpg';
            case 'image/png':
                return 'png';
            case 'application/pdf':
                return 'pdf';
            case 'video/mp4':
                return 'mp4';
            case 'video/webm':
                return 'webm';
            case 'video/quicktime':
                return 'mov';
            default:
                return 'bin';
        }
    }
}
