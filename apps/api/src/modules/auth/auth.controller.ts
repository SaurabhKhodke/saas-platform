import type { Request, Response } from 'express';
import type { LoginInput } from '@opspulse/validation';
import { sendSuccess } from '../../common/response.js';
import { getConfig } from '../../config/env.js';
import type { ValidatedData } from '../../middleware/validate.js';
import { authService } from './auth.service.js';

export const REFRESH_COOKIE_NAME = 'opspulse_refresh_token';

function setRefreshCookie(res: Response, refreshToken: string): void {
  const config = getConfig();
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: config.COOKIE_SAME_SITE,
    path: '/api/v1/auth',
    maxAge: config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    ...(config.COOKIE_DOMAIN ? { domain: config.COOKIE_DOMAIN } : {}),
  });
}

function clearRefreshCookie(res: Response): void {
  const config = getConfig();
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: config.COOKIE_SAME_SITE,
    path: '/api/v1/auth',
    ...(config.COOKIE_DOMAIN ? { domain: config.COOKIE_DOMAIN } : {}),
  });
}

export const authController = {
  async login(req: Request, res: Response): Promise<void> {
    const { body } = res.locals.validated as ValidatedData<LoginInput>;
    const result = await authService.login(body, {
      userAgent: req.get('user-agent'),
      ipAddress: req.ip,
      requestId: res.locals.requestId as string | undefined,
    });

    setRefreshCookie(res, result.refreshToken);

    sendSuccess(res, 200, {
      accessToken: result.accessToken,
      expiresInSeconds: result.expiresInSeconds,
      user: result.user,
    });
  },

  async refresh(req: Request, res: Response): Promise<void> {
    const cookieToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    try {
      const result = await authService.refresh(cookieToken, {
        userAgent: req.get('user-agent'),
        ipAddress: req.ip,
      });

      setRefreshCookie(res, result.refreshToken);

      sendSuccess(res, 200, {
        accessToken: result.accessToken,
        expiresInSeconds: result.expiresInSeconds,
        user: result.user,
      });
    } catch (error) {
      clearRefreshCookie(res);
      throw error;
    }
  },

  async logout(req: Request, res: Response): Promise<void> {
    const cookieToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    await authService.logout(cookieToken);
    clearRefreshCookie(res);
    sendSuccess(res, 200, { loggedOut: true });
  },

  async me(req: Request, res: Response): Promise<void> {
    const auth = req.auth!;
    const summary = await authService.getMe(auth.userId, auth.tenantId);
    sendSuccess(res, 200, { user: summary });
  },
};
