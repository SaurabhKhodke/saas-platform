import { evaluateFaultInjectionSafety, evaluateSimulationSafety } from '@opspulse/config';
import type { CreateDeploymentRecordInput, PlatformListQuery } from '@opspulse/validation';
import { buildPaginationMeta } from '../../common/pagination.js';
import { getConfig } from '../../config/env.js';
import { getCacheStats } from '../../infrastructure/cache/cache.service.js';
import {
  checkRedisHealth,
  getBullMqWorkerHeartbeat,
  getKafkaConsumerHeartbeat,
  getOutboxRelayHeartbeat,
  getRabbitMqConsumerHeartbeat,
  getSimulatorHeartbeat,
} from '../../infrastructure/cache/redis.js';
import { checkDatabaseHealth } from '../../infrastructure/database/prisma.js';
import {
  checkKafkaHealth,
  getKafkaStreamStats,
  replayKafkaProjectionReadModel,
} from '../../infrastructure/event-streaming/kafka-inspector.js';
import { getBullMqQueueStats } from '../../infrastructure/jobs/queue-client.js';
import {
  checkRabbitMqHealth,
  getRabbitMqQueueStats,
} from '../../infrastructure/messaging/rabbitmq-inspector.js';
import { probeObservabilityStack } from '../../infrastructure/telemetry/observability-probes.js';
import { platformAdminRepository } from './platform-admin.repository.js';

