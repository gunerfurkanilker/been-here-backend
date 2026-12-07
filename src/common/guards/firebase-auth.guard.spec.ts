import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { FirebaseAuthGuard } from './firebase-auth.guard';
import { UsersService } from '../../modules/users/users.service';
import { SubscriptionTier } from '../enums';
import { resolveDevMockExternalServices } from '../../config';

jest.mock('firebase-admin/app', () => ({
    getApps: jest.fn(() => []),
    initializeApp: jest.fn(),
    cert: jest.fn(),
}));
jest.mock('firebase-admin/auth', () => ({
    getAuth: jest.fn(() => ({
        verifyIdToken: jest.fn(() =>
            Promise.reject(new Error('invalid token')),
        ),
    })),
}));

describe('resolveDevMockExternalServices', () => {
    it('defaults to false when DEV_MOCK_EXTERNAL_SERVICES is unset', () => {
        expect(resolveDevMockExternalServices({})).toBe(false);
        expect(
            resolveDevMockExternalServices({ NODE_ENV: 'development' }),
        ).toBe(false);
    });

    it('is enabled only by an explicit "true" outside production', () => {
        expect(
            resolveDevMockExternalServices({
                NODE_ENV: 'development',
                DEV_MOCK_EXTERNAL_SERVICES: 'true',
            }),
        ).toBe(true);
        expect(
            resolveDevMockExternalServices({
                DEV_MOCK_EXTERNAL_SERVICES: '1',
            }),
        ).toBe(false);
    });

    it('refuses to start with mock mode in production', () => {
        expect(() =>
            resolveDevMockExternalServices({
                NODE_ENV: 'production',
                DEV_MOCK_EXTERNAL_SERVICES: 'true',
            }),
        ).toThrow(/production/);
        expect(
            resolveDevMockExternalServices({
                NODE_ENV: 'production',
                DEV_MOCK_EXTERNAL_SERVICES: 'false',
            }),
        ).toBe(false);
    });
});

describe('FirebaseAuthGuard mock token handling', () => {
    const buildGuard = (config: Record<string, unknown>) => {
        const configService = {
            get: jest.fn(<T>(key: string, fallback?: T) =>
                key in config ? config[key] : fallback,
            ),
        } as unknown as ConfigService;
        const reflector = {
            getAllAndOverride: jest.fn().mockReturnValue(false),
        } as unknown as Reflector;
        const findOrCreateFromAuth = jest.fn(
            (input: { firebase_uid: string; default_tier?: string }) =>
                Promise.resolve({
                    id: 'u1',
                    firebase_uid: input.firebase_uid,
                    subscription_tier: input.default_tier,
                }),
        );
        const usersService = {
            findOrCreateFromAuth,
        } as unknown as UsersService;
        const guard = new FirebaseAuthGuard(
            reflector,
            configService,
            usersService,
        );
        return { guard, findOrCreateFromAuth };
    };

    const contextFor = (token: string) => {
        const request: Record<string, unknown> = {
            headers: { authorization: `Bearer ${token}` },
        };
        const context = {
            getHandler: () => undefined,
            getClass: () => undefined,
            switchToHttp: () => ({ getRequest: () => request }),
        } as unknown as ExecutionContext;
        return { context, request };
    };

    it('accepts dev:premium:<uid> tokens when mock mode is explicitly on in development', async () => {
        const { guard, findOrCreateFromAuth } = buildGuard({
            'app.devMockExternalServices': true,
            'app.nodeEnv': 'development',
        });
        const { context, request } = contextFor('dev:premium:user-2');

        await expect(guard.canActivate(context)).resolves.toBe(true);
        expect(findOrCreateFromAuth).toHaveBeenCalledWith(
            expect.objectContaining({
                firebase_uid: 'user-2',
                default_tier: SubscriptionTier.PREMIUM,
            }),
        );
        expect(request.user).toBeDefined();
    });

    it('rejects dev tokens when mock mode is not configured (default)', async () => {
        const { guard, findOrCreateFromAuth } = buildGuard({
            'app.nodeEnv': 'development',
        });
        const { context } = contextFor('dev:premium:user-2');

        await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
            UnauthorizedException,
        );
        expect(findOrCreateFromAuth).not.toHaveBeenCalled();
    });

    it('rejects dev tokens in production even if the mock flag is somehow on', async () => {
        const { guard, findOrCreateFromAuth } = buildGuard({
            'app.devMockExternalServices': true,
            'app.nodeEnv': 'production',
        });
        const { context } = contextFor('dev:premium:user-2');

        await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
            UnauthorizedException,
        );
        expect(findOrCreateFromAuth).not.toHaveBeenCalled();
    });
});
