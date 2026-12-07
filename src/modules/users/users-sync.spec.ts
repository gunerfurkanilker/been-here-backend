import { ConflictException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
    GLOBAL_RANK_LABELS,
    GlobalRank,
    SubscriptionTier,
} from '../../common/enums';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { DEFAULT_BACKPACKER_AVATAR_URL, User } from './entities/user.entity';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

describe('UsersModule — Profile Sync, Preferences, Rank Label & Public Privacy', () => {
    let usersService: UsersService;
    let usersController: UsersController;
    let findOneMock: jest.Mock;
    let createMock: jest.Mock;
    let saveMock: jest.Mock;

    const buildUser = (overrides: Partial<User> = {}): User => ({
        id: 'user-1',
        firebase_uid: 'fb-uid-secret-123',
        email: 'traveler@beenhere.app',
        username: 'atlas_gezgin',
        display_name: 'Atlas Gezgin',
        avatar_url: DEFAULT_BACKPACKER_AVATAR_URL,
        avatar_urls: [DEFAULT_BACKPACKER_AVATAR_URL],
        profile_highlights: [
            {
                id: 'hl-1',
                title: 'Ege Koyları',
                cover_media_url: 'https://cdn.beenhere.app/ege-cover.webp',
                media_urls: ['https://cdn.beenhere.app/ege-1.webp'],
                created_at: '2026-06-01T10:00:00.000Z',
            },
        ],
        bio: 'Doğal rotalar ve lokal kahveciler peşinde.',
        home_city: 'İzmir',
        home_country_code: 'TR',
        preferred_currency: 'TRY',
        preferred_theme: 'DARK',
        subscription_tier: SubscriptionTier.FREE,
        subscription_expires_at: null,
        global_points: 3200,
        global_rank: GlobalRank.PATHFINDER,
        trust_score: 92,
        onboarding_preferences: ['#Doğa', '#YerelLezzet'],
        social_links: { instagram: 'https://instagram.com/atlas' },
        created_at: new Date('2026-01-15T12:00:00.000Z'),
        updated_at: new Date('2026-06-01T12:00:00.000Z'),
        ...overrides,
    });

    beforeEach(() => {
        findOneMock = jest.fn();
        createMock = jest.fn((data: Partial<User>) => data as User);
        saveMock = jest.fn((u: User) => Promise.resolve(u));

        usersService = new UsersService({
            findOne: findOneMock,
            create: createMock,
            save: saveMock,
        } as never);
        usersController = new UsersController(usersService);
    });

    describe('findOrCreateFromAuth', () => {
        it('sets default bio, home location, currency (TRY) and theme (DARK) for newly created users', async () => {
            findOneMock.mockResolvedValueOnce(null);

            const created = await usersService.findOrCreateFromAuth({
                firebase_uid: 'fb-new-user',
                email: 'yeni.gezgin@beenhere.app',
                display_name: 'Yeni Gezgin',
            });

            expect(createMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    firebase_uid: 'fb-new-user',
                    email: 'yeni.gezgin@beenhere.app',
                    display_name: 'Yeni Gezgin',
                    bio: null,
                    home_city: null,
                    home_country_code: null,
                    preferred_currency: 'TRY',
                    preferred_theme: 'DARK',
                    subscription_tier: SubscriptionTier.FREE,
                }),
            );
            expect(saveMock).toHaveBeenCalledTimes(1);
            expect(created.bio).toBeNull();
            expect(created.home_city).toBeNull();
            expect(created.home_country_code).toBeNull();
            expect(created.preferred_currency).toBe('TRY');
            expect(created.preferred_theme).toBe('DARK');
        });

        it('returns existing user without recreating when firebase_uid already exists', async () => {
            const existing = buildUser();
            findOneMock.mockResolvedValueOnce(existing);

            const result = await usersService.findOrCreateFromAuth({
                firebase_uid: existing.firebase_uid,
            });

            expect(result).toBe(existing);
            expect(createMock).not.toHaveBeenCalled();
            expect(saveMock).not.toHaveBeenCalled();
        });
    });

    describe('updateProfile & UpdateProfileDto validation', () => {
        it('updates bio, home_city, uppercased home_country_code, preferred_currency and preferred_theme', async () => {
            const existing = buildUser({
                bio: null,
                home_city: null,
                home_country_code: null,
                preferred_currency: 'TRY',
                preferred_theme: 'DARK',
            });
            findOneMock.mockResolvedValueOnce(existing);

            const updated = await usersService.updateProfile(existing.id, {
                bio: '  Dağ rotaları ve antik kentler  ',
                home_city: '  Antalya  ',
                home_country_code: ' tr ',
                preferred_currency: 'EUR',
                preferred_theme: 'LIGHT',
            });

            expect(updated.bio).toBe('Dağ rotaları ve antik kentler');
            expect(updated.home_city).toBe('Antalya');
            expect(updated.home_country_code).toBe('TR');
            expect(updated.preferred_currency).toBe('EUR');
            expect(updated.preferred_theme).toBe('LIGHT');
            expect(saveMock).toHaveBeenCalledTimes(1);
        });

        it('clears nullable profile fields when blank strings are sent and rejects duplicate usernames', async () => {
            const existing = buildUser();
            findOneMock.mockResolvedValueOnce(existing);

            const cleared = await usersService.updateProfile(existing.id, {
                bio: '   ',
                home_city: '',
                home_country_code: '  ',
            });

            expect(cleared.bio).toBeNull();
            expect(cleared.home_city).toBeNull();
            expect(cleared.home_country_code).toBeNull();

            findOneMock
                .mockResolvedValueOnce(existing)
                .mockResolvedValueOnce(buildUser({ id: 'other-user' }));

            await expect(
                usersService.updateProfile(existing.id, {
                    username: 'taken_username',
                }),
            ).rejects.toThrow(ConflictException);
        });

        it('validates UpdateProfileDto constraints for currency, theme, and max lengths', async () => {
            const validDto = plainToInstance(UpdateProfileDto, {
                bio: 'Kısa biyografi',
                home_city: 'İstanbul',
                home_country_code: 'TR',
                preferred_currency: 'USD',
                preferred_theme: 'LIGHT',
            });
            expect(await validate(validDto)).toHaveLength(0);

            const invalidDto = plainToInstance(UpdateProfileDto, {
                bio: 'a'.repeat(281),
                home_city: 'b'.repeat(101),
                home_country_code: 'c'.repeat(11),
                preferred_currency: 'JPY',
                preferred_theme: 'SEPIA',
            });
            const errors = await validate(invalidDto);
            const invalidFields = errors.map((err) => err.property);

            expect(invalidFields).toEqual(
                expect.arrayContaining([
                    'bio',
                    'home_city',
                    'home_country_code',
                    'preferred_currency',
                    'preferred_theme',
                ]),
            );
        });

        it('transforms whitespace-only bio/home_city to null, uppercases home_country_code, and preserves omitted fields as undefined', async () => {
            const transformedDto = plainToInstance(UpdateProfileDto, {
                bio: '  ',
                home_city: '   ',
                home_country_code: '  de ',
            });

            expect(transformedDto.bio).toBeNull();
            expect(transformedDto.home_city).toBeNull();
            expect(transformedDto.home_country_code).toBe('DE');
            expect(await validate(transformedDto)).toHaveLength(0);

            const partialPatchDto = plainToInstance(UpdateProfileDto, {
                home_country_code: '  fr ',
            });

            expect(partialPatchDto.home_country_code).toBe('FR');
            expect(partialPatchDto.bio).toBeUndefined();
            expect(partialPatchDto.home_city).toBeUndefined();
            expect(await validate(partialPatchDto)).toHaveLength(0);
        });
    });

    describe('getRankLabel, getMe & getPublicProfile', () => {
        it('maps every GlobalRank to its readable GLOBAL_RANK_LABELS label', () => {
            for (const rank of Object.values(GlobalRank)) {
                expect(usersService.getRankLabel(rank)).toBe(
                    GLOBAL_RANK_LABELS[rank],
                );
            }
        });

        it('returns current user profile with preferences and rank_label from getMe', () => {
            const user = buildUser({
                global_rank: GlobalRank.ELITE_TRAVELER,
                preferred_currency: 'GBP',
                preferred_theme: 'LIGHT',
            });

            const me = usersController.getMe(user);

            expect(me.id).toBe(user.id);
            expect(me.bio).toBe(user.bio);
            expect(me.home_city).toBe('İzmir');
            expect(me.home_country_code).toBe('TR');
            expect(me.preferred_currency).toBe('GBP');
            expect(me.preferred_theme).toBe('LIGHT');
            expect(me.rank_label).toBe('Elite Traveler');
        });

        it('returns bio, home location, and rank_label in getPublicProfile while NEVER exposing firebase_uid, email, or trust_score', async () => {
            const user = buildUser({
                global_rank: GlobalRank.PATHFINDER,
            });
            findOneMock.mockResolvedValueOnce(user);

            const publicProfile = await usersController.getPublicProfile(
                user.username,
            );

            expect(publicProfile).toEqual({
                id: user.id,
                username: user.username,
                display_name: user.display_name,
                avatar_url: user.avatar_url,
                avatar_urls: user.avatar_urls,
                profile_highlights: user.profile_highlights,
                bio: user.bio,
                home_city: 'İzmir',
                home_country_code: 'TR',
                global_points: user.global_points,
                global_rank: GlobalRank.PATHFINDER,
                rank_label: 'Pathfinder',
                onboarding_preferences: user.onboarding_preferences,
                social_links: user.social_links,
                created_at: user.created_at,
            });

            expect(publicProfile).not.toHaveProperty('firebase_uid');
            expect(publicProfile).not.toHaveProperty('email');
            expect(publicProfile).not.toHaveProperty('trust_score');
            expect(publicProfile).not.toHaveProperty('preferred_currency');
            expect(publicProfile).not.toHaveProperty('preferred_theme');
            expect(Object.keys(publicProfile)).not.toEqual(
                expect.arrayContaining([
                    'firebase_uid',
                    'email',
                    'trust_score',
                ]),
            );
        });

        it('throws NotFoundException when public profile username does not exist', async () => {
            findOneMock.mockResolvedValueOnce(null);

            await expect(
                usersController.getPublicProfile('non_existent_traveler'),
            ).rejects.toThrow(NotFoundException);
        });
    });
});
