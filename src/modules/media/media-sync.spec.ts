import {
    BadRequestException,
    ForbiddenException,
    NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SubscriptionTier } from '../../common/enums';
import { User } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { RequestPresignedUrlDto } from './dto/media.dto';
import { MediaService } from './media.service';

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
        usersService = new UsersService({} as never);
        routeFindOneMock = jest.fn();
        stopFindOneMock = jest.fn();
        stopFindMock = jest.fn();

        mediaService = new MediaService(
            new ConfigService(),
            usersService,
            { findOne: routeFindOneMock } as never,
            { findOne: stopFindOneMock, find: stopFindMock } as never,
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
        });
    });
});
