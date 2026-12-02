import type { Prisma, SimulationTrafficProfile } from '@prisma/client';
import { SIMULATION_ACTIVE_STATUSES } from '@opspulse/shared-types';
import { prisma } from '../../infrastructure/database/prisma.js';

export const simulationsRepository = {
  async listRunsAndExperiments() {
    const [runs, faultExperiments] = await Promise.all([
      prisma.simulationRun.findMany({
        orderBy: { createdAt: 'desc' },
        take: 30,
        include: {
          tenant: { select: { id: true, name: true, slug: true } },
          initiatedByUser: {
            select: { id: true, email: true, firstName: true, lastName: true },
          },
          requests: {
            orderBy: { occurredAt: 'desc' },
            take: 15,
          },
        },
      }),
      prisma.faultExperimentRun.findMany({
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: {
          initiatedByUser: {
            select: { id: true, email: true, firstName: true, lastName: true },
          },
        },
      }),
    ]);

    return { runs, faultExperiments };
  },

  async findById(runId: string) {
    return prisma.simulationRun.findUnique({
      where: { id: runId },
      include: {
        tenant: { select: { id: true, name: true, slug: true } },
        initiatedByUser: {
          select: { id: true, email: true, firstName: true, lastName: true },
        },
        requests: {
          orderBy: { occurredAt: 'desc' },
          take: 60,
        },
      },
    });
  },

  async countActiveRuns(): Promise<number> {
    return prisma.simulationRun.count({
      where: {
        status: {
          in: [...SIMULATION_ACTIVE_STATUSES],
        },
      },
    });
  },

  async createQueuedRun(params: {
    actorUserId: string;
    environment: string;
    name: string;
    scenario: string;
    trafficProfile: SimulationTrafficProfile;
    virtualUsers: number;
    targetRps: number;
    rampUpSeconds: number;
    durationSeconds: number;
    personaMix: Record<string, number>;
    config: Prisma.InputJsonValue;
    requestId?: string;
  }) {
    return prisma.$transaction(async (tx) => {
      const created = await tx.simulationRun.create({
        data: {
          initiatedByUserId: params.actorUserId,
          environment: params.environment,
          name: params.name,
          scenario: params.scenario,
          status: 'CREATED',
          trafficProfile: params.trafficProfile,
          virtualUsers: params.virtualUsers,
          targetRps: params.targetRps,
          rampUpSeconds: params.rampUpSeconds,
          durationSeconds: params.durationSeconds,
          personaMix: params.personaMix,
          config: params.config,
          isSeededDemo: false,
        },
      });

      const validating = await tx.simulationRun.update({
        where: { id: created.id },
        data: { status: 'VALIDATING' },
      });

      const queued = await tx.simulationRun.update({
        where: { id: validating.id },
        data: { status: 'QUEUED' },
        include: {
          tenant: { select: { id: true, name: true, slug: true } },
          initiatedByUser: {
            select: { id: true, email: true, firstName: true, lastName: true },
          },
          requests: true,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: params.actorUserId,
          actorType: 'PLATFORM_ADMIN',
          action: 'simulation.started',
          resourceType: 'simulation_run',
          resourceId: queued.id,
          summary: `Queued simulation "${queued.name}" (${queued.scenario}, ${queued.trafficProfile}, ${queued.virtualUsers} VUs, ${queued.targetRps} req/s, ${queued.durationSeconds}s)`,
          metadata: {
            environment: params.environment,
            scenario: queued.scenario,
            trafficProfile: queued.trafficProfile,
            virtualUsers: queued.virtualUsers,
            targetRps: queued.targetRps,
            durationSeconds: queued.durationSeconds,
          },
          requestId: params.requestId,
        },
      });

      return queued;
    });
  },

  async markStoppingOrCancelled(params: {
    runId: string;
    currentStatus: string;
    actorUserId: string;
    reason: string;
    requestId?: string;
  }) {
    return prisma.$transaction(async (tx) => {
      const canCancelImmediately =
        params.currentStatus === 'CREATED' ||
        params.currentStatus === 'VALIDATING' ||
        params.currentStatus === 'QUEUED';

      const updated = await tx.simulationRun.update({
        where: { id: params.runId },
        data: canCancelImmediately
          ? {
              status: 'CANCELLED',
              stopReason: params.reason,
              endedAt: new Date(),
            }
          : {
              status: 'STOPPING',
              stopReason: params.reason,
            },
        include: {
          tenant: { select: { id: true, name: true, slug: true } },
          initiatedByUser: {
            select: { id: true, email: true, firstName: true, lastName: true },
          },
          requests: {
            orderBy: { occurredAt: 'desc' },
            take: 25,
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: params.actorUserId,
          actorType: 'PLATFORM_ADMIN',
          action: 'simulation.stopped',
          resourceType: 'simulation_run',
          resourceId: updated.id,
          summary: `Requested stop for simulation "${updated.name}" (${updated.status}): ${params.reason}`,
          metadata: {
            previousStatus: params.currentStatus,
            newStatus: updated.status,
            reason: params.reason,
          },
          requestId: params.requestId,
        },
      });

      return updated;
    });
  },

  async stopAllActiveForKillSwitch(params: {
    actorUserId: string;
    active: boolean;
    reason: string;
    requestId?: string;
  }) {
    return prisma.$transaction(async (tx) => {
      let stoppedCount = 0;

      if (params.active) {
        const queuedCancel = await tx.simulationRun.updateMany({
          where: { status: { in: ['CREATED', 'VALIDATING', 'QUEUED'] } },
          data: {
            status: 'CANCELLED',
            stopReason: params.reason,
            endedAt: new Date(),
          },
        });

        const runningStop = await tx.simulationRun.updateMany({
          where: { status: 'RUNNING' },
          data: {
            status: 'STOPPING',
            stopReason: params.reason,
          },
        });

        stoppedCount = queuedCancel.count + runningStop.count;
      }

      await tx.auditLog.create({
        data: {
          actorUserId: params.actorUserId,
          actorType: 'PLATFORM_ADMIN',
          action: params.active
            ? 'simulation.kill_switch.activated'
            : 'simulation.kill_switch.cleared',
          resourceType: 'simulation_control',
          summary: params.active
            ? `Emergency global simulation kill switch ACTIVATED (${stoppedCount} active run(s) signalled): ${params.reason}`
            : `Emergency global simulation kill switch CLEARED: ${params.reason}`,
          metadata: {
            active: params.active,
            reason: params.reason,
            stoppedCount,
          },
          requestId: params.requestId,
        },
      });

      return { stoppedCount };
    });
  },
};