export const platformAdminService = {
  async getOverview() {
    return platformAdminRepository.getOverview();
  },

  async listTenants(query: PlatformListQuery) {
    const { items, total } = await platformAdminRepository.listTenants(query);
    return {
      items,
      pagination: buildPaginationMeta(query.page, query.pageSize, total),
    };
  },

  async listUsers(query: PlatformListQuery) {
    const { items, total } = await platformAdminRepository.listUsers(query);
    return {
      items,
      pagination: buildPaginationMeta(query.page, query.pageSize, total),
    };
  },

  async listAuditLogs(query: PlatformListQuery) {
    const { items, total } = await platformAdminRepository.listAuditLogs(query);
    return {
      items,
      pagination: buildPaginationMeta(query.page, query.pageSize, total),
    };
  },

  async getInfrastructureStatus() {
    const config = getConfig();
    const [
      postgres,
      redis,
      rabbitmq,
      kafka,
      bullmqWorker,
      outboxRelay,
      rabbitmqConsumer,
      kafkaConsumer,
      simulatorWorker,
      observabilityProbes,
    ] = await Promise.all([
      checkDatabaseHealth(),
      checkRedisHealth(),
      checkRabbitMqHealth(),
      checkKafkaHealth(),
      getBullMqWorkerHeartbeat(),
      getOutboxRelayHeartbeat(),
      getRabbitMqConsumerHeartbeat(),
      getKafkaConsumerHeartbeat(),
      getSimulatorHeartbeat(),
      probeObservabilityStack(),
    ]);
    const memoryUsage = process.memoryUsage();

    return {
      environment: config.DEPLOY_ENVIRONMENT,
      apiProcess: {
        status: 'up',
        uptimeSeconds: Math.round(process.uptime()),
        rssBytes: memoryUsage.rss,
        heapUsedBytes: memoryUsage.heapUsed,
        heapTotalBytes: memoryUsage.heapTotal,
        nodeVersion: process.version,
      },
      dependencies: [
        {
          name: 'PostgreSQL',
          role: 'Canonical relational store',
          status: postgres.ok ? 'up' : 'down',
          latencyMs: postgres.latencyMs,
          phase: 'Phase 1',
        },
        {
          name: 'Redis',
          role: 'Cache-aside, rate-limit store & BullMQ backend',
          status: redis.ok ? 'up' : 'down',
          latencyMs: redis.latencyMs,
          usedMemoryBytes: redis.usedMemoryBytes ?? null,
          connectedClients: redis.connectedClients ?? null,
          phase: 'Phase 2',
        },
        {
          name: 'BullMQ Worker',
          role: 'Background notifications & delayed SLA timers',
          status: bullmqWorker.status,
          lastSeenAt: bullmqWorker.lastSeenAt,
          queues: bullmqWorker.queues,
          phase: 'Phase 2',
        },
        {
          name: 'RabbitMQ',
          role: 'Operational async message routing & DLQ',
          status: rabbitmq.ok ? 'up' : 'down',
          latencyMs: rabbitmq.latencyMs,
          phase: 'Phase 3',
        },
        {
          name: 'Apache Kafka',
          role: 'Durable domain event stream (KRaft)',
          status: kafka.ok ? 'up' : 'down',
          latencyMs: kafka.latencyMs,
          phase: 'Phase 3',
        },
        {
          name: 'Outbox Relay Worker',
          role: 'PostgreSQL outbox -> RabbitMQ & Kafka relay',
          status: outboxRelay.status,
          lastSeenAt: outboxRelay.lastSeenAt,
          queues: outboxRelay.queues,
          phase: 'Phase 3',
        },
        {
          name: 'RabbitMQ Consumer',
          role: 'Ticket routing, workflow trigger & audit consumers',
          status: rabbitmqConsumer.status,
          lastSeenAt: rabbitmqConsumer.lastSeenAt,
          queues: rabbitmqConsumer.queues,
          phase: 'Phase 3',
        },
        {
          name: 'Kafka Consumer',
          role: 'Analytics projection stream consumer',
          status: kafkaConsumer.status,
          lastSeenAt: kafkaConsumer.lastSeenAt,
          queues: kafkaConsumer.queues,
          phase: 'Phase 3',
        },
        {
          name: 'Customer Simulator Engine',
          role: 'Synthetic multi-tenant traffic generator',
          status: simulatorWorker.status,
          lastSeenAt: simulatorWorker.lastSeenAt,
          queues: simulatorWorker.queues,
          phase: 'Phase 4',
        },
        ...observabilityProbes,
      ],
      cacheStats: getCacheStats(),
    };
  },

  async getQueueExplorer() {
    const [bullmqQueues, rabbitmqStats, kafkaStats, outboxOverview] = await Promise.all([
      getBullMqQueueStats(),
      getRabbitMqQueueStats(),
      getKafkaStreamStats(),
      platformAdminRepository.getOutboxOverview(),
    ]);

    return {
      bullmq: bullmqQueues,
      rabbitmq: rabbitmqStats,
      kafka: kafkaStats,
      outbox: outboxOverview,
    };
  },

  async replayKafkaProjection(actorUserId: string, requestId?: string) {
    const result = await replayKafkaProjectionReadModel();
    await platformAdminRepository.recordReplayAudit({
      actorUserId,
      replayedEvents: result.replayedEvents,
      projectionRows: result.projectionRows,
      requestId,
    });
    return result;
  },

  async getDeploymentsStatus() {
    const config = getConfig();
    const history = await platformAdminRepository.listDeployments(30);
    const simSafety = evaluateSimulationSafety(config);
    const faultSafety = evaluateFaultInjectionSafety(config);

    return {
      current: {
        environment: config.DEPLOY_ENVIRONMENT,
        commitSha: config.GIT_COMMIT_SHA,
        ociRegistry: config.OCI_REGISTRY,
        imageTag: config.IMAGE_TAG,
        imageDigest: config.IMAGE_DIGEST ?? null,
        deployedAt: config.DEPLOYED_AT ?? null,
        deployedBy: config.DEPLOYED_BY,
        uptimeSeconds: Math.round(process.uptime()),
        nodeVersion: process.version,
        safetyPosture: {
          isProduction: config.DEPLOY_ENVIRONMENT === 'production',
          simulationAllowed: simSafety.allowed,
          faultInjectionAllowed: faultSafety.allowed,
          cookieSecure: config.COOKIE_SECURE,
          corsOriginsCount: config.corsOriginList.length,
        },
      },
      branches: {
        integrationBranch: 'development',
        releaseBranch: 'master',
      },
      history,
    };
  },

  async recordDeployment(
    actorUserId: string,
    input: CreateDeploymentRecordInput,
    requestId?: string,
  ) {
    const config = getConfig();
    return platformAdminRepository.createDeploymentRecord({
      environment: input.environment ?? config.DEPLOY_ENVIRONMENT,
      commitSha: input.commitSha,
      imageRegistry: input.imageRegistry,
      imageTag: input.imageTag,
      imageDigest: input.imageDigest ?? null,
      status: input.status,
      deployedBy: input.deployedBy ?? config.DEPLOYED_BY,
      rollbackFromId: input.rollbackFromId ?? null,
      smokeTestPassed: input.smokeTestPassed,
      notes: input.notes ?? null,
      healthSummary: input.healthSummary ?? {},
      actorUserId,
      requestId,
    });
  },
};
