import { createHash } from 'node:crypto';
import type { Prisma, TicketPriority, TicketStatus } from '@prisma/client';
import { createDomainEventEnvelope } from '@opspulse/event-contracts';
import type {
  AssignTicketInput,
  CreateTicketCommentInput,
  CreateTicketInput,
  TicketListQuery,
  UpdateTicketInput,
} from '@opspulse/validation';
import { ConflictError, NotFoundError, ValidationError } from '../../common/errors.js';
import { getPaginationOffset } from '../../common/pagination.js';
import { prisma } from '../../infrastructure/database/prisma.js';
import { getTelemetryTraceContext } from '../../infrastructure/telemetry/telemetry.js';
import { assertValidStatusTransition, computeSlaDueAt } from './tickets.domain.js';

const ticketSummaryInclude = {
  customer: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      company: true,
    },
  },
  team: {
    select: {
      id: true,
      name: true,
    },
  },
  assigneeMembership: {
    include: {
      user: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
        },
      },
    },
  },
  slaPolicy: {
    select: {
      id: true,
      name: true,
      priority: true,
      firstResponseTargetMinutes: true,
      resolutionTargetMinutes: true,
      businessHoursOnly: true,
    },
  },
  _count: {
    select: {
      comments: true,
    },
  },
} as const;

