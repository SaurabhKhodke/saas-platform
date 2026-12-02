import { Router, type Router as ExpressRouter } from 'express';
import { loginSchema } from '@opspulse/validation';
import { requireAuth } from '../../middleware/auth.js';
import { loginRateLimiter } from '../../middleware/rate-limit.js';
import { validateRequest } from '../../middleware/validate.js';
import { authController } from './auth.controller.js';

export const authRouter: ExpressRouter = Router();

authRouter.post(
  '/login',
  loginRateLimiter,
  validateRequest({ body: loginSchema }),
  authController.login,
);

authRouter.post('/refresh', authController.refresh);
authRouter.post('/logout', authController.logout);
authRouter.get('/me', requireAuth, authController.me);
