import type { Prisma } from '@prisma/client';
import { FAULT_ACTIVE_STATUSES } from '@opspulse/shared-types';
import { prisma } from '../../infrastructure/database/prisma.js';

export const faultExperimentsRepository = {
  async listRuns(limit = 40) {
    return prisma.faultExperimentRun.findMany({
      orderBy: [{ createdAt: 'desc' }],
      take: limit,
      include: {
        initiatedByUser: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
          },
        },
        simulationRun: {
          select: {
            id: true,
            name: true,
            scenario: true,
            status: true,
          },
        },
      },
    });
  },

  async findById(runId: string) {
    return prisma.faultExperimentRun.findUnique({
      where: { id: runId },
      include: {
        initiatedByUser: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
          },
        },
        simulationRun: {
          select: {
            id: true,
            name: true,
            scenario: true,
            status: true,
          },
        },
      },
    });
  },

  async listRunAudits(runId: string) {
    return prisma.auditLog.findMany({
      where: {
        resourceType: 'fault_experiment_run',
        resourceId: runId,
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
      include: {
        actorUser: {
          select: { id: true, email: true, firstName: true, lastName: true },
        },
      },
    });
  },

  async countActiveRuns(): Promise<number> {
    return prisma.faultExperimentRun.count({
      where: {
        status: { in: [...FAULT_ACTIVE_STATUSES] },
      },
    });
  },

  async findActiveRuns() {
    return prisma.faultExperimentRun.findMany({
      where: {
        status: { in: [...FAULT_ACTIVE_STATUSES] },
      },
      orderBy: { startedAt: 'desc' },
    });
  },

  async findExpiredActiveRuns(now: Date) {
    return prisma.faultExperimentRun.findMany({
      where: {
        status: { in: [...FAULT_ACTIVE_STATUSES] },
        expiresAt: { lte: now },
      },
      orderBy: { expiresAt: 'asc' },
    });
  },

  async verifySimulationExists(simulationRunId: string): Promise<boolean> {
    const found = await prisma.simulationRun.findUnique({
      where: { id: simulationRunId },
      select: { id: true },
    });
    return Boolean(found);
  },

  async createActiveRun(params: {
    experimentKey: string;
    name: string;
    hypothesis: string;
    environment: string;
    actorUserId: string;
    simulationRunId: string | null;
    targetComponent: string;
    durationSeconds: number;
    maxDurationSeconds: number;
    parameters: Record<string, unknown>;
    baselineSnapshot: Record<string, unknown>;
    startedAt: Date;
    expiresAt: Date;
    requestId?: string;
  }) {
    return prisma.$transaction(async (tx) => {
      const run = await tx.faultExperimentRun.create({
        data: {
          experimentKey: params.experimentKey,
          name: params.name,
          hypothesis: params.hypothesis,
          environment: params.environment,
          status: 'RUNNING',
          initiatedByUserId: params.actorUserId,
          simulationRunId: params.simulationRunId,
          targetComponent: params.targetComponent,
          durationSeconds: params.durationSeconds,
          maxDurationSeconds: params.maxDurationSeconds,
          parameters: params.parameters as Prisma.InputJsonValue,
          resultSummary: {
            baseline: params.baselineSnapshot,
          } as Prisma.InputJsonValue,
          isSeededDemo: false,
          startedAt: params.startedAt,
          expiresAt: params.expiresAt,
        },
        include: {
          initiatedByUser: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
            },
          },
          simulationRun: {
            select: {
              id: true,
              name: true,
              scenario: true,
              status: true,
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId: null,
          actorUserId: params.actorUserId,
          actorType: 'PLATFORM_ADMIN',
          action: 'fault.experiment_started',
          resourceType: 'fault_experiment_run',
          resourceId: run.id,
          summary: `Started fault experiment "${params.name}" on ${params.targetComponent} (${params.durationSeconds}s, env=${params.environment})`,
          metadata: {
            experimentKey: params.experimentKey,
            environment: params.environment,
            targetComponent: params.targetComponent,
            durationSeconds: params.durationSeconds,
            parameters: params.parameters,
            simulationRunId: params.simulationRunId,
          } as Prisma.InputJsonValue,
          requestId: params.requestId ?? null,
        },
      });

      return run;
    });
  },

  async completeRun(params: {
    runId: string;
    finalStatus: 'COMPLETED' | 'EXPIRED';
    actorUserId: string | null;
    abortReason: string;
    resultSummary: Record<string, unknown>;
    endedAt: Date;
    auditAction: 'fault.experiment_stopped' | 'fault.experiment_expired';
    auditSummary: string;
    requestId?: string;
  }) {
    return prisma.$transaction(async (tx) => {
      const updated = await tx.faultExperimentRun.update({
        where: { id: params.runId },
        data: {
          status: params.finalStatus,
          abortReason: params.abortReason.slice(0, 240),
          resultSummary: params.resultSummary as Prisma.InputJsonValue,
          endedAt: params.endedAt,
        },
        include: {
          initiatedByUser: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
            },
          },
          simulationRun: {
            select: {
              id: true,
              name: true,
              scenario: true,
              status: true,
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId: null,
          actorUserId: params.actorUserId,
          actorType: params.actorUserId ? 'PLATFORM_ADMIN' : 'SYSTEM',
          action: params.auditAction,
          resourceType: 'fault_experiment_run',
          resourceId: params.runId,
          summary: params.auditSummary.slice(0, 400),
          metadata: {
            finalStatus: params.finalStatus,
            abortReason: params.abortReason,
          } as Prisma.InputJsonValue,
          requestId: params.requestId ?? null,
        },
      });

      return updated;
    });
  },

  async updateRecoveryVerification(params: {
    runId: string;
    actorUserId: string;
    resultSummary: Record<string, unknown>;
    summaryText: string;
    requestId?: string;
  }) {
    return prisma.$transaction(async (tx) => {
      const updated = await tx.faultExperimentRun.update({
        where: { id: params.runId },
        data: {
          resultSummary: params.resultSummary as Prisma.InputJsonValue,
        },
        include: {
          initiatedByUser: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
            },
          },
          simulationRun: {
            select: {
              id: true,
              name: true,
              scenario: true,
              status: true,
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId: null,
          actorUserId: params.actorUserId,
          actorType: 'PLATFORM_ADMIN',
          action: 'fault.experiment_verified',
          resourceType: 'fault_experiment_run',
          resourceId: params.runId,
          summary: params.summaryText.slice(0, 400),
          metadata: {
            recoveryCheck: params.resultSummary.recoveryCheck ?? null,
          } as Prisma.InputJsonValue,
          requestId: params.requestId ?? null,
        },
      });

      return updated;
    });
  },

  async stopAllActiveForKillSwitch(params: {
    actorUserId: string;
    active: boolean;
    reason: string;
    postSnapshot: Record<string, unknown>;
    requestId?: string;
  }) {
    return prisma.$transaction(async (tx) => {
      let stoppedCount = 0;
      if (params.active) {
        const activeRuns = await tx.faultExperimentRun.findMany({
          where: { status: { in: [...FAULT_ACTIVE_STATUSES] } },
        });
        const now = new Date();
        for (const run of activeRuns) {
          const prevSummary =
            typeof run.resultSummary === 'object' && run.resultSummary !== null
              ? (run.resultSummary as Record<string, unknown>)
              : {};
          await tx.faultExperimentRun.update({
            where: { id: run.id },
            data: {
              status: 'COMPLETED',
              abortReason: `Kill switch: ${params.reason}`.slice(0, 240),
              endedAt: now,
              resultSummary: {
                ...prevSummary,
                terminationMode: 'KILL_SWITCH',
                postExperiment: params.postSnapshot,
                recoveryCheck: {
                  passed: true,
                  verifiedAt: now.toISOString(),
                  summary: 'Emergency kill switch terminated the experiment and cleared runtime fault state.',
                },
              } as Prisma.InputJsonValue,
            },
          });
        }
        stoppedCount = activeRuns.length;
      }

      await tx.auditLog.create({
        data: {
          tenantId: null,
          actorUserId: params.actorUserId,
          actorType: 'PLATFORM_ADMIN',
          action: params.active ? 'fault.kill_switch_activated' : 'fault.kill_switch_cleared',
          resourceType: 'fault_experiment_control',
          summary: params.active
            ? `Activated emergency fault kill switch (${stoppedCount} active runs terminated): ${params.reason}`
            : `Cleared emergency fault kill switch: ${params.reason}`,
          metadata: {
            active: params.active,
            stoppedCount,
            reason: params.reason,
          } as Prisma.InputJsonValue,
          requestId: params.requestId ?? null,
        },
      });

      return { stoppedCount };
    });
  },

  async recordRejectedAttempt(params: {
    actorUserId: string;
    experimentKey: string;
    environment: string;
    reason: string;
    requestId?: string;
  }) {
    return prisma.auditLog.create({
      data: {
        tenantId: null,
        actorUserId: params.actorUserId,
        actorType: 'PLATFORM_ADMIN',
        action: 'fault.experiment_rejected',
        resourceType: 'fault_experiment_control',
        summary: `Rejected fault experiment "${params.experimentKey}" (${params.environment}): ${params.reason}`.slice(
          0,
          400,
        ),
        metadata: {
          experimentKey: params.experimentKey,
          environment: params.environment,
          reason: params.reason,
        } as Prisma.InputJsonValue,
        requestId: params.requestId ?? null,
      },
    });
  },
};
