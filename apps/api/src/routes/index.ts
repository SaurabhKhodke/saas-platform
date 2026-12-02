import { Router, type Router as ExpressRouter } from 'express';
import { analyticsRouter } from '../modules/analytics/analytics.routes.js';
import { authRouter } from '../modules/auth/auth.routes.js';
import { customersRouter } from '../modules/customers/customers.routes.js';
import { notificationsRouter } from '../modules/notifications/notifications.routes.js';
import { platformAdminRouter } from '../modules/platform-admin/platform-admin.routes.js';
import { teamsRouter } from '../modules/teams/teams.routes.js';
import { tenantsRouter } from '../modules/tenants/tenants.routes.js';
import { ticketsRouter } from '../modules/tickets/tickets.routes.js';
import { usersRouter } from '../modules/users/users.routes.js';
import { docsRouter } from './openapi.js';

export const apiV1Router: ExpressRouter = Router();

apiV1Router.use('/auth', authRouter);
apiV1Router.use('/tenants', tenantsRouter);
apiV1Router.use('/users', usersRouter);
apiV1Router.use('/teams', teamsRouter);
apiV1Router.use('/customers', customersRouter);
apiV1Router.use('/tickets', ticketsRouter);
apiV1Router.use('/notifications', notificationsRouter);
apiV1Router.use('/analytics', analyticsRouter);
apiV1Router.use('/platform', platformAdminRouter);
apiV1Router.use('/', docsRouter);
