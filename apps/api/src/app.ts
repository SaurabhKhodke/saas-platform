import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { getConfig } from './config/env.js';
import { healthRouter } from './health/health.routes.js';
import { apiMetrics, telemetryMiddleware } from './infrastructure/telemetry/telemetry.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { faultInjectionMiddleware } from './middleware/fault-injection.js';
import {
  httpLoggerMiddleware,
  requestIdMiddleware,
} from './middleware/request-context.js';
import { apiV1Router } from './routes/index.js';

export function createApp(): Express {
  const config = getConfig();
  const app = express();

  app.set('trust proxy', 1);

  app.use(requestIdMiddleware);
  app.use(telemetryMiddleware);
  app.use(httpLoggerMiddleware);
  app.use(faultInjectionMiddleware);

  app.use(
    helmet({
      contentSecurityPolicy: false,
    }),
  );

  app.use(
    cors({
      origin: config.corsOriginList,
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-Request-Id',
        'X-Correlation-Id',
        'X-Simulation-Run-Id',
        'X-Simulation-Actor-Id',
        'X-Trace-Id',
        'traceparent',
        'Idempotency-Key',
      ],
    }),
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/metrics', async (_req, res) => {
    const body = await apiMetrics.renderPrometheusMetrics();
    res.setHeader('Content-Type', apiMetrics.registry.contentType);
    res.status(200).send(body);
  });

  app.use('/health', healthRouter);
  app.use('/api/v1', apiV1Router);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