export function mapTicketSummary(
  row: Prisma.TicketGetPayload<{ include: typeof ticketSummaryInclude }>,
) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    ticketNumber: row.ticketNumber,
    customerId: row.customerId,
    customer: row.customer,
    subject: row.subject,
    description: row.description,
    status: row.status,
    priority: row.priority,
    category: row.category,
    teamId: row.teamId,
    team: row.team,
    assigneeUserId: row.assigneeUserId,
    createdByUserId: row.createdByUserId,
    assignee: row.assigneeMembership
      ? {
          id: row.assigneeMembership.user.id,
          firstName: row.assigneeMembership.user.firstName,
          lastName: row.assigneeMembership.user.lastName,
          email: row.assigneeMembership.user.email,
        }
      : null,
    slaPolicy: row.slaPolicy,
    dueAt: row.dueAt,
    firstResponseAt: row.firstResponseAt,
    resolvedAt: row.resolvedAt,
    closedAt: row.closedAt,
    commentCount: row._count.comments,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function hashPayload(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export const ticketsRepository = {
  async findMany(
    tenantId: string,
    query: TicketListQuery,
    restrictedCustomerId?: string | null,
  ) {
    const { skip, take } = getPaginationOffset(query.page, query.pageSize);

    const where: Prisma.TicketWhereInput = {
      tenantId,
      ...(restrictedCustomerId !== undefined
        ? { customerId: restrictedCustomerId ?? '00000000-0000-0000-0000-000000000000' }
        : query.customerId
          ? { customerId: query.customerId }
          : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
      ...(query.teamId ? { teamId: query.teamId } : {}),
      ...(query.assigneeUserId ? { assigneeUserId: query.assigneeUserId } : {}),
      ...(query.search
        ? {
            OR: [
              { ticketNumber: { contains: query.search, mode: 'insensitive' } },
              { subject: { contains: query.search, mode: 'insensitive' } },
              { category: { contains: query.search, mode: 'insensitive' } },
              {
                customer: {
                  OR: [
                    { firstName: { contains: query.search, mode: 'insensitive' } },
                    { lastName: { contains: query.search, mode: 'insensitive' } },
                    { email: { contains: query.search, mode: 'insensitive' } },
                  ],
                },
              },
            ],
          }
        : {}),
    };

    const orderBy: Prisma.TicketOrderByWithRelationInput = {
      [query.sortBy]: query.sortOrder,
    };

    const [rows, total] = await Promise.all([
      prisma.ticket.findMany({
        where,
        orderBy,
        skip,
        take,
        include: ticketSummaryInclude,
      }),
      prisma.ticket.count({ where }),
    ]);

    return {
      items: rows.map(mapTicketSummary),
      total,
    };
  },

  async findById(
    tenantId: string,
    ticketId: string,
    includeInternalComments: boolean,
  ) {
    const ticket = await prisma.ticket.findUnique({
      where: { tenantId_id: { tenantId, id: ticketId } },
      include: {
        ...ticketSummaryInclude,
        comments: {
          where: includeInternalComments ? undefined : { isInternal: false },
          orderBy: { createdAt: 'asc' },
          include: {
            authorUser: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },
        events: {
          orderBy: { occurredAt: 'asc' },
          include: {
            actorUser: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },
      },
    });

    if (!ticket) {
      return null;
    }

    return {
      ...mapTicketSummary(ticket),
      comments: ticket.comments,
      events: ticket.events,
    };
  },

  async create(params: {
    tenantId: string;
    actorUserId: string;
    actorType: 'user' | 'customer';
    customerId: string;
    requestId: string;
    idempotencyKey?: string;
    input: CreateTicketInput;
  }) {
    const {
      tenantId,
      actorUserId,
      actorType,
      customerId,
      requestId,
      idempotencyKey,
      input,
    } = params;
    const requestHash = hashPayload({ ...input, customerId });

    return prisma.$transaction(async (tx) => {
      if (idempotencyKey) {
        const existingIdem = await tx.idempotencyKey.findUnique({
          where: {
            tenantId_actorUserId_method_path_idempotencyKey: {
              tenantId,
              actorUserId,
              method: 'POST',
              path: '/api/v1/tickets',
              idempotencyKey,
            },
          },
        });

        if (existingIdem) {
          if (existingIdem.requestHash !== requestHash) {
            throw new ConflictError(
              'Idempotency-Key was already used with a different request payload.',
              'IDEMPOTENCY_KEY_CONFLICT',
            );
          }
          if (existingIdem.responseBody) {
            return {
              ticket: existingIdem.responseBody as unknown as ReturnType<typeof mapTicketSummary>,
              replayed: true,
            };
          }
        }
      }

      const customer = await tx.customer.findUnique({
        where: { tenantId_id: { tenantId, id: customerId } },
        select: { id: true, firstName: true, lastName: true },
      });
      if (!customer) {
        throw new NotFoundError('Customer not found within this tenant.');
      }

      if (input.teamId) {
        const team = await tx.team.findUnique({
          where: { tenantId_id: { tenantId, id: input.teamId } },
          select: { id: true },
        });
        if (!team) {
          throw new ValidationError('Specified team does not belong to this tenant.');
        }
      }

      if (input.assigneeUserId) {
        const assignee = await tx.membership.findUnique({
          where: { tenantId_userId: { tenantId, userId: input.assigneeUserId } },
          select: { id: true, status: true },
        });
        if (!assignee || assignee.status !== 'ACTIVE') {
          throw new ValidationError('Specified assignee is not an active member of this tenant.');
        }
      }

      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { settings: true },
      });
      const settingsObj =
        typeof tenant.settings === 'object' && tenant.settings !== null
          ? (tenant.settings as Record<string, unknown>)
          : {};
      const prefix =
        typeof settingsObj.ticketPrefix === 'string' && settingsObj.ticketPrefix.length > 0
          ? settingsObj.ticketPrefix
          : 'TCK';

      const existingCount = await tx.ticket.count({ where: { tenantId } });
      let seq = 1001 + existingCount;
      let ticketNumber = `${prefix}-${seq}`;
      while (
        await tx.ticket.findUnique({
          where: { tenantId_ticketNumber: { tenantId, ticketNumber } },
          select: { id: true },
        })
      ) {
        seq += 1;
        ticketNumber = `${prefix}-${seq}`;
      }

      const slaPolicy = await tx.slaPolicy.findUnique({
        where: {
          tenantId_priority: {
            tenantId,
            priority: input.priority as TicketPriority,
          },
        },
      });

      const createdAt = new Date();
      const dueAt = computeSlaDueAt(createdAt, slaPolicy);

      const ticket = await tx.ticket.create({
        data: {
          tenantId,
          ticketNumber,
          customerId,
          subject: input.subject,
          description: input.description,
          status: 'OPEN',
          priority: input.priority,
          category: input.category,
          teamId: input.teamId ?? null,
          assigneeUserId: input.assigneeUserId ?? null,
          createdByUserId: actorUserId,
          slaPolicyId: slaPolicy?.id ?? null,
          dueAt,
          createdAt,
        },
      });

      await tx.ticketEvent.create({
        data: {
          tenantId,
          ticketId: ticket.id,
          actorUserId,
          eventType: 'ticket.created',
          toState: {
            status: 'OPEN',
            priority: ticket.priority,
            teamId: ticket.teamId,
            assigneeUserId: ticket.assigneeUserId,
          },
          metadata: {
            ticketNumber: ticket.ticketNumber,
            category: ticket.category,
            requestId,
          },
        },
      });

      await tx.customerActivity.create({
        data: {
          tenantId,
          customerId,
          actorUserId,
          activityType: 'customer.ticket_created',
          description: `Opened ticket ${ticket.ticketNumber}: ${ticket.subject}`,
          metadata: {
            ticketId: ticket.id,
            ticketNumber: ticket.ticketNumber,
            priority: ticket.priority,
          },
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId,
          actorType: 'USER',
          action: 'ticket.created',
          resourceType: 'ticket',
          resourceId: ticket.id,
          summary: `Created ticket ${ticket.ticketNumber}: ${ticket.subject}`,
          metadata: {
            ticketNumber: ticket.ticketNumber,
            priority: ticket.priority,
          },
          requestId,
        },
      });

      const { traceparent } = getTelemetryTraceContext();
      const envelope = createDomainEventEnvelope({
        eventType: 'ticket.created',
        tenantId,
        aggregateType: 'ticket',
        aggregateId: ticket.id,
        correlationId: requestId,
        traceparent,
        actor: { type: actorType, id: actorUserId },
        data: {
          ticketId: ticket.id,
          ticketNumber: ticket.ticketNumber,
          customerId,
          priority: ticket.priority,
          status: ticket.status,
          teamId: ticket.teamId,
          assigneeUserId: ticket.assigneeUserId,
        },
      });

      await tx.outboxEvent.create({
        data: {
          id: envelope.eventId,
          tenantId,
          aggregateType: 'ticket',
          aggregateId: ticket.id,
          eventType: envelope.eventType,
          eventVersion: envelope.eventVersion,
          payload: envelope as unknown as Prisma.InputJsonValue,
          correlationId: requestId,
          causationId: traceparent ?? null,
          status: 'PENDING',
          destinationStates: { rabbitmq: 'pending', kafka: 'pending' },
        },
      });

      const full = await tx.ticket.findUniqueOrThrow({
        where: { id: ticket.id },
        include: ticketSummaryInclude,
      });

      const mapped = mapTicketSummary(full);

      if (idempotencyKey) {
        await tx.idempotencyKey.create({
          data: {
            tenantId,
            actorUserId,
            idempotencyKey,
            method: 'POST',
            path: '/api/v1/tickets',
            requestHash,
            responseStatus: 201,
            responseBody: mapped as unknown as Prisma.InputJsonValue,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });
      }

      return { ticket: mapped, replayed: false };
    });
  },

  async update(params: {
    tenantId: string;
    ticketId: string;
    actorUserId: string;
    requestId: string;
    input: UpdateTicketInput;
  }) {
    const { tenantId, ticketId, actorUserId, requestId, input } = params;

    return prisma.$transaction(async (tx) => {
      const existing = await tx.ticket.findUnique({
        where: { tenantId_id: { tenantId, id: ticketId } },
      });
      if (!existing) {
        throw new NotFoundError('Ticket not found.');
      }

      const nextStatus = (input.status ?? existing.status) as TicketStatus;
      if (input.status) {
        assertValidStatusTransition(existing.status as TicketStatus, nextStatus);
      }

      let slaUpdate: { slaPolicyId?: string | null; dueAt?: Date | null } = {};
      if (input.priority && input.priority !== existing.priority) {
        const policy = await tx.slaPolicy.findUnique({
          where: { tenantId_priority: { tenantId, priority: input.priority } },
        });
        slaUpdate = {
          slaPolicyId: policy?.id ?? null,
          dueAt: computeSlaDueAt(existing.createdAt, policy),
        };
      }

      const now = new Date();
      let resolvedAt = existing.resolvedAt;
      let closedAt = existing.closedAt;

      if (input.status === 'RESOLVED') {
        resolvedAt = now;
      } else if (input.status === 'CLOSED') {
        resolvedAt = existing.resolvedAt ?? now;
        closedAt = now;
      } else if (input.status === 'OPEN' || input.status === 'IN_PROGRESS') {
        resolvedAt = null;
        closedAt = null;
      }

      const updated = await tx.ticket.update({
        where: { tenantId_id: { tenantId, id: ticketId } },
        data: {
          ...(input.subject !== undefined ? { subject: input.subject } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...slaUpdate,
          resolvedAt,
          closedAt,
        },
      });

      const statusChanged = input.status !== undefined && input.status !== existing.status;
      await tx.ticketEvent.create({
        data: {
          tenantId,
          ticketId,
          actorUserId,
          eventType: statusChanged ? 'ticket.status_changed' : 'ticket.updated',
          fromState: { status: existing.status, priority: existing.priority },
          toState: { status: updated.status, priority: updated.priority },
          metadata: { updatedFields: Object.keys(input), requestId },
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId,
          actorType: 'USER',
          action: 'ticket.updated',
          resourceType: 'ticket',
          resourceId: ticketId,
          summary: `Updated ticket ${existing.ticketNumber}`,
          metadata: { updatedFields: Object.keys(input), status: updated.status },
          requestId,
        },
      });

      const full = await tx.ticket.findUniqueOrThrow({
        where: { id: ticketId },
        include: ticketSummaryInclude,
      });
      return mapTicketSummary(full);
    });
  },

  async assign(params: {
    tenantId: string;
    ticketId: string;
    actorUserId: string;
    requestId: string;
    input: AssignTicketInput;
  }) {
    const { tenantId, ticketId, actorUserId, requestId, input } = params;

    return prisma.$transaction(async (tx) => {
      const existing = await tx.ticket.findUnique({
        where: { tenantId_id: { tenantId, id: ticketId } },
      });
      if (!existing) {
        throw new NotFoundError('Ticket not found.');
      }

      if (input.teamId) {
        const team = await tx.team.findUnique({
          where: { tenantId_id: { tenantId, id: input.teamId } },
          select: { id: true },
        });
        if (!team) {
          throw new ValidationError('Specified team does not belong to this tenant.');
        }
      }

      if (input.assigneeUserId) {
        const assignee = await tx.membership.findUnique({
          where: { tenantId_userId: { tenantId, userId: input.assigneeUserId } },
          select: { id: true, status: true },
        });
        if (!assignee || assignee.status !== 'ACTIVE') {
          throw new ValidationError('Specified assignee is not an active member of this tenant.');
        }
      }

      const nextTeamId =
        input.teamId !== undefined ? input.teamId : existing.teamId;
      const nextAssigneeId =
        input.assigneeUserId !== undefined
          ? input.assigneeUserId
          : existing.assigneeUserId;

      await tx.ticket.update({
        where: { tenantId_id: { tenantId, id: ticketId } },
        data: {
          teamId: nextTeamId,
          assigneeUserId: nextAssigneeId,
        },
      });

      await tx.ticketEvent.create({
        data: {
          tenantId,
          ticketId,
          actorUserId,
          eventType: 'ticket.assigned',
          fromState: { teamId: existing.teamId, assigneeUserId: existing.assigneeUserId },
          toState: { teamId: nextTeamId, assigneeUserId: nextAssigneeId },
          metadata: { requestId },
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId,
          actorType: 'USER',
          action: 'ticket.assigned',
          resourceType: 'ticket',
          resourceId: ticketId,
          summary: `Assigned ticket ${existing.ticketNumber}`,
          metadata: { teamId: nextTeamId, assigneeUserId: nextAssigneeId },
          requestId,
        },
      });

      const { traceparent } = getTelemetryTraceContext();
      const envelope = createDomainEventEnvelope({
        eventType: 'ticket.assigned',
        tenantId,
        aggregateType: 'ticket',
        aggregateId: ticketId,
        correlationId: requestId,
        traceparent,
        actor: { type: 'user', id: actorUserId },
        data: {
          ticketId,
          ticketNumber: existing.ticketNumber,
          teamId: nextTeamId,
          assigneeUserId: nextAssigneeId,
        },
      });

      await tx.outboxEvent.create({
        data: {
          id: envelope.eventId,
          tenantId,
          aggregateType: 'ticket',
          aggregateId: ticketId,
          eventType: envelope.eventType,
          eventVersion: envelope.eventVersion,
          payload: envelope as unknown as Prisma.InputJsonValue,
          correlationId: requestId,
          causationId: traceparent ?? null,
          status: 'PENDING',
          destinationStates: { rabbitmq: 'pending', kafka: 'pending' },
        },
      });

      const full = await tx.ticket.findUniqueOrThrow({
        where: { id: ticketId },
        include: ticketSummaryInclude,
      });
      return mapTicketSummary(full);
    });
  },

  async addComment(params: {
    tenantId: string;
    ticketId: string;
    actorUserId: string;
    actorType: 'user' | 'customer';
    requestId: string;
    input: CreateTicketCommentInput;
  }) {
    const { tenantId, ticketId, actorUserId, actorType, requestId, input } = params;

    return prisma.$transaction(async (tx) => {
      const existing = await tx.ticket.findUnique({
        where: { tenantId_id: { tenantId, id: ticketId } },
      });
      if (!existing) {
        throw new NotFoundError('Ticket not found.');
      }

      const comment = await tx.ticketComment.create({
        data: {
          tenantId,
          ticketId,
          authorUserId: actorUserId,
          isInternal: input.isInternal,
          body: input.body,
        },
        include: {
          authorUser: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
            },
          },
        },
      });

      if (!input.isInternal && actorType === 'user' && !existing.firstResponseAt) {
        await tx.ticket.update({
          where: { tenantId_id: { tenantId, id: ticketId } },
          data: { firstResponseAt: new Date() },
        });
      }

      await tx.ticketEvent.create({
        data: {
          tenantId,
          ticketId,
          actorUserId,
          eventType: 'ticket.comment_added',
          metadata: {
            commentId: comment.id,
            isInternal: input.isInternal,
            requestId,
          },
        },
      });

      const { traceparent } = getTelemetryTraceContext();
      const envelope = createDomainEventEnvelope({
        eventType: 'ticket.comment_added',
        tenantId,
        aggregateType: 'ticket',
        aggregateId: ticketId,
        correlationId: requestId,
        traceparent,
        actor: { type: actorType, id: actorUserId },
        data: {
          ticketId,
          commentId: comment.id,
          isInternal: input.isInternal,
        },
      });

      await tx.outboxEvent.create({
        data: {
          id: envelope.eventId,
          tenantId,
          aggregateType: 'ticket',
          aggregateId: ticketId,
          eventType: envelope.eventType,
          eventVersion: envelope.eventVersion,
          payload: envelope as unknown as Prisma.InputJsonValue,
          correlationId: requestId,
          causationId: traceparent ?? null,
          status: 'PENDING',
          destinationStates: { rabbitmq: 'pending', kafka: 'pending' },
        },
      });

      return comment;
    });
  },

  async resolve(params: {
    tenantId: string;
    ticketId: string;
    actorUserId: string;
    requestId: string;
    resolutionNote?: string;
  }) {
    const { tenantId, ticketId, actorUserId, requestId, resolutionNote } = params;

    return prisma.$transaction(async (tx) => {
      const existing = await tx.ticket.findUnique({
        where: { tenantId_id: { tenantId, id: ticketId } },
      });
      if (!existing) {
        throw new NotFoundError('Ticket not found.');
      }

      assertValidStatusTransition(existing.status as TicketStatus, 'RESOLVED');

      const now = new Date();
      await tx.ticket.update({
        where: { tenantId_id: { tenantId, id: ticketId } },
        data: {
          status: 'RESOLVED',
          resolvedAt: now,
          firstResponseAt: existing.firstResponseAt ?? now,
        },
      });

      if (resolutionNote && resolutionNote.trim().length > 0) {
        await tx.ticketComment.create({
          data: {
            tenantId,
            ticketId,
            authorUserId: actorUserId,
            isInternal: false,
            body: resolutionNote.trim(),
          },
        });
      }

      await tx.ticketEvent.create({
        data: {
          tenantId,
          ticketId,
          actorUserId,
          eventType: 'ticket.resolved',
          fromState: { status: existing.status },
          toState: { status: 'RESOLVED' },
          metadata: { requestId },
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId,
          actorType: 'USER',
          action: 'ticket.resolved',
          resourceType: 'ticket',
          resourceId: ticketId,
          summary: `Resolved ticket ${existing.ticketNumber}`,
          metadata: { previousStatus: existing.status },
          requestId,
        },
      });

      const { traceparent } = getTelemetryTraceContext();
      const envelope = createDomainEventEnvelope({
        eventType: 'ticket.resolved',
        tenantId,
        aggregateType: 'ticket',
        aggregateId: ticketId,
        correlationId: requestId,
        traceparent,
        actor: { type: 'user', id: actorUserId },
        data: {
          ticketId,
          ticketNumber: existing.ticketNumber,
          resolvedAt: now.toISOString(),
        },
      });

      await tx.outboxEvent.create({
        data: {
          id: envelope.eventId,
          tenantId,
          aggregateType: 'ticket',
          aggregateId: ticketId,
          eventType: envelope.eventType,
          eventVersion: envelope.eventVersion,
          payload: envelope as unknown as Prisma.InputJsonValue,
          correlationId: requestId,
          causationId: traceparent ?? null,
          status: 'PENDING',
          destinationStates: { rabbitmq: 'pending', kafka: 'pending' },
        },
      });

      const full = await tx.ticket.findUniqueOrThrow({
        where: { id: ticketId },
        include: ticketSummaryInclude,
      });
      return mapTicketSummary(full);
    });
  },
};
