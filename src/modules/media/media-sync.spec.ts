import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
    BadRequestException,
    ForbiddenException,
    Global,
    Module,
    NotFoundException,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource } from 'typeorm';
import { SubscriptionTier } from '../../common/enums';
import { Route } from '../routes/entities/route.entity';
import { RouteStop } from '../routes/entities/route-stop.entity';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { RequestPresignedUrlDto } from './dto/media.dto';
import { MediaModule } from './media.module';
import { MediaService } from './media.service';
import { MediaQuotaPolicy } from './policies/media-quota.policy';

jest.mock('@aws-sdk/s3-request-presigner', () => ({
    getSignedUrl: jest.fn(),
}));

describe('MediaService & DTO — Route Cover & Profile Highlight Sync', () => {
    let mediaService: MediaService;
    let usersService: UsersService;
    let routeFindOneMock: jest.Mock;
    let stopFindOneMock: jest.Mock;
    let stopFindMock: jest.Mock;

    const freeUser = {
        id: 'user-free-1',
        subscription_tier: SubscriptionTier.FREE,
        subscription_expires_at: null,
    } as User;

    const premiumUser = {
        id: 'user-prem-1',
        subscription_tier: SubscriptionTier.PREMIUM,
        subscription_expires_at: null,
    } as User;

    beforeEach(() => {
        const configService = new ConfigService();
        usersService = new UsersService({} as never);
        routeFindOneMock = jest.fn();
        stopFindOneMock = jest.fn();
        stopFindMock = jest.fn();

        const routeRepo = { findOne: routeFindOneMock } as never;
        const stopRepo = {
            findOne: stopFindOneMock,
            find: stopFindMock,
        } as never;
        const mediaQuotaPolicy = new MediaQuotaPolicy(
            configService,
            usersService,
            routeRepo,
            stopRepo,
        );

        mediaService = new MediaService(
            configService,
            usersService,
            routeRepo,
            stopRepo,
            mediaQuotaPolicy,
        );
    });

    describe('RequestPresignedUrlDto target_type validation', () => {
        it('defaults target_type to ROUTE_STOP when omitted', async () => {
            const dto = plainToInstance(RequestPresignedUrlDto, {
                file_name: 'photo.webp',
                mime_type: 'image/webp',
            });

            expect(dto.target_type).toBe('ROUTE_STOP');
            const errors = await validate(dto);
            expect(errors).toHaveLength(0);
        });

        it('accepts ROUTE_STOP, MEMORY, AVATAR, ROUTE_COVER, and PROFILE_HIGHLIGHT', async () => {
            const targets = [
                'ROUTE_STOP',
                'MEMORY',
                'AVATAR',
                'ROUTE_COVER',
                'PROFILE_HIGHLIGHT',
            ] as const;

            for (const target of targets) {
                const dto = plainToInstance(RequestPresignedUrlDto, {
                    file_name: 'cover.jpg',
                    mime_type: 'image/jpeg',
                    target_type: target,
                });
                const errors = await validate(dto);
                expect(errors).toHaveLength(0);
            }
        });

        it('rejects unsupported target_type values', async () => {
            const dto = plainToInstance(RequestPresignedUrlDto, {
                file_name: 'cover.jpg',
                mime_type: 'image/jpeg',
                target_type: 'UNKNOWN_TARGET',
            });

            const errors = await validate(dto);
            expect(errors.length).toBeGreaterThan(0);
            expect(errors[0].property).toBe('target_type');
        });

        it('accepts ROUTE_DOCUMENT with application/pdf and image/png MIME types', async () => {
            const pdfDto = plainToInstance(RequestPresignedUrlDto, {
                file_name: 'boarding-pass.pdf',
                mime_type: 'application/pdf',
                target_type: 'ROUTE_DOCUMENT',
            });
            expect(await validate(pdfDto)).toHaveLength(0);

            const pngDto = plainToInstance(RequestPresignedUrlDto, {
                file_name: 'hotel-voucher.png',
                mime_type: 'image/png',
                target_type: 'ROUTE_DOCUMENT',
            });
            expect(await validate(pngDto)).toHaveLength(0);
        });
    });

    describe('ROUTE_COVER (Route.featured_media_urls)', () => {
        const routeId = '11111111-1111-4111-8111-111111111111';

        it('generates routes/{routeId}/covers/... presigned URL for route owner within max 5 limit', async () => {
            routeFindOneMock.mockResolvedValueOnce({
                id: routeId,
                user_id: freeUser.id,
                featured_media_urls: [
                    'https://media.beenhere.app/cover-1.webp',
                    'https://media.beenhere.app/cover-2.webp',
                    'https://media.beenhere.app/cover-3.webp',
                ],
            });

            const res = await mediaService.createPresignedUploadUrl(freeUser, {
                file_name: 'cover-4.webp',
                mime_type: 'image/webp',
                target_type: 'ROUTE_COVER',
                route_id: routeId,
                requested_count: 2,
            });

            expect(routeFindOneMock).toHaveBeenCalledWith({
                where: { id: routeId },
            });
            expect(res.object_key).toMatch(
                new RegExp(`^routes/${routeId}/covers/[0-9a-f-]+\\.webp$`),
            );
            expect(res.public_url).toBe(
                `https://media.beenhere.app/${res.object_key}`,
            );
            expect(res.upload_url).toContain(res.object_key);
        });

        it('throws BadRequestException when route_id is missing for ROUTE_COVER', async () => {
            await expect(
                mediaService.createPresignedUploadUrl(freeUser, {
                    file_name: 'cover.webp',
                    mime_type: 'image/webp',
                    target_type: 'ROUTE_COVER',
                }),
            ).rejects.toThrow(BadRequestException);
        });

        it('throws NotFoundException when target route does not exist', async () => {
            routeFindOneMock.mockResolvedValueOnce(null);

            await expect(
                mediaService.createPresignedUploadUrl(freeUser, {
                    file_name: 'cover.webp',
                    mime_type: 'image/webp',
                    target_type: 'ROUTE_COVER',
                    route_id: routeId,
                }),
            ).rejects.toThrow(NotFoundException);
        });

        it('throws ForbiddenException when another user tries to upload ROUTE_COVER', async () => {
            routeFindOneMock.mockResolvedValueOnce({
                id: routeId,
                user_id: 'another-user-id',
                featured_media_urls: [],
            });

            await expect(
                mediaService.createPresignedUploadUrl(freeUser, {
                    file_name: 'cover.webp',
                    mime_type: 'image/webp',
                    target_type: 'ROUTE_COVER',
                    route_id: routeId,
                }),
            ).rejects.toThrow(ForbiddenException);
        });

        it('enforces max 5 featured cover photos for both FREE and PREMIUM users', async () => {
            // Already 5 cover images -> adding 1 throws ForbiddenException
            routeFindOneMock.mockResolvedValueOnce({
                id: routeId,
                user_id: freeUser.id,
                featured_media_urls: [
                    '1.webp',
                    '2.webp',
                    '3.webp',
                    '4.webp',
                    '5.webp',
                ],
            });

            await expect(
                mediaService.createPresignedUploadUrl(freeUser, {
                    file_name: 'cover-6.webp',
                    mime_type: 'image/webp',
                    target_type: 'ROUTE_COVER',
                    route_id: routeId,
                    requested_count: 1,
                }),
            ).rejects.toThrow(ForbiddenException);

            // Already 3 cover images, requesting 3 more (3 + 3 = 6 > 5) throws for PREMIUM user as well
            routeFindOneMock.mockResolvedValueOnce({
                id: routeId,
                user_id: premiumUser.id,
                featured_media_urls: ['1.webp', '2.webp', '3.webp'],
            });

            await expect(
                mediaService.createPresignedUploadUrl(premiumUser, {
                    file_name: 'cover-batch.jpg',
                    mime_type: 'image/jpeg',
                    target_type: 'ROUTE_COVER',
                    route_id: routeId,
                    requested_count: 3,
                }),
            ).rejects.toThrow(ForbiddenException);
        });

        it('blocks video/mp4 and non-webp/jpeg MIME types for FREE users on ROUTE_COVER', async () => {
            await expect(
                mediaService.createPresignedUploadUrl(freeUser, {
                    file_name: 'cover.mp4',
                    mime_type: 'video/mp4',
                    target_type: 'ROUTE_COVER',
                    route_id: routeId,
                }),
            ).rejects.toThrow(ForbiddenException);

            await expect(
                mediaService.createPresignedUploadUrl(freeUser, {
                    file_name: 'cover.png',
                    mime_type: 'image/png',
                    target_type: 'ROUTE_COVER',
                    route_id: routeId,
                }),
            ).rejects.toThrow(ForbiddenException);

            // Premium user can upload video/mp4 cover within max 5 quota
            routeFindOneMock.mockResolvedValueOnce({
                id: routeId,
                user_id: premiumUser.id,
                featured_media_urls: ['1.webp'],
            });

            const res = await mediaService.createPresignedUploadUrl(
                premiumUser,
                {
                    file_name: 'cover.mp4',
                    mime_type: 'video/mp4',
                    target_type: 'ROUTE_COVER',
                    route_id: routeId,
                },
            );
            expect(res.object_key).toMatch(
                new RegExp(`^routes/${routeId}/covers/[0-9a-f-]+\\.mp4$`),
            );
        });
    });

    describe('PROFILE_HIGHLIGHT (User.profile_highlights)', () => {
        it('generates users/{userId}/highlights/... presigned URL without photo count quota for FREE users', async () => {
            const res = await mediaService.createPresignedUploadUrl(freeUser, {
                file_name: 'kapadokya.jpg',
                mime_type: 'image/jpeg',
                target_type: 'PROFILE_HIGHLIGHT',
                requested_count: 10,
            });

            expect(res.object_key).toMatch(
                new RegExp(
                    `^users/${freeUser.id}/highlights/[0-9a-f-]+\\.jpg$`,
                ),
            );
            expect(res.public_url).toBe(
                `https://media.beenhere.app/${res.object_key}`,
            );
            expect(res.upload_url).toContain(res.object_key);
        });

        it('blocks video and unsupported image MIME types for FREE users on PROFILE_HIGHLIGHT', async () => {
            await expect(
                mediaService.createPresignedUploadUrl(freeUser, {
                    file_name: 'reel.mp4',
                    mime_type: 'video/mp4',
                    target_type: 'PROFILE_HIGHLIGHT',
                }),
            ).rejects.toThrow(ForbiddenException);

            await expect(
                mediaService.createPresignedUploadUrl(freeUser, {
                    file_name: 'badge.png',
                    mime_type: 'image/png',
                    target_type: 'PROFILE_HIGHLIGHT',
                }),
            ).rejects.toThrow(ForbiddenException);
        });

        it('allows video/mp4 on PROFILE_HIGHLIGHT for PREMIUM users', async () => {
            const res = await mediaService.createPresignedUploadUrl(
                premiumUser,
                {
                    file_name: 'highlight.mp4',
                    mime_type: 'video/mp4',
                    target_type: 'PROFILE_HIGHLIGHT',
                },
            );

            expect(res.object_key).toMatch(
                new RegExp(
                    `^users/${premiumUser.id}/highlights/[0-9a-f-]+\\.mp4$`,
                ),
            );
            expect(res.mime_type).toBe('video/mp4');
        });
    });

    describe('Existing ROUTE_STOP, MEMORY & AVATAR behavior preservation', () => {
        const routeId = '22222222-2222-4222-8222-222222222222';
        const stopId = '33333333-3333-4333-8333-333333333333';

        it('preserves ROUTE_STOP per-stop (max 3) and per-route (max 60) quota checks for FREE users', async () => {
            // 2 existing photos in stop + 2 requested = 4 > 3 -> ForbiddenException
            stopFindOneMock.mockResolvedValueOnce({
                id: stopId,
                media_urls: ['1.webp', '2.webp'],
            });

            await expect(
                mediaService.createPresignedUploadUrl(freeUser, {
                    file_name: 'stop-photo.webp',
                    mime_type: 'image/webp',
                    target_type: 'ROUTE_STOP',
                    stop_id: stopId,
                    requested_count: 2,
                }),
            ).rejects.toThrow(ForbiddenException);

            // Total route photos = 59 + 2 requested = 61 > 60 -> ForbiddenException
            stopFindOneMock.mockResolvedValueOnce({
                id: stopId,
                media_urls: ['1.webp'],
            });
            routeFindOneMock.mockResolvedValueOnce({
                id: routeId,
                user_id: freeUser.id,
            });
            stopFindMock.mockResolvedValueOnce([
                {
                    id: stopId,
                    media_urls: Array.from(
                        { length: 59 },
                        (_, idx) => `${idx}.webp`,
                    ),
                },
            ]);

            await expect(
                mediaService.createPresignedUploadUrl(freeUser, {
                    file_name: 'stop-photo.webp',
                    mime_type: 'image/webp',
                    route_id: routeId,
                    stop_id: stopId,
                    requested_count: 2,
                }),
            ).rejects.toThrow(ForbiddenException);
        });

        it('preserves default ROUTE_STOP, MEMORY, and AVATAR object key prefixes', async () => {
            const defaultStop = await mediaService.createPresignedUploadUrl(
                freeUser,
                {
                    file_name: 'a.webp',
                    mime_type: 'image/webp',
                },
            );
            expect(defaultStop.object_key).toMatch(
                new RegExp(`^route_stop/${freeUser.id}/[0-9a-f-]+\\.webp$`),
            );

            const memoryRes = await mediaService.createPresignedUploadUrl(
                freeUser,
                {
                    file_name: 'b.jpg',
                    mime_type: 'image/jpeg',
                    target_type: 'MEMORY',
                },
            );
            expect(memoryRes.object_key).toMatch(
                new RegExp(`^memory/${freeUser.id}/[0-9a-f-]+\\.jpg$`),
            );

            const avatarRes = await mediaService.createPresignedUploadUrl(
                freeUser,
                {
                    file_name: 'c.webp',
                    mime_type: 'image/webp',
                    target_type: 'AVATAR',
                },
            );
            expect(avatarRes.object_key).toMatch(
                new RegExp(`^avatar/${freeUser.id}/[0-9a-f-]+\\.webp$`),
            );
            expect(avatarRes.public_url).toBe(
                `https://media.beenhere.app/${avatarRes.object_key}`,
            );
            expect(avatarRes.is_private).toBeUndefined();
        });
    });

    describe('ROUTE_DOCUMENT (Private Travel Documents)', () => {
        const routeId = '44444444-4444-4444-8444-444444444444';

        it('allows FREE users to upload application/pdf and image/png under private draft prefix with is_private: true and public_url: null', async () => {
            const pdfRes = await mediaService.createPresignedUploadUrl(
                freeUser,
                {
                    file_name: 'flight-ticket.pdf',
                    mime_type: 'application/pdf',
                    target_type: 'ROUTE_DOCUMENT',
                },
            );

            expect(pdfRes.object_key).toMatch(
                new RegExp(
                    `^private/users/${freeUser.id}/routes/draft/documents/[0-9a-f-]+\\.pdf$`,
                ),
            );
            expect(pdfRes.is_private).toBe(true);
            expect(pdfRes.public_url).toBeNull();
            expect(pdfRes.upload_url).toContain(pdfRes.object_key);
            expect(pdfRes.mime_type).toBe('application/pdf');

            const pngRes = await mediaService.createPresignedUploadUrl(
                freeUser,
                {
                    file_name: 'hotel-booking.png',
                    mime_type: 'image/png',
                    target_type: 'ROUTE_DOCUMENT',
                },
            );

            expect(pngRes.object_key).toMatch(
                new RegExp(
                    `^private/users/${freeUser.id}/routes/draft/documents/[0-9a-f-]+\\.png$`,
                ),
            );
            expect(pngRes.is_private).toBe(true);
            expect(pngRes.public_url).toBeNull();
            expect(pngRes.upload_url).toContain(pngRes.object_key);
            expect(pngRes.mime_type).toBe('image/png');
        });

        it('allows PREMIUM users to upload application/pdf and image/png bound to an owned route', async () => {
            routeFindOneMock.mockResolvedValueOnce({
                id: routeId,
                user_id: premiumUser.id,
            });

            const pdfRes = await mediaService.createPresignedUploadUrl(
                premiumUser,
                {
                    file_name: 'train-pass.pdf',
                    mime_type: 'application/pdf',
                    target_type: 'ROUTE_DOCUMENT',
                    route_id: routeId,
                },
            );

            expect(routeFindOneMock).toHaveBeenCalledWith({
                where: { id: routeId, user_id: premiumUser.id },
            });
            expect(pdfRes.object_key).toMatch(
                new RegExp(
                    `^private/users/${premiumUser.id}/routes/${routeId}/documents/[0-9a-f-]+\\.pdf$`,
                ),
            );
            expect(pdfRes.is_private).toBe(true);
            expect(pdfRes.public_url).toBeNull();

            routeFindOneMock.mockResolvedValueOnce({
                id: routeId,
                user_id: premiumUser.id,
            });

            const pngRes = await mediaService.createPresignedUploadUrl(
                premiumUser,
                {
                    file_name: 'museum-qr.png',
                    mime_type: 'image/png',
                    target_type: 'ROUTE_DOCUMENT',
                    route_id: routeId,
                },
            );

            expect(pngRes.object_key).toMatch(
                new RegExp(
                    `^private/users/${premiumUser.id}/routes/${routeId}/documents/[0-9a-f-]+\\.png$`,
                ),
            );
            expect(pngRes.is_private).toBe(true);
            expect(pngRes.public_url).toBeNull();
        });

        it('allows image/jpeg and image/webp on ROUTE_DOCUMENT for FREE users with owned route', async () => {
            routeFindOneMock.mockResolvedValueOnce({
                id: routeId,
                user_id: freeUser.id,
            });
            const jpgRes = await mediaService.createPresignedUploadUrl(
                freeUser,
                {
                    file_name: 'passport-copy.jpg',
                    mime_type: 'image/jpeg',
                    target_type: 'ROUTE_DOCUMENT',
                    route_id: routeId,
                },
            );
            expect(jpgRes.object_key).toMatch(
                new RegExp(
                    `^private/users/${freeUser.id}/routes/${routeId}/documents/[0-9a-f-]+\\.jpg$`,
                ),
            );
            expect(jpgRes.is_private).toBe(true);
            expect(jpgRes.public_url).toBeNull();

            const webpRes = await mediaService.createPresignedUploadUrl(
                freeUser,
                {
                    file_name: 'insurance.webp',
                    mime_type: 'image/webp',
                    target_type: 'ROUTE_DOCUMENT',
                },
            );
            expect(webpRes.object_key).toMatch(
                new RegExp(
                    `^private/users/${freeUser.id}/routes/draft/documents/[0-9a-f-]+\\.webp$`,
                ),
            );
            expect(webpRes.is_private).toBe(true);
            expect(webpRes.public_url).toBeNull();
        });

        it('throws NotFoundException when route_id does not exist or does not belong to user', async () => {
            routeFindOneMock.mockResolvedValueOnce(null);

            await expect(
                mediaService.createPresignedUploadUrl(freeUser, {
                    file_name: 'flight.pdf',
                    mime_type: 'application/pdf',
                    target_type: 'ROUTE_DOCUMENT',
                    route_id: routeId,
                }),
            ).rejects.toThrow(NotFoundException);

            expect(routeFindOneMock).toHaveBeenCalledWith({
                where: { id: routeId, user_id: freeUser.id },
            });
        });

        it('rejects video/mp4 and unsupported MIME types for ROUTE_DOCUMENT for both FREE and PREMIUM users', async () => {
            await expect(
                mediaService.createPresignedUploadUrl(freeUser, {
                    file_name: 'clip.mp4',
                    mime_type: 'video/mp4',
                    target_type: 'ROUTE_DOCUMENT',
                }),
            ).rejects.toThrow(BadRequestException);

            await expect(
                mediaService.createPresignedUploadUrl(premiumUser, {
                    file_name: 'clip.mp4',
                    mime_type: 'video/mp4',
                    target_type: 'ROUTE_DOCUMENT',
                }),
            ).rejects.toThrow(BadRequestException);

            await expect(
                mediaService.createPresignedUploadUrl(premiumUser, {
                    file_name: 'clip.mov',
                    mime_type: 'video/quicktime',
                    target_type: 'ROUTE_DOCUMENT',
                }),
            ).rejects.toThrow(BadRequestException);
        });

        it('still blocks application/pdf and image/png on ROUTE_STOP for FREE users and blocks PDF on ROUTE_STOP for PREMIUM users', async () => {
            await expect(
                mediaService.createPresignedUploadUrl(freeUser, {
                    file_name: 'ticket.pdf',
                    mime_type: 'application/pdf',
                    target_type: 'ROUTE_STOP',
                }),
            ).rejects.toThrow(ForbiddenException);

            await expect(
                mediaService.createPresignedUploadUrl(freeUser, {
                    file_name: 'photo.png',
                    mime_type: 'image/png',
                    target_type: 'ROUTE_STOP',
                }),
            ).rejects.toThrow(ForbiddenException);

            await expect(
                mediaService.createPresignedUploadUrl(premiumUser, {
                    file_name: 'ticket.pdf',
                    mime_type: 'application/pdf',
                    target_type: 'ROUTE_STOP',
                }),
            ).rejects.toThrow(BadRequestException);
        });
    });

    describe('createPresignedDownloadUrl (Private Signed Download)', () => {
        const sampleKey =
            'private/users/user-free-1/routes/draft/documents/doc-123.pdf';

        beforeEach(() => {
            (getSignedUrl as jest.Mock).mockReset();
        });

        it('returns mock signed private download URL with default 300s expiry when R2 S3 client is absent', async () => {
            const url =
                await mediaService.createPresignedDownloadUrl(sampleKey);

            expect(url).toBe(
                `https://mock-r2-private.beenhere.app/been-here-media/${sampleKey}?signed=1&expires=300`,
            );
        });

        it('uses configured bucketName and custom expiresInSeconds in mock mode', async () => {
            const customConfig = new ConfigService({
                r2: {
                    bucketName: 'custom-private-bucket',
                },
            });
            const routeRepo = { findOne: routeFindOneMock } as never;
            const stopRepo = {
                findOne: stopFindOneMock,
                find: stopFindMock,
            } as never;
            const customService = new MediaService(
                customConfig,
                usersService,
                routeRepo,
                stopRepo,
                new MediaQuotaPolicy(
                    customConfig,
                    usersService,
                    routeRepo,
                    stopRepo,
                ),
            );

            const url = await customService.createPresignedDownloadUrl(
                `/${sampleKey}`,
                120,
            );

            expect(url).toBe(
                `https://mock-r2-private.beenhere.app/custom-private-bucket/${sampleKey}?signed=1&expires=120`,
            );
        });

        it('signs GetObjectCommand via S3Client when R2 credentials are configured', async () => {
            (getSignedUrl as jest.Mock).mockResolvedValueOnce(
                'https://signed-r2.example.com/private-download?X-Amz-Signature=abc',
            );

            const r2Config = new ConfigService({
                r2: {
                    accountId: 'test-account',
                    accessKeyId: 'test-access-key',
                    secretAccessKey: 'test-secret-key',
                    bucketName: 'prod-been-here-media',
                },
            });
            const routeRepo = { findOne: routeFindOneMock } as never;
            const stopRepo = {
                findOne: stopFindOneMock,
                find: stopFindMock,
            } as never;
            const r2Service = new MediaService(
                r2Config,
                usersService,
                routeRepo,
                stopRepo,
                new MediaQuotaPolicy(
                    r2Config,
                    usersService,
                    routeRepo,
                    stopRepo,
                ),
            );

            const url = await r2Service.createPresignedDownloadUrl(
                sampleKey,
                180,
            );

            expect(url).toBe(
                'https://signed-r2.example.com/private-download?X-Amz-Signature=abc',
            );
            expect(getSignedUrl).toHaveBeenCalledTimes(1);
            const [, command, options] = (getSignedUrl as jest.Mock).mock
                .calls[0] as [unknown, GetObjectCommand, { expiresIn: number }];
            expect(command).toBeInstanceOf(GetObjectCommand);
            expect(command.input).toEqual({
                Bucket: 'prod-been-here-media',
                Key: sampleKey,
            });
            expect(options).toEqual({ expiresIn: 180 });
        });

        it('rejects empty objectKey, path traversal, or invalid expiresInSeconds', async () => {
            await expect(
                mediaService.createPresignedDownloadUrl('   '),
            ).rejects.toThrow(BadRequestException);

            await expect(
                mediaService.createPresignedDownloadUrl(
                    'private/users/../other/doc.pdf',
                ),
            ).rejects.toThrow(BadRequestException);

            await expect(
                mediaService.createPresignedDownloadUrl(sampleKey, 0),
            ).rejects.toThrow(BadRequestException);
        });
    });

    describe('MediaQuotaPolicy — Direct Unit Tests & NestJS DI Wiring', () => {
        it('getFreeStopMediaLimits returns defaults and respects configured quota values', () => {
            const defaultPolicy = new MediaQuotaPolicy(
                new ConfigService(),
                usersService,
            );
            expect(defaultPolicy.getFreeStopMediaLimits()).toEqual({
                maxPerStop: 3,
                maxStopsPerRoute: 20,
                maxPerRoute: 60,
            });

            const customPolicy = new MediaQuotaPolicy(
                new ConfigService({
                    quotas: {
                        freeMaxPhotosPerStop: 4,
                        freeMaxStopsPerRoute: 15,
                    },
                }),
                usersService,
            );
            expect(customPolicy.getFreeStopMediaLimits()).toEqual({
                maxPerStop: 4,
                maxStopsPerRoute: 15,
                maxPerRoute: 60,
            });
        });

        it('validateUploadMimeType enforces document, free, and premium MIME rules', () => {
            const policy = new MediaQuotaPolicy(
                new ConfigService(),
                usersService,
            );

            expect(() =>
                policy.validateUploadMimeType(
                    freeUser,
                    'ROUTE_DOCUMENT',
                    'application/pdf',
                ),
            ).not.toThrow();
            expect(() =>
                policy.validateUploadMimeType(
                    freeUser,
                    'ROUTE_DOCUMENT',
                    'video/mp4',
                ),
            ).toThrow(BadRequestException);

            expect(() =>
                policy.validateUploadMimeType(
                    freeUser,
                    'ROUTE_STOP',
                    'image/webp',
                ),
            ).not.toThrow();
            expect(() =>
                policy.validateUploadMimeType(
                    freeUser,
                    'ROUTE_STOP',
                    'video/mp4',
                ),
            ).toThrow(ForbiddenException);
            expect(() =>
                policy.validateUploadMimeType(
                    freeUser,
                    'ROUTE_STOP',
                    'image/png',
                ),
            ).toThrow(ForbiddenException);

            expect(() =>
                policy.validateUploadMimeType(
                    premiumUser,
                    'ROUTE_STOP',
                    'video/mp4',
                ),
            ).not.toThrow();
            expect(() =>
                policy.validateUploadMimeType(
                    premiumUser,
                    'ROUTE_STOP',
                    'application/pdf',
                ),
            ).toThrow(BadRequestException);
        });

        it('validateStopMediaQuota enforces stop/route photo limits and video restrictions with 0 DB/S3 deps', () => {
            const policy = new MediaQuotaPolicy(
                new ConfigService(),
                usersService,
            );

            expect(() =>
                policy.validateStopMediaQuota(
                    freeUser,
                    ['a.webp', 'b.jpg', 'c.webp'],
                    57,
                ),
            ).not.toThrow();

            expect(() =>
                policy.validateStopMediaQuota(freeUser, ['clip.mp4'], 0),
            ).toThrow(ForbiddenException);

            expect(() =>
                policy.validateStopMediaQuota(
                    freeUser,
                    ['1.webp', '2.webp', '3.webp', '4.webp'],
                    0,
                ),
            ).toThrow(ForbiddenException);

            expect(() =>
                policy.validateStopMediaQuota(
                    freeUser,
                    ['1.webp', '2.webp'],
                    59,
                ),
            ).toThrow(ForbiddenException);

            expect(() =>
                policy.validateStopMediaQuota(
                    premiumUser,
                    ['clip.mp4', '1.webp', '2.webp', '3.webp', '4.webp'],
                    100,
                ),
            ).not.toThrow();
        });

        it('MediaModule compiles via NestJS DI and resolves MediaQuotaPolicy and MediaService', async () => {
            const mockRepo = {
                findOne: jest.fn(),
                find: jest.fn(),
                save: jest.fn(),
            };
            const mockDataSource = {
                getRepository: jest.fn(() => mockRepo),
                createQueryRunner: jest.fn(),
            };

            @Global()
            @Module({
                providers: [{ provide: DataSource, useValue: mockDataSource }],
                exports: [DataSource],
            })
            class MockDataSourceModule {}

            const moduleRef = await Test.createTestingModule({
                imports: [
                    ConfigModule.forRoot({ isGlobal: true }),
                    MockDataSourceModule,
                    MediaModule,
                ],
            })
                .overrideProvider(getRepositoryToken(Route))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(RouteStop))
                .useValue(mockRepo)
                .overrideProvider(getRepositoryToken(User))
                .useValue(mockRepo)
                .overrideProvider(UsersService)
                .useValue({ isPremiumActive: jest.fn(() => false) })
                .overrideProvider(ConfigService)
                .useValue(new ConfigService())
                .compile();

            const resolvedPolicy = moduleRef.get(MediaQuotaPolicy);
            const resolvedService = moduleRef.get(MediaService);

            expect(resolvedPolicy).toBeInstanceOf(MediaQuotaPolicy);
            expect(resolvedService).toBeInstanceOf(MediaService);
            expect(resolvedPolicy.getFreeStopMediaLimits()).toEqual({
                maxPerStop: 3,
                maxStopsPerRoute: 20,
                maxPerRoute: 60,
            });

            await moduleRef.close();
        });
    });
});
