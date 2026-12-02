import { PERMISSIONS } from '@opspulse/shared-types';
import type {
  AssignTicketInput,
  CreateTicketCommentInput,
  CreateTicketInput,
  TicketListQuery,
  UpdateTicketInput,
} from '@opspulse/validation';
import { ForbiddenError, NotFoundError, ValidationError } from '../../common/errors.js';
import { buildPaginationMeta } from '../../common/pagination.js';
import { buildTenantCacheKey, cacheService } from '../../infrastructure/cache/cache.service.js';
import {
  enqueueNotificationJob,
  enqueueSlaTimerJob,
} from '../../infrastructure/jobs/queue-client.js';
import type { AuthContext } from '../auth/auth.types.js';
import { ticketsRepository } from './tickets.repository.js';

function isCustomerPortalOnly(auth: AuthContext): boolean {
  return (
    auth.roles.includes('CUSTOMER') &&
    !auth.permissions.includes(PERMISSIONS.TICKETS_UPDATE)
  );
}

export const ticketsService = {
  async listTickets(auth: AuthContext, query: TicketListQuery) {
    const tenantId = auth.tenantId!;
    const restrictedCustomerId = isCustomerPortalOnly(auth)
      ? auth.customerProfileId
      : undefined;

    const { items, total } = await ticketsRepository.findMany(
      tenantId,
      query,
      restrictedCustomerId,
    );

    return {
      items,
      pagination: buildPaginationMeta(query.page, query.pageSize, total),
    };
  },

  async getTicket(auth: AuthContext, ticketId: string) {
    const tenantId = auth.tenantId!;
    const includeInternal = auth.permissions.includes(PERMISSIONS.TICKETS_COMMENT_INTERNAL);

    const ticket = await ticketsRepository.findById(tenantId, ticketId, includeInternal);
    if (!ticket) {
      throw new NotFoundError('Ticket not found.');
    }

    if (isCustomerPortalOnly(auth) && ticket.customerId !== auth.customerProfileId) {
      throw new ForbiddenError('Customers can only view their own tickets.');
    }

    return ticket;
  },

  async createTicket(
    auth: AuthContext,
    input: CreateTicketInput,
    requestId: string,
    idempotencyKey?: string,
  ) {
    const tenantId = auth.tenantId!;
    const isCustomer = isCustomerPortalOnly(auth);

    let targetCustomerId = input.customerId;
    if (isCustomer) {
      if (!auth.customerProfileId) {
        throw new ForbiddenError('Customer profile is not linked to this account.');
      }
      if (input.customerId && input.customerId !== auth.customerProfileId) {
        throw new ForbiddenError('Customers can only create tickets for their own account.');
      }
      targetCustomerId = auth.customerProfileId;
    } else if (!targetCustomerId) {
      throw new ValidationError('customerId is required when creating a ticket as staff.', [
        { field: 'customerId', message: 'Select a customer for this ticket.' },
      ]);
    }

    if (isCustomer && (input.teamId || input.assigneeUserId)) {
      throw new ForbiddenError('Customers cannot assign tickets directly.');
    }

    const result = await ticketsRepository.create({
      tenantId,
      actorUserId: auth.userId,
      actorType: isCustomer ? 'customer' : 'user',
      customerId: targetCustomerId,
      requestId,
      idempotencyKey,
      input,
    });

    if (!result.replayed) {
      const createdTicket = result.ticket;
      await Promise.all([
        cacheService.invalidateKeys(
          buildTenantCacheKey(tenantId, `customer:${targetCustomerId}`),
          buildTenantCacheKey(tenantId, 'summary'),
        ),
        cacheService.invalidateTenantDashboard(tenantId),
      ]);

      // Schedule delayed SLA warning timer in BullMQ (non-blocking if Redis unavailable)
      if (createdTicket.dueAt) {
        const totalWindowMs =
          new Date(createdTicket.dueAt).getTime() - new Date(createdTicket.createdAt).getTime();
        const warningDelayMs = Math.max(5000, Math.round(totalWindowMs * 0.75));
        await enqueueSlaTimerJob(
          {
            stage: 'WARNING',
            idempotencyKey: `sla:WARNING:${createdTicket.id}`,
            tenantId,
            ticketId: createdTicket.id,
            ticketNumber: createdTicket.ticketNumber,
            priority: createdTicket.priority,
            dueAtIso: new Date(createdTicket.dueAt).toISOString(),
            correlationId: requestId,
          },
          warningDelayMs,
        );
      }

      if (createdTicket.assigneeUserId) {
        await enqueueNotificationJob({
          jobType: 'ticket.created',
          idempotencyKey: `notif:ticket.created:${createdTicket.id}:${createdTicket.assigneeUserId}`,
          tenantId,
          recipientUserId: createdTicket.assigneeUserId,
          ticketId: createdTicket.id,
          ticketNumber: createdTicket.ticketNumber,
          subject: `New ticket ${createdTicket.ticketNumber}: ${createdTicket.subject}`,
          message: `Ticket ${createdTicket.ticketNumber} (${createdTicket.priority}) was created and assigned to you.`,
          correlationId: requestId,
          sendEmail: true,
        });
      }
    }

    return result;
  },

  async updateTicket(
    auth: AuthContext,
    ticketId: string,
    input: UpdateTicketInput,
    requestId: string,
  ) {
    const tenantId = auth.tenantId!;
    const updated = await ticketsRepository.update({
      tenantId,
      ticketId,
      actorUserId: auth.userId,
      requestId,
      input,
    });

    await Promise.all([
      cacheService.invalidateKeys(buildTenantCacheKey(tenantId, `customer:${updated.customerId}`)),
      cacheService.invalidateTenantDashboard(tenantId),
    ]);

    return updated;
  },

  async assignTicket(
    auth: AuthContext,
    ticketId: string,
    input: AssignTicketInput,
    requestId: string,
  ) {
    const tenantId = auth.tenantId!;
    const assigned = await ticketsRepository.assign({
      tenantId,
      ticketId,
      actorUserId: auth.userId,
      requestId,
      input,
    });

    await cacheService.invalidateTenantDashboard(tenantId);

    if (assigned.assigneeUserId) {
      await enqueueNotificationJob({
        jobType: 'ticket.assigned',
        idempotencyKey: `notif:ticket.assigned:${assigned.id}:${assigned.assigneeUserId}:${requestId}`,
        tenantId,
        recipientUserId: assigned.assigneeUserId,
        ticketId: assigned.id,
        ticketNumber: assigned.ticketNumber,
        subject: `Ticket ${assigned.ticketNumber} assigned to you`,
        message: `You have been assigned to ticket ${assigned.ticketNumber}: ${assigned.subject}.`,
        correlationId: requestId,
        sendEmail: true,
      });
    }

    return assigned;
  },

  async addComment(
    auth: AuthContext,
    ticketId: string,
    input: CreateTicketCommentInput,
    requestId: string,
  ) {
    const tenantId = auth.tenantId!;
    const includeInternal = auth.permissions.includes(PERMISSIONS.TICKETS_COMMENT_INTERNAL);

    if (input.isInternal && !includeInternal) {
      throw new ForbiddenError('You do not have permission to post internal notes.');
    }

    const existing = await ticketsRepository.findById(tenantId, ticketId, includeInternal);
    if (!existing) {
      throw new NotFoundError('Ticket not found.');
    }

    const isCustomer = isCustomerPortalOnly(auth);
    if (isCustomer && existing.customerId !== auth.customerProfileId) {
      throw new ForbiddenError('Customers can only comment on their own tickets.');
    }

    const comment = await ticketsRepository.addComment({
      tenantId,
      ticketId,
      actorUserId: auth.userId,
      actorType: isCustomer ? 'customer' : 'user',
      requestId,
      input,
    });

    await cacheService.invalidateTenantDashboard(tenantId);

    // Notify assignee if a customer replied, or notify creator if staff posted a public reply
    const recipientUserId = isCustomer
      ? existing.assigneeUserId
      : !input.isInternal && existing.createdByUserId !== auth.userId
        ? existing.createdByUserId
        : null;

    if (recipientUserId && recipientUserId !== auth.userId) {
      await enqueueNotificationJob({
        jobType: 'ticket.comment_added',
        idempotencyKey: `notif:ticket.comment_added:${comment.id}:${recipientUserId}`,
        tenantId,
        recipientUserId,
        ticketId: existing.id,
        ticketNumber: existing.ticketNumber,
        subject: `New reply on ${existing.ticketNumber}`,
        message: `A new reply was posted on ticket ${existing.ticketNumber}: ${existing.subject}.`,
        correlationId: requestId,
        sendEmail: true,
      });
    }

    return comment;
  },

  async resolveTicket(
    auth: AuthContext,
    ticketId: string,
    resolutionNote: string | undefined,
    requestId: string,
  ) {
    const tenantId = auth.tenantId!;
    const resolved = await ticketsRepository.resolve({
      tenantId,
      ticketId,
      actorUserId: auth.userId,
      requestId,
      resolutionNote,
    });

    await Promise.all([
      cacheService.invalidateKeys(buildTenantCacheKey(tenantId, `customer:${resolved.customerId}`)),
      cacheService.invalidateTenantDashboard(tenantId),
    ]);

    if (resolved.createdByUserId && resolved.createdByUserId !== auth.userId) {
      await enqueueNotificationJob({
        jobType: 'ticket.resolved',
        idempotencyKey: `notif:ticket.resolved:${resolved.id}:${resolved.createdByUserId}:${requestId}`,
        tenantId,
        recipientUserId: resolved.createdByUserId,
        ticketId: resolved.id,
        ticketNumber: resolved.ticketNumber,
        subject: `Ticket ${resolved.ticketNumber} has been resolved`,
        message: `Your ticket "${resolved.subject}" has been marked RESOLVED.`,
        correlationId: requestId,
        sendEmail: true,
      });
    }

    return resolved;
  },
};
