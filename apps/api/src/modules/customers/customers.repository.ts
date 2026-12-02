import type { Prisma } from '@prisma/client';
import type {
  CreateCustomerInput,
  CustomerListQuery,
  UpdateCustomerInput,
} from '@opspulse/validation';
import { createDomainEventEnvelope } from '@opspulse/event-contracts';
import { getPaginationOffset } from '../../common/pagination.js';
import { prisma } from '../../infrastructure/database/prisma.js';
import { getTelemetryTraceContext } from '../../infrastructure/telemetry/telemetry.js';

const customerInclude = {
  ownerMembership: {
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
  tagAssignments: {
    include: {
      tag: {
        select: {
          id: true,
          name: true,
          color: true,
        },
      },
    },
  },
  _count: {
    select: {
      tickets: true,
    },
  },
} as const;

export function mapCustomerSummary(
  row: Prisma.CustomerGetPayload<{ include: typeof customerInclude }>,
) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    phone: row.phone,
    company: row.company,
    status: row.status,
    source: row.source,
    ownerUserId: row.ownerUserId,
    owner: row.ownerMembership
      ? {
          id: row.ownerMembership.user.id,
          firstName: row.ownerMembership.user.firstName,
          lastName: row.ownerMembership.user.lastName,
          email: row.ownerMembership.user.email,
        }
      : null,
    portalUserId: row.portalUserId,
    notes: row.notes,
    tags: row.tagAssignments.map((ta) => ta.tag),
    ticketCount: row._count.tickets,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const customersRepository = {
  async verifyTenantMember(tenantId: string, userId: string): Promise<boolean> {
    const membership = await prisma.membership.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
      select: { id: true, status: true },
    });
    return membership !== null && membership.status === 'ACTIVE';
  },

  async findMany(
    tenantId: string,
    query: CustomerListQuery,
    restrictedCustomerId?: string | null,
  ) {
    const { skip, take } = getPaginationOffset(query.page, query.pageSize);

    const where: Prisma.CustomerWhereInput = {
      tenantId,
      ...(restrictedCustomerId !== undefined
        ? { id: restrictedCustomerId ?? '00000000-0000-0000-0000-000000000000' }
        : {}),
      ...(query.status
        ? { status: query.status }
        : !query.includeArchived
          ? { status: { not: 'ARCHIVED' } }
          : {}),
      ...(query.source ? { source: query.source } : {}),
      ...(query.tag
        ? {
            tagAssignments: {
              some: {
                tag: {
                  name: { equals: query.tag, mode: 'insensitive' },
                },
              },
            },
          }
        : {}),
      ...(query.search
        ? {
            OR: [
              { firstName: { contains: query.search, mode: 'insensitive' } },
              { lastName: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              { company: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const orderBy: Prisma.CustomerOrderByWithRelationInput = {
      [query.sortBy]: query.sortOrder,
    };

    const [rows, total] = await Promise.all([
      prisma.customer.findMany({
        where,
        orderBy,
        skip,
        take,
        include: customerInclude,
      }),
      prisma.customer.count({ where }),
    ]);

    return {
      items: rows.map(mapCustomerSummary),
      total,
    };
  },

  async findById(tenantId: string, customerId: string) {
    const customer = await prisma.customer.findUnique({
      where: { tenantId_id: { tenantId, id: customerId } },
      include: {
        ...customerInclude,
        activities: {
          orderBy: { occurredAt: 'desc' },
          take: 25,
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
        tickets: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            ticketNumber: true,
            subject: true,
            status: true,
            priority: true,
            createdAt: true,
          },
        },
      },
    });

    if (!customer) {
      return null;
    }

    return {
      ...mapCustomerSummary(customer),
      activities: customer.activities,
      recentTickets: customer.tickets,
    };
  },

  async findActivities(tenantId: string, customerId: string) {
    return prisma.customerActivity.findMany({
      where: { tenantId, customerId },
      orderBy: { occurredAt: 'desc' },
      take: 50,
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
    });
  },

  async create(params: {
    tenantId: string;
    actorUserId: string;
    requestId: string;
    input: CreateCustomerInput;
  }) {
    const { tenantId, actorUserId, requestId, input } = params;

    return prisma.$transaction(async (tx) => {
      const customer = await tx.customer.create({
        data: {
          tenantId,
          firstName: input.firstName,
          lastName: input.lastName,
          email: input.email.toLowerCase(),
          phone: input.phone ?? null,
          company: input.company ?? null,
          status: input.status,
          source: input.source,
          ownerUserId: input.ownerUserId ?? actorUserId,
          notes: input.notes ?? null,
        },
      });

      if (input.tags && input.tags.length > 0) {
        for (const tagName of input.tags) {
          const tag = await tx.customerTag.upsert({
            where: { tenantId_name: { tenantId, name: tagName } },
            update: {},
            create: {
              tenantId,
              name: tagName,
              color: '#4f46e5',
            },
          });

          await tx.customerTagAssignment.create({
            data: {
              tenantId,
              customerId: customer.id,
              tagId: tag.id,
            },
          });
        }
      }

      await tx.customerActivity.create({
        data: {
          tenantId,
          customerId: customer.id,
          actorUserId,
          activityType: 'customer.created',
          description: `Customer profile created (${input.source})`,
          metadata: { status: input.status, source: input.source },
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId,
          actorType: 'USER',
          action: 'customer.created',
          resourceType: 'customer',
          resourceId: customer.id,
          summary: `Created customer ${customer.firstName} ${customer.lastName}`,
          metadata: { status: customer.status, source: customer.source },
          requestId,
        },
      });

      const { traceparent } = getTelemetryTraceContext();
      const envelope = createDomainEventEnvelope({
        eventType: 'customer.created',
        tenantId,
        aggregateType: 'customer',
        aggregateId: customer.id,
        correlationId: requestId,
        traceparent,
        actor: { type: 'user', id: actorUserId },
        data: {
          customerId: customer.id,
          status: customer.status,
          source: customer.source,
        },
      });

      await tx.outboxEvent.create({
        data: {
          id: envelope.eventId,
          tenantId,
          aggregateType: 'customer',
          aggregateId: customer.id,
          eventType: envelope.eventType,
          eventVersion: envelope.eventVersion,
          payload: envelope as unknown as Prisma.InputJsonValue,
          correlationId: requestId,
          causationId: traceparent ?? null,
          status: 'PENDING',
          destinationStates: { rabbitmq: 'pending', kafka: 'pending' },
        },
      });

      const full = await tx.customer.findUniqueOrThrow({
        where: { id: customer.id },
        include: customerInclude,
      });

      return mapCustomerSummary(full);
    });
  },

  async update(params: {
    tenantId: string;
    customerId: string;
    actorUserId: string;
    requestId: string;
    previousStatus: string;
    input: UpdateCustomerInput;
  }) {
    const { tenantId, customerId, actorUserId, requestId, previousStatus, input } = params;

    return prisma.$transaction(async (tx) => {
      const updated = await tx.customer.update({
        where: { tenantId_id: { tenantId, id: customerId } },
        data: {
          ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
          ...(input.lastName !== undefined ? { lastName: input.lastName } : {}),
          ...(input.email !== undefined ? { email: input.email.toLowerCase() } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.company !== undefined ? { company: input.company } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.source !== undefined ? { source: input.source } : {}),
          ...(input.ownerUserId !== undefined ? { ownerUserId: input.ownerUserId } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(input.status !== undefined && input.status !== 'ARCHIVED'
            ? { archivedAt: null }
            : {}),
        },
      });

      if (input.tags !== undefined) {
        await tx.customerTagAssignment.deleteMany({
          where: { tenantId, customerId },
        });
        for (const tagName of input.tags) {
          const tag = await tx.customerTag.upsert({
            where: { tenantId_name: { tenantId, name: tagName } },
            update: {},
            create: { tenantId, name: tagName, color: '#4f46e5' },
          });
          await tx.customerTagAssignment.create({
            data: { tenantId, customerId, tagId: tag.id },
          });
        }
      }

      const statusChanged = input.status !== undefined && input.status !== previousStatus;
      await tx.customerActivity.create({
        data: {
          tenantId,
          customerId,
          actorUserId,
          activityType: statusChanged ? 'customer.status_changed' : 'customer.updated',
          description: statusChanged
            ? `Customer status changed from ${previousStatus} to ${updated.status}`
            : 'Customer profile details updated',
          metadata: {
            updatedFields: Object.keys(input),
          },
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId,
          actorType: 'USER',
          action: 'customer.updated',
          resourceType: 'customer',
          resourceId: customerId,
          summary: `Updated customer ${updated.firstName} ${updated.lastName}`,
          metadata: { updatedFields: Object.keys(input) },
          requestId,
        },
      });

      const { traceparent } = getTelemetryTraceContext();
      const envelope = createDomainEventEnvelope({
        eventType: 'customer.updated',
        tenantId,
        aggregateType: 'customer',
        aggregateId: customerId,
        correlationId: requestId,
        traceparent,
        actor: { type: 'user', id: actorUserId },
        data: {
          customerId,
          updatedFields: Object.keys(input),
        },
      });

      await tx.outboxEvent.create({
        data: {
          id: envelope.eventId,
          tenantId,
          aggregateType: 'customer',
          aggregateId: customerId,
          eventType: envelope.eventType,
          eventVersion: envelope.eventVersion,
          payload: envelope as unknown as Prisma.InputJsonValue,
          correlationId: requestId,
          causationId: traceparent ?? null,
          status: 'PENDING',
          destinationStates: { rabbitmq: 'pending', kafka: 'pending' },
        },
      });

      const full = await tx.customer.findUniqueOrThrow({
        where: { id: customerId },
        include: customerInclude,
      });

      return mapCustomerSummary(full);
    });
  },

  async archive(params: {
    tenantId: string;
    customerId: string;
    actorUserId: string;
    requestId: string;
  }) {
    const { tenantId, customerId, actorUserId, requestId } = params;

    return prisma.$transaction(async (tx) => {
      const archived = await tx.customer.update({
        where: { tenantId_id: { tenantId, id: customerId } },
        data: {
          status: 'ARCHIVED',
          archivedAt: new Date(),
        },
      });

      await tx.customerActivity.create({
        data: {
          tenantId,
          customerId,
          actorUserId,
          activityType: 'customer.archived',
          description: 'Customer profile archived',
          metadata: {},
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId,
          actorType: 'USER',
          action: 'customer.archived',
          resourceType: 'customer',
          resourceId: customerId,
          summary: `Archived customer ${archived.firstName} ${archived.lastName}`,
          metadata: {},
          requestId,
        },
      });

      const { traceparent } = getTelemetryTraceContext();
      const envelope = createDomainEventEnvelope({
        eventType: 'customer.archived',
        tenantId,
        aggregateType: 'customer',
        aggregateId: customerId,
        correlationId: requestId,
        traceparent,
        actor: { type: 'user', id: actorUserId },
        data: { customerId },
      });

      await tx.outboxEvent.create({
        data: {
          id: envelope.eventId,
          tenantId,
          aggregateType: 'customer',
          aggregateId: customerId,
          eventType: envelope.eventType,
          eventVersion: envelope.eventVersion,
          payload: envelope as unknown as Prisma.InputJsonValue,
          correlationId: requestId,
          causationId: traceparent ?? null,
          status: 'PENDING',
          destinationStates: { rabbitmq: 'pending', kafka: 'pending' },
        },
      });

      const full = await tx.customer.findUniqueOrThrow({
        where: { id: customerId },
        include: customerInclude,
      });

      return mapCustomerSummary(full);
    });
  },
};
