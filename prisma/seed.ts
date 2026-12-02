import { createHash } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import argon2 from 'argon2';
import {
  PrismaClient,
  type AuthScope,
  type CustomerSource,
  type CustomerStatus,
  type Prisma,
  type TicketPriority,
  type TicketStatus,
} from '@prisma/client';
import {
  ALL_PERMISSIONS,
  ROLE_PERMISSIONS_MAP,
  type RoleCode,
} from '@opspulse/shared-types';

loadDotenv();

const prisma = new PrismaClient();

function deterministicUuid(key: string): string {
  const hash = createHash('sha256').update(`opspulse-seed:${key}`).digest();
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x40;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}

function hoursAgo(hours: number): Date {
  return new Date(Date.now() - hours * 60 * 60 * 1000);
}

function minutesFrom(base: Date, minutes: number): Date {
  return new Date(base.getTime() + minutes * 60 * 1000);
}

interface TenantSeedSpec {
  key: string;
  name: string;
  slug: string;
  domain: string;
  plan: string;
  ticketPrefix: string;
  timezone: string;
  slaConfig: Array<{
    priority: TicketPriority;
    name: string;
    firstResponseMinutes: number;
    resolutionMinutes: number;
    businessHoursOnly: boolean;
  }>;
  customerCompanies: string[];
  customerNames: Array<[string, string]>;
}

const TENANT_SPECS: TenantSeedSpec[] = [
  {
    key: 'acme',
    name: 'Acme Support Solutions',
    slug: 'acme',
    domain: 'acme.opspulse.local',
    plan: 'enterprise',
    ticketPrefix: 'ACM',
    timezone: 'UTC',
    slaConfig: [
      { priority: 'URGENT', name: 'Enterprise Urgent 24/7', firstResponseMinutes: 15, resolutionMinutes: 120, businessHoursOnly: false },
      { priority: 'HIGH', name: 'Enterprise High 24/7', firstResponseMinutes: 60, resolutionMinutes: 480, businessHoursOnly: false },
      { priority: 'MEDIUM', name: 'Enterprise Standard', firstResponseMinutes: 240, resolutionMinutes: 1440, businessHoursOnly: true },
      { priority: 'LOW', name: 'Enterprise Low', firstResponseMinutes: 480, resolutionMinutes: 4320, businessHoursOnly: true },
    ],
    customerCompanies: [
      'Vertex Cloud Systems',
      'Cobalt Analytics',
      'Keystone Logistics',
      'Redwood Financial',
      'Harborline Health',
      'Summit Robotics',
    ],
    customerNames: [
      ['Elena', 'Vance'],
      ['Marcus', 'Sterling'],
      ['Priya', 'Nair'],
      ['Daniel', 'Kowalski'],
      ['Sofia', 'Alvarez'],
      ['Noah', 'Bennett'],
      ['Hannah', 'Kim'],
      ['Lucas', 'Moreau'],
      ['Amina', 'Hassan'],
      ['Owen', 'Gallagher'],
      ['Claire', 'Dubois'],
      ['Ravi', 'Patel'],
      ['Grace', 'Lindqvist'],
      ['Julian', 'Mercer'],
      ['Maya', 'Takahashi'],
      ['Ethan', 'Brooks'],
      ['Nadia', 'Petrova'],
      ['Samuel', 'Okafor'],
    ],
  },
  {
    key: 'northstar',
    name: 'Northstar Commerce',
    slug: 'northstar',
    domain: 'northstar.opspulse.local',
    plan: 'growth',
    ticketPrefix: 'NST',
    timezone: 'America/New_York',
    slaConfig: [
      { priority: 'URGENT', name: 'Commerce Urgent', firstResponseMinutes: 20, resolutionMinutes: 180, businessHoursOnly: false },
      { priority: 'HIGH', name: 'Commerce High', firstResponseMinutes: 90, resolutionMinutes: 600, businessHoursOnly: true },
      { priority: 'MEDIUM', name: 'Commerce Standard', firstResponseMinutes: 300, resolutionMinutes: 1440, businessHoursOnly: true },
      { priority: 'LOW', name: 'Commerce Low', firstResponseMinutes: 600, resolutionMinutes: 4320, businessHoursOnly: true },
    ],
    customerCompanies: [
      'Loom & Barrel Co.',
      'Evergreen Apparel',
      'Cascade Outfitters',
      'Boreal Goods',
      'Mercantile Hub',
      'Kestrel Retail',
    ],
    customerNames: [
      ['Chloe', 'Whitman'],
      ['Liam', 'Henderson'],
      ['Zara', 'Siddiqui'],
      ['Isaac', 'Goldstein'],
      ['Tessa', 'Delgado'],
      ['Caleb', 'Foster'],
      ['Sienna', 'park'],
      ['Victor', 'Novak'],
      ['Fatima', 'Zahra'],
      ['Gavin', 'Reeves'],
      ['Leah', 'Sato'],
      ['Connor', 'McAllister'],
      ['Iris', 'Vogel'],
      ['Mateo', 'Rojas'],
      ['Ruby', 'Sandoval'],
      ['Declan', 'Byrne'],
      ['Ananya', 'Deshmukh'],
      ['Henry', 'Chambers'],
    ],
  },
  {
    key: 'brightpath',
    name: 'BrightPath Services',
    slug: 'brightpath',
    domain: 'brightpath.opspulse.local',
    plan: 'scale',
    ticketPrefix: 'BPS',
    timezone: 'Europe/London',
    slaConfig: [
      { priority: 'URGENT', name: 'Scale Critical 24/7', firstResponseMinutes: 15, resolutionMinutes: 120, businessHoursOnly: false },
      { priority: 'HIGH', name: 'Scale High', firstResponseMinutes: 60, resolutionMinutes: 480, businessHoursOnly: true },
      { priority: 'MEDIUM', name: 'Scale Medium', firstResponseMinutes: 240, resolutionMinutes: 1440, businessHoursOnly: true },
      { priority: 'LOW', name: 'Scale Low', firstResponseMinutes: 480, resolutionMinutes: 4320, businessHoursOnly: true },
    ],
    customerCompanies: [
      'Silverline Advisory',
      'Oakbridge Consulting',
      'Crestview Partners',
      'Aurelia Legal Tech',
      'Beacon Compliance',
      'Vanguard Operations',
    ],
    customerNames: [
      ['Amelia', 'Thornton'],
      ['Oliver', 'Finch'],
      ['Meera', 'Krishnan'],
      ['Sebastian', 'Weber'],
      ['Layla', 'Mansour'],
      ['Felix', 'Lindholm'],
      ['Audrey', 'Beaumont'],
      ['Kieran', 'Doyle'],
      ['Yuki', 'Watanabe'],
      ['Benjamin', 'Cross'],
      ['Eva', 'Kovac'],
      ['Tariq', 'Al-Mansoor'],
      ['Helena', 'Costa'],
      ['Arthur', 'Pendleton'],
      ['Nina', 'Sorensen'],
      ['David', 'Mendoza'],
      ['Clara', 'Hofmann'],
      ['Jude', 'Ashton'],
    ],
  },
];

const TICKET_TEMPLATES: Array<{
  subject: string;
  description: string;
  category: string;
  priority: TicketPriority;
  status: TicketStatus;
}> = [
  {
    subject: 'Unable to access my account after password reset',
    description: 'Customer reports receiving an expired token message immediately after completing the password reset link.',
    category: 'Authentication',
    priority: 'URGENT',
    status: 'OPEN',
  },
  {
    subject: 'Payment completed but order status not updated',
    description: 'Card authorization succeeded on the checkout screen, yet the order record remains in awaiting payment state.',
    category: 'Billing & Payments',
    priority: 'URGENT',
    status: 'ESCALATED',
  },
  {
    subject: 'Need assistance with annual subscription renewal',
    description: 'Customer wants to review seat allocation and update billing contact prior to the upcoming renewal invoice.',
    category: 'Subscription',
    priority: 'HIGH',
    status: 'IN_PROGRESS',
  },
  {
    subject: 'Customer dashboard showing incorrect invoice totals',
    description: 'Tax exemption credit appears to be omitted from the monthly billing summary widget in the workspace portal.',
    category: 'Billing & Payments',
    priority: 'HIGH',
    status: 'OPEN',
  },
  {
    subject: 'Refund request pending review for duplicate charge',
    description: 'Two identical settlement entries appeared on statement ref #88412; customer requested confirmation of refund timeline.',
    category: 'Billing & Payments',
    priority: 'HIGH',
    status: 'PENDING',
  },
  {
    subject: 'Unable to receive verification email on corporate domain',
    description: 'Verification messages are delayed or quarantined on the customer mail relay; needs SPF/DKIM confirmation.',
    category: 'Deliverability',
    priority: 'URGENT',
    status: 'IN_PROGRESS',
  },
  {
    subject: 'API webhook signature verification failing intermittently',
    description: 'Customer integration receives 401 when verifying HMAC headers for multi-line payload updates.',
    category: 'Integrations',
    priority: 'HIGH',
    status: 'ESCALATED',
  },
  {
    subject: 'Requesting SSO SAML metadata XML for sandbox setup',
    description: 'Security team requires updated entity ID and ACS URL before enabling corporate SSO login.',
    category: 'Security & SSO',
    priority: 'MEDIUM',
    status: 'RESOLVED',
  },
  {
    subject: 'CSV customer import skipped rows with international phone numbers',
    description: 'Import job completed with 14 warnings for E.164 phone numbers containing leading plus signs.',
    category: 'Data Import',
    priority: 'MEDIUM',
    status: 'RESOLVED',
  },
  {
    subject: 'Team notification preferences not saving in profile settings',
    description: 'Toggling digest frequency reverts to daily upon refreshing the preferences view.',
    category: 'Account Settings',
    priority: 'MEDIUM',
    status: 'OPEN',
  },
  {
    subject: 'Exported monthly ticket report missing custom category column',
    description: 'Scheduled export omits newly added billing subcategory values from CSV headers.',
    category: 'Reporting',
    priority: 'LOW',
    status: 'CLOSED',
  },
  {
    subject: 'How to configure role permissions for regional leads',
    description: 'Workspace manager wants guidance on limiting customer archival privileges while retaining assignment controls.',
    category: 'Administration',
    priority: 'LOW',
    status: 'RESOLVED',
  },
  {
    subject: 'Two-factor recovery codes regeneration request',
    description: 'User replaced mobile hardware and needs verification steps to re-enroll authenticator device.',
    category: 'Authentication',
    priority: 'HIGH',
    status: 'IN_PROGRESS',
  },
  {
    subject: 'Invoice PDF logo rendering distorted on Safari',
    description: 'SVG header scaling issue observed when downloading invoice PDFs from macOS Safari.',
    category: 'Billing & Payments',
    priority: 'LOW',
    status: 'OPEN',
  },
  {
    subject: 'Delayed search indexing for newly added enterprise contacts',
    description: 'Contacts added via CRM form took over 3 minutes to appear in quick search results.',
    category: 'Search & Indexing',
    priority: 'MEDIUM',
    status: 'IN_PROGRESS',
  },
  {
    subject: 'Audit log export date range filter off by one timezone day',
    description: 'Filtering logs in EST shifts midnight UTC records into the previous day bucket.',
    category: 'Reporting',
    priority: 'MEDIUM',
    status: 'PENDING',
  },
  {
    subject: 'Bulk ticket assignment button disabled for manager role',
    description: 'Manager attempting to reassign 8 queued tickets sees disabled action control on filtered list.',
    category: 'Workflows',
    priority: 'HIGH',
    status: 'RESOLVED',
  },
  {
    subject: 'Onboarding checklist walkthrough for new support agents',
    description: 'Requesting training documentation and sample ticket templates for 6 newly hired agents.',
    category: 'Customer Success',
    priority: 'LOW',
    status: 'CLOSED',
  },
  {
    subject: 'Rate limit 429 encountered during nightly ERP sync',
    description: 'ERP connector bursts above 60 req/sec during midnight inventory reconciliation.',
    category: 'Integrations',
    priority: 'HIGH',
    status: 'OPEN',
  },
  {
    subject: 'Custom SLA policy calendar holidays configuration question',
    description: 'Need to exclude regional bank holidays from business-hours SLA calculations.',
    category: 'SLA Management',
    priority: 'MEDIUM',
    status: 'RESOLVED',
  },
  {
    subject: 'Attachment preview failing for multi-page compliance PDF',
    description: 'PDF viewer shows blank frame for 12MB contract annex uploaded to support case.',
    category: 'General Support',
    priority: 'MEDIUM',
    status: 'PENDING',
  },
  {
    subject: 'Workspace domain alias verification pending DNS propagation',
    description: 'TXT verification record added 4 hours ago; requesting manual DNS re-check.',
    category: 'Administration',
    priority: 'LOW',
    status: 'IN_PROGRESS',
  },
  {
    subject: 'Escalated outage inquiry for EU West webhook deliveries',
    description: 'Customer observed 15-minute delivery lag on EU webhook endpoints during peak traffic window.',
    category: 'Integrations',
    priority: 'URGENT',
    status: 'RESOLVED',
  },
  {
    subject: 'Quarterly business review metrics summary request',
    description: 'Customer success lead requested Q3 resolution time and SLA adherence breakdown.',
    category: 'Customer Success',
    priority: 'LOW',
    status: 'CLOSED',
  },
];

const CUSTOMER_STATUS_CYCLE: CustomerStatus[] = [
  'ACTIVE',
  'VIP',
  'ENTERPRISE',
  'NEW',
  'ACTIVE',
  'INACTIVE',
];

const CUSTOMER_SOURCE_CYCLE: CustomerSource[] = [
  'WEB_SIGNUP',
  'SALES_OUTREACH',
  'REFERRAL',
  'SUPPORT_PORTAL',
  'PARTNER',
  'IMPORT',
];

const ROLE_DEFINITIONS: Array<{
  code: RoleCode;
  name: string;
  description: string;
  scope: AuthScope;
}> = [
  {
    code: 'PLATFORM_SUPER_ADMIN',
    name: 'Platform Super Admin',
    description: 'Full platform-wide administration, simulation control, and observability access.',
    scope: 'PLATFORM',
  },
  {
    code: 'TENANT_OWNER',
    name: 'Tenant Owner',
    description: 'Full ownership and administrative control over a single tenant workspace.',
    scope: 'TENANT',
  },
  {
    code: 'TENANT_ADMIN',
    name: 'Tenant Admin',
    description: 'Administrative control over tenant users, teams, CRM customers, tickets, and workflows.',
    scope: 'TENANT',
  },
  {
    code: 'MANAGER',
    name: 'Support Manager',
    description: 'Manages team operations, ticket assignments, escalations, and operational reporting.',
    scope: 'TENANT',
  },
  {
    code: 'AGENT',
    name: 'Support Agent',
    description: 'Handles assigned support tickets, internal notes, customer interactions, and resolutions.',
    scope: 'TENANT',
  },
  {
    code: 'CUSTOMER',
    name: 'Customer Portal User',
    description: 'End customer accessing their own profile, tickets, and public replies.',
    scope: 'TENANT',
  },
];

async function main(): Promise<void> {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  if (nodeEnv !== 'development' && nodeEnv !== 'test') {
    throw new Error(
      `Refusing to run demo seed in "${nodeEnv}" environment. Demo seeding is restricted to development and test environments.`,
    );
  }

  const demoPassword = process.env.SEED_DEMO_PASSWORD || 'OpsPulse!Dev2026';
  if (demoPassword.length < 8) {
    throw new Error('SEED_DEMO_PASSWORD must be at least 8 characters long.');
  }

  console.log('Hashing demo credentials with Argon2id...');

  // 1. Seed Roles, Permissions, RolePermissions
  const roleIds = new Map<RoleCode, string>();
  const permissionIds = new Map<string, string>();

  await prisma.$transaction(async (tx) => {
    for (const perm of ALL_PERMISSIONS) {
      const id = deterministicUuid(`perm:${perm.code}`);
      permissionIds.set(perm.code, id);
      await tx.permission.upsert({
        where: { code: perm.code },
        update: { scope: perm.scope, description: perm.description },
        create: {
          id,
          code: perm.code,
          scope: perm.scope,
          description: perm.description,
        },
      });
    }

    for (const roleDef of ROLE_DEFINITIONS) {
      const id = deterministicUuid(`role:${roleDef.code}`);
      roleIds.set(roleDef.code, id);
      await tx.role.upsert({
        where: { code: roleDef.code },
        update: {
          name: roleDef.name,
          description: roleDef.description,
          scope: roleDef.scope,
          isSystem: true,
        },
        create: {
          id,
          code: roleDef.code,
          name: roleDef.name,
          description: roleDef.description,
          scope: roleDef.scope,
          isSystem: true,
        },
      });

      const grantedPerms = ROLE_PERMISSIONS_MAP[roleDef.code];
      for (const permCode of grantedPerms) {
        const permId = permissionIds.get(permCode);
        if (!permId) {
          throw new Error(`Missing permission ID for ${permCode}`);
        }
        await tx.rolePermission.upsert({
          where: {
            roleId_permissionId: {
              roleId: id,
              permissionId: permId,
            },
          },
          update: {},
          create: {
            id: deterministicUuid(`role-perm:${roleDef.code}:${permCode}`),
            roleId: id,
            permissionId: permId,
          },
        });
      }
    }
  });

  // 2. Seed Platform Super Admin (explicitly zero tenant memberships)
  const platformAdminId = deterministicUuid('user:platform.admin@opspulse.local');
  const platformAdminHash = await hashPassword(demoPassword);
  const superAdminRoleId = roleIds.get('PLATFORM_SUPER_ADMIN')!;

  await prisma.user.upsert({
    where: { email: 'platform.admin@opspulse.local' },
    update: {
      firstName: 'System',
      lastName: 'Operator',
      status: 'ACTIVE',
      platformRoleId: superAdminRoleId,
      passwordHash: platformAdminHash,
    },
    create: {
      id: platformAdminId,
      email: 'platform.admin@opspulse.local',
      passwordHash: platformAdminHash,
      firstName: 'System',
      lastName: 'Operator',
      status: 'ACTIVE',
      platformRoleId: superAdminRoleId,
    },
  });

  // Ensure Platform Super Admin is never accidentally linked to any tenant membership
  await prisma.membership.deleteMany({
    where: { userId: platformAdminId },
  });

  // 3. Seed Platform Settings
  const platformSettingsData: Array<{
    key: string;
    value: Prisma.InputJsonValue;
    description: string;
    isSensitive: boolean;
  }> = [
    {
      key: 'platform.environment',
      value: { environment: 'local', releaseChannel: 'development' },
      description: 'Active deployment environment metadata',
      isSensitive: false,
    },
    {
      key: 'simulation.limits',
      value: { maxConcurrency: 100, maxRps: 200, maxDurationSeconds: 300, enabled: false },
      description: 'Hard safety limits for synthetic customer simulations',
      isSensitive: false,
    },
    {
      key: 'fault_injection.policy',
      value: { enabledInProduction: false, maxDurationSeconds: 300 },
      description: 'Resilience experiment environment safety policy',
      isSensitive: false,
    },
  ];

  for (const setting of platformSettingsData) {
    await prisma.platformSetting.upsert({
      where: { key: setting.key },
      update: {
        value: setting.value,
        description: setting.description,
        isSensitive: setting.isSensitive,
        updatedByUserId: platformAdminId,
      },
      create: {
        id: deterministicUuid(`platform-setting:${setting.key}`),
        key: setting.key,
        value: setting.value,
        description: setting.description,
        isSensitive: setting.isSensitive,
        updatedByUserId: platformAdminId,
      },
    });
  }

  const seededTenantIds: string[] = [];

  // 4. Seed Tenants, Users, Memberships, Teams, SLAs, Customers, Tickets, Workflows, Notifications, Audits
  for (const spec of TENANT_SPECS) {
    const tenantId = deterministicUuid(`tenant:${spec.slug}`);
    seededTenantIds.push(tenantId);

    const tenantUserSpecs: Array<{
      key: string;
      email: string;
      firstName: string;
      lastName: string;
      roleCode: RoleCode;
    }> = [
      { key: 'owner', email: `owner@${spec.domain}`, firstName: 'Olivia', lastName: `${spec.key.toUpperCase()} Owner`, roleCode: 'TENANT_OWNER' },
      { key: 'admin', email: `admin@${spec.domain}`, firstName: 'Alex', lastName: `${spec.key.toUpperCase()} Admin`, roleCode: 'TENANT_ADMIN' },
      { key: 'manager1', email: `manager1@${spec.domain}`, firstName: 'Morgan', lastName: 'Hayes', roleCode: 'MANAGER' },
      { key: 'manager2', email: `manager2@${spec.domain}`, firstName: 'Jordan', lastName: 'Blake', roleCode: 'MANAGER' },
      { key: 'agent1', email: `agent1@${spec.domain}`, firstName: 'Taylor', lastName: 'Reed', roleCode: 'AGENT' },
      { key: 'agent2', email: `agent2@${spec.domain}`, firstName: 'Casey', lastName: 'Rivera', roleCode: 'AGENT' },
      { key: 'agent3', email: `agent3@${spec.domain}`, firstName: 'Riley', lastName: 'Chen', roleCode: 'AGENT' },
      { key: 'agent4', email: `agent4@${spec.domain}`, firstName: 'Avery', lastName: 'Cooper', roleCode: 'AGENT' },
      {
        key: 'customer1',
        email: `customer1@${spec.domain}`,
        firstName: spec.customerNames[0]![0],
        lastName: spec.customerNames[0]![1],
        roleCode: 'CUSTOMER',
      },
      {
        key: 'customer2',
        email: `customer2@${spec.domain}`,
        firstName: spec.customerNames[1]![0],
        lastName: spec.customerNames[1]![1],
        roleCode: 'CUSTOMER',
      },
    ];

    const hashedPasswords = await Promise.all(
      tenantUserSpecs.map(() => hashPassword(demoPassword)),
    );

    await prisma.$transaction(
      async (tx) => {
        await tx.tenant.upsert({
          where: { slug: spec.slug },
          update: {
            name: spec.name,
            domain: spec.domain,
            plan: spec.plan,
            status: 'ACTIVE',
            settings: {
              timezone: spec.timezone,
              ticketPrefix: spec.ticketPrefix,
              businessHours: { start: '08:00', end: '18:00', days: ['MON', 'TUE', 'WED', 'THU', 'FRI'] },
            },
          },
          create: {
            id: tenantId,
            name: spec.name,
            slug: spec.slug,
            domain: spec.domain,
            plan: spec.plan,
            status: 'ACTIVE',
            settings: {
              timezone: spec.timezone,
              ticketPrefix: spec.ticketPrefix,
              businessHours: { start: '08:00', end: '18:00', days: ['MON', 'TUE', 'WED', 'THU', 'FRI'] },
            },
          },
        });

        const userIdsByKey = new Map<string, string>();

        for (let i = 0; i < tenantUserSpecs.length; i++) {
          const u = tenantUserSpecs[i]!;
          const userId = deterministicUuid(`user:${u.email}`);
          const membershipId = deterministicUuid(`membership:${spec.slug}:${u.email}`);
          const passwordHash = hashedPasswords[i]!;
          userIdsByKey.set(u.key, userId);

          await tx.user.upsert({
            where: { email: u.email },
            update: {
              firstName: u.firstName,
              lastName: u.lastName,
              status: 'ACTIVE',
              platformRoleId: null,
              passwordHash,
            },
            create: {
              id: userId,
              email: u.email,
              passwordHash,
              firstName: u.firstName,
              lastName: u.lastName,
              status: 'ACTIVE',
              platformRoleId: null,
            },
          });

          await tx.membership.upsert({
            where: { tenantId_userId: { tenantId, userId } },
            update: { status: 'ACTIVE', isDefault: true },
            create: {
              id: membershipId,
              tenantId,
              userId,
              status: 'ACTIVE',
              isDefault: true,
            },
          });

          const roleId = roleIds.get(u.roleCode)!;
          await tx.membershipRole.upsert({
            where: { membershipId_roleId: { membershipId, roleId } },
            update: {},
            create: {
              id: deterministicUuid(`membership-role:${spec.slug}:${u.key}:${u.roleCode}`),
              tenantId,
              membershipId,
              roleId,
            },
          });
        }

        const ownerId = userIdsByKey.get('owner')!;
        const adminId = userIdsByKey.get('admin')!;
        const manager1Id = userIdsByKey.get('manager1')!;
        const manager2Id = userIdsByKey.get('manager2')!;
        const agent1Id = userIdsByKey.get('agent1')!;
        const agent2Id = userIdsByKey.get('agent2')!;
        const agent3Id = userIdsByKey.get('agent3')!;
        const agent4Id = userIdsByKey.get('agent4')!;
        const customer1UserId = userIdsByKey.get('customer1')!;
        const customer2UserId = userIdsByKey.get('customer2')!;

        // Teams
        const teamSpecs = [
          {
            key: 'technical',
            name: 'Technical Support',
            description: 'Tier-2 API, SSO, authentication, and platform troubleshooting.',
            members: [
              { userId: manager1Id, roleInTeam: 'LEAD' },
              { userId: agent1Id, roleInTeam: 'AGENT' },
              { userId: agent2Id, roleInTeam: 'AGENT' },
            ],
          },
          {
            key: 'billing',
            name: 'Billing & Payments',
            description: 'Invoices, refunds, tax credits, and subscription renewals.',
            members: [
              { userId: manager2Id, roleInTeam: 'LEAD' },
              { userId: agent3Id, roleInTeam: 'AGENT' },
            ],
          },
          {
            key: 'success',
            name: 'Customer Success',
            description: 'Onboarding, QBRs, enterprise health, and adoption guidance.',
            members: [
              { userId: manager2Id, roleInTeam: 'LEAD' },
              { userId: agent4Id, roleInTeam: 'AGENT' },
            ],
          },
        ];

        const teamIdsByKey = new Map<string, string>();
        for (const t of teamSpecs) {
          const teamId = deterministicUuid(`team:${spec.slug}:${t.key}`);
          teamIdsByKey.set(t.key, teamId);
          await tx.team.upsert({
            where: { tenantId_name: { tenantId, name: t.name } },
            update: { description: t.description },
            create: {
              id: teamId,
              tenantId,
              name: t.name,
              description: t.description,
            },
          });

          for (const m of t.members) {
            await tx.teamMember.upsert({
              where: { teamId_userId: { teamId, userId: m.userId } },
              update: { roleInTeam: m.roleInTeam },
              create: {
                id: deterministicUuid(`team-member:${spec.slug}:${t.key}:${m.userId}`),
                tenantId,
                teamId,
                userId: m.userId,
                roleInTeam: m.roleInTeam,
              },
            });
          }
        }

        // SLA Policies
        const slaIdsByPriority = new Map<TicketPriority, string>();
        const slaMinutesByPriority = new Map<TicketPriority, number>();
        for (const sla of spec.slaConfig) {
          const slaId = deterministicUuid(`sla:${spec.slug}:${sla.priority}`);
          slaIdsByPriority.set(sla.priority, slaId);
          slaMinutesByPriority.set(sla.priority, sla.resolutionMinutes);
          await tx.slaPolicy.upsert({
            where: { tenantId_priority: { tenantId, priority: sla.priority } },
            update: {
              name: sla.name,
              firstResponseTargetMinutes: sla.firstResponseMinutes,
              resolutionTargetMinutes: sla.resolutionMinutes,
              businessHoursOnly: sla.businessHoursOnly,
              businessHoursConfig: {
                mode: sla.businessHoursOnly ? 'BUSINESS_HOURS' : 'CALENDAR_24X7',
                timezone: spec.timezone,
                startHour: 8,
                endHour: 18,
              },
              isActive: true,
            },
            create: {
              id: slaId,
              tenantId,
              name: sla.name,
              priority: sla.priority,
              firstResponseTargetMinutes: sla.firstResponseMinutes,
              resolutionTargetMinutes: sla.resolutionMinutes,
              businessHoursOnly: sla.businessHoursOnly,
              businessHoursConfig: {
                mode: sla.businessHoursOnly ? 'BUSINESS_HOURS' : 'CALENDAR_24X7',
                timezone: spec.timezone,
                startHour: 8,
                endHour: 18,
              },
              isActive: true,
            },
          });
        }

        // Customer Tags
        const tagDefs = [
          { name: 'VIP', color: '#8b5cf6' },
          { name: 'Enterprise', color: '#2563eb' },
          { name: 'Onboarding', color: '#0ea5e9' },
          { name: 'Renewal Due', color: '#f59e0b' },
          { name: 'API Integration', color: '#10b981' },
        ];
        const tagIds: string[] = [];
        for (const tag of tagDefs) {
          const tagId = deterministicUuid(`tag:${spec.slug}:${tag.name}`);
          tagIds.push(tagId);
          await tx.customerTag.upsert({
            where: { tenantId_name: { tenantId, name: tag.name } },
            update: { color: tag.color },
            create: {
              id: tagId,
              tenantId,
              name: tag.name,
              color: tag.color,
            },
          });
        }

        // Customers (18 per tenant)
        const internalOwners = [manager1Id, manager2Id, agent1Id, agent2Id, agent3Id, agent4Id];
        const customerIds: string[] = [];

        for (let idx = 0; idx < spec.customerNames.length; idx++) {
          const [rawFirst, rawLast] = spec.customerNames[idx]!;
          const firstName = rawFirst.charAt(0).toUpperCase() + rawFirst.slice(1);
          const lastName = rawLast.charAt(0).toUpperCase() + rawLast.slice(1);
          const customerEmail =
            idx === 0
              ? `customer1@${spec.domain}`
              : idx === 1
                ? `customer2@${spec.domain}`
                : `${firstName.toLowerCase()}.${lastName.toLowerCase()}@example-${spec.slug}.test`;
          const portalUserId =
            idx === 0 ? customer1UserId : idx === 1 ? customer2UserId : null;
          const customerId = deterministicUuid(`customer:${spec.slug}:${idx + 1}`);
          customerIds.push(customerId);
          const status = CUSTOMER_STATUS_CYCLE[idx % CUSTOMER_STATUS_CYCLE.length]!;
          const source = CUSTOMER_SOURCE_CYCLE[idx % CUSTOMER_SOURCE_CYCLE.length]!;
          const company = spec.customerCompanies[idx % spec.customerCompanies.length]!;
          const ownerUserId = internalOwners[idx % internalOwners.length]!;
          const createdAt = hoursAgo(24 * (30 - idx));

          await tx.customer.upsert({
            where: { tenantId_email: { tenantId, email: customerEmail } },
            update: {
              firstName,
              lastName,
              company,
              status,
              source,
              ownerUserId,
              portalUserId,
              phone: `+1-555-01${String(idx + 10).padStart(2, '0')}`,
              notes: `Synthetic CRM record for ${company} (${status} tier).`,
            },
            create: {
              id: customerId,
              tenantId,
              firstName,
              lastName,
              email: customerEmail,
              phone: `+1-555-01${String(idx + 10).padStart(2, '0')}`,
              company,
              status,
              source,
              ownerUserId,
              portalUserId,
              notes: `Synthetic CRM record for ${company} (${status} tier).`,
              createdAt,
            },
          });

          const primaryTagId = tagIds[idx % tagIds.length]!;
          await tx.customerTagAssignment.upsert({
            where: { customerId_tagId: { customerId, tagId: primaryTagId } },
            update: {},
            create: {
              id: deterministicUuid(`cust-tag:${spec.slug}:${idx}:primary`),
              tenantId,
              customerId,
              tagId: primaryTagId,
            },
          });

          if (idx % 3 === 0) {
            const secondaryTagId = tagIds[(idx + 2) % tagIds.length]!;
            await tx.customerTagAssignment.upsert({
              where: { customerId_tagId: { customerId, tagId: secondaryTagId } },
              update: {},
              create: {
                id: deterministicUuid(`cust-tag:${spec.slug}:${idx}:secondary`),
                tenantId,
                customerId,
                tagId: secondaryTagId,
              },
            });
          }

          // Customer Activities
          const activitySpecs = [
            {
              key: 'created',
              type: 'customer.created',
              description: `Customer profile created from ${source}`,
              actorUserId: adminId,
              occurredAt: createdAt,
            },
            {
              key: 'viewed',
              type: 'customer.profile_viewed',
              description: 'Account summary reviewed during weekly check-in',
              actorUserId: ownerUserId,
              occurredAt: minutesFrom(createdAt, 180),
            },
            {
              key: 'updated',
              type: 'customer.status_changed',
              description: `Account tier confirmed as ${status}`,
              actorUserId: ownerUserId,
              occurredAt: minutesFrom(createdAt, 720),
            },
          ];

          for (const act of activitySpecs) {
            const actId = deterministicUuid(`cust-act:${spec.slug}:${idx}:${act.key}`);
            await tx.customerActivity.upsert({
              where: { id: actId },
              update: { description: act.description },
              create: {
                id: actId,
                tenantId,
                customerId,
                actorUserId: act.actorUserId,
                activityType: act.type,
                description: act.description,
                metadata: { source, status },
                occurredAt: act.occurredAt,
              },
            });
          }
        }

        // Tickets (24 per tenant)
        const agents = [agent1Id, agent2Id, agent3Id, agent4Id];
        const techTeamId = teamIdsByKey.get('technical')!;
        const billingTeamId = teamIdsByKey.get('billing')!;
        const successTeamId = teamIdsByKey.get('success')!;

        const ticketIds: string[] = [];
        for (let tIdx = 0; tIdx < TICKET_TEMPLATES.length; tIdx++) {
          const tpl = TICKET_TEMPLATES[tIdx]!;
          const ticketId = deterministicUuid(`ticket:${spec.slug}:${tIdx + 1}`);
          ticketIds.push(ticketId);
          const ticketNumber = `${spec.ticketPrefix}-${1001 + tIdx}`;
          // Ensure customer1 and customer2 get several tickets for portal login demo
          const customerIndex =
            tIdx < 4 ? 0 : tIdx < 7 ? 1 : tIdx % customerIds.length;
          const customerId = customerIds[customerIndex]!;

          const teamId =
            tpl.category.includes('Billing') || tpl.category.includes('Subscription')
              ? billingTeamId
              : tpl.category.includes('Success')
                ? successTeamId
                : techTeamId;

          const assigneeUserId =
            tpl.status === 'OPEN' && tIdx % 2 === 0
              ? null
              : teamId === billingTeamId
                ? agent3Id
                : teamId === successTeamId
                  ? agent4Id
                  : agents[tIdx % 2]!;

          const slaPolicyId = slaIdsByPriority.get(tpl.priority)!;
          const slaResolutionMinutes = slaMinutesByPriority.get(tpl.priority) ?? 1440;
          const createdAt = hoursAgo(2 + tIdx * 5);
          const dueAt = minutesFrom(createdAt, slaResolutionMinutes);
          const isResolvedOrClosed = tpl.status === 'RESOLVED' || tpl.status === 'CLOSED';
          const firstResponseAt =
            tpl.status !== 'OPEN' ? minutesFrom(createdAt, 18) : null;
          const resolvedAt = isResolvedOrClosed ? minutesFrom(createdAt, 95) : null;
          const closedAt = tpl.status === 'CLOSED' ? minutesFrom(createdAt, 140) : null;
          const creatorId =
            customerIndex === 0
              ? customer1UserId
              : customerIndex === 1
                ? customer2UserId
                : adminId;

          await tx.ticket.upsert({
            where: { tenantId_ticketNumber: { tenantId, ticketNumber } },
            update: {
              subject: tpl.subject,
              status: tpl.status,
              priority: tpl.priority,
              teamId,
              assigneeUserId,
              slaPolicyId,
              dueAt,
              firstResponseAt,
              resolvedAt,
              closedAt,
            },
            create: {
              id: ticketId,
              tenantId,
              ticketNumber,
              customerId,
              subject: tpl.subject,
              description: tpl.description,
              status: tpl.status,
              priority: tpl.priority,
              category: tpl.category,
              teamId,
              assigneeUserId,
              createdByUserId: creatorId,
              slaPolicyId,
              dueAt,
              firstResponseAt,
              resolvedAt,
              closedAt,
              createdAt,
            },
          });

          // Ticket comments (public + internal)
          const publicCommentId = deterministicUuid(`ticket-comment:${spec.slug}:${tIdx}:pub`);
          await tx.ticketComment.upsert({
            where: { id: publicCommentId },
            update: {},
            create: {
              id: publicCommentId,
              tenantId,
              ticketId,
              authorUserId: creatorId,
              isInternal: false,
              body: `Submitted details for ${ticketNumber}: ${tpl.description}`,
              createdAt: minutesFrom(createdAt, 2),
            },
          });

          const internalAuthor = assigneeUserId ?? manager1Id;
          const internalCommentId = deterministicUuid(`ticket-comment:${spec.slug}:${tIdx}:int`);
          await tx.ticketComment.upsert({
            where: { id: internalCommentId },
            update: {},
            create: {
              id: internalCommentId,
              tenantId,
              ticketId,
              authorUserId: internalAuthor,
              isInternal: true,
              body: `Internal triage note: verified tenant SLA policy (${tpl.priority}) and correlated recent customer activity.`,
              createdAt: minutesFrom(createdAt, 12),
            },
          });

          if (tpl.status !== 'OPEN') {
            const replyId = deterministicUuid(`ticket-comment:${spec.slug}:${tIdx}:reply`);
            await tx.ticketComment.upsert({
              where: { id: replyId },
              update: {},
              create: {
                id: replyId,
                tenantId,
                ticketId,
                authorUserId: internalAuthor,
                isInternal: false,
                body: isResolvedOrClosed
                  ? 'We have completed the fix and verified normal behavior. Please let us know if you need any further assistance.'
                  : 'We are actively investigating this issue and have routed it to the specialist team.',
                createdAt: minutesFrom(createdAt, 25),
              },
            });
          }

          // Ticket Events
          const createdEvtId = deterministicUuid(`ticket-evt:${spec.slug}:${tIdx}:created`);
          await tx.ticketEvent.upsert({
            where: { id: createdEvtId },
            update: {},
            create: {
              id: createdEvtId,
              tenantId,
              ticketId,
              actorUserId: creatorId,
              eventType: 'ticket.created',
              toState: { status: 'OPEN', priority: tpl.priority },
              metadata: { ticketNumber, category: tpl.category },
              occurredAt: createdAt,
            },
          });

          if (assigneeUserId) {
            const assignEvtId = deterministicUuid(`ticket-evt:${spec.slug}:${tIdx}:assigned`);
            await tx.ticketEvent.upsert({
              where: { id: assignEvtId },
              update: {},
              create: {
                id: assignEvtId,
                tenantId,
                ticketId,
                actorUserId: manager1Id,
                eventType: 'ticket.assigned',
                toState: { teamId, assigneeUserId },
                metadata: { strategy: 'seed_assignment' },
                occurredAt: minutesFrom(createdAt, 10),
              },
            });
          }

          if (tpl.status !== 'OPEN') {
            const statusEvtId = deterministicUuid(`ticket-evt:${spec.slug}:${tIdx}:status`);
            await tx.ticketEvent.upsert({
              where: { id: statusEvtId },
              update: {},
              create: {
                id: statusEvtId,
                tenantId,
                ticketId,
                actorUserId: internalAuthor,
                eventType: isResolvedOrClosed ? 'ticket.resolved' : 'ticket.status_changed',
                fromState: { status: 'OPEN' },
                toState: { status: tpl.status },
                metadata: { priority: tpl.priority },
                occurredAt: resolvedAt ?? minutesFrom(createdAt, 20),
              },
            });
          }

          // Customer Activity linking ticket creation for first 6 tickets
          if (tIdx < 6) {
            const custTicketActId = deterministicUuid(`cust-act-ticket:${spec.slug}:${tIdx}`);
            await tx.customerActivity.upsert({
              where: { id: custTicketActId },
              update: {},
              create: {
                id: custTicketActId,
                tenantId,
                customerId,
                actorUserId: creatorId,
                activityType: 'customer.ticket_created',
                description: `Opened ticket ${ticketNumber}: ${tpl.subject}`,
                metadata: { ticketId, ticketNumber, priority: tpl.priority },
                occurredAt: createdAt,
              },
            });
          }
        }

        // Workflows (2 per tenant) & Historical Executions
        const wf1Id = deterministicUuid(`workflow:${spec.slug}:high-priority`);
        const wf2Id = deterministicUuid(`workflow:${spec.slug}:sla-breach`);

        await tx.workflow.upsert({
          where: { tenantId_name: { tenantId, name: 'High-Priority Ticket Routing' } },
          update: { status: 'ACTIVE' },
          create: {
            id: wf1Id,
            tenantId,
            name: 'High-Priority Ticket Routing',
            description: 'Routes high and urgent tickets to Technical Support, notifies team lead, and arms SLA timer.',
            triggerEvent: 'ticket.created',
            conditions: { field: 'priority', operator: 'in', value: ['HIGH', 'URGENT'] },
            actions: [
              { type: 'assign_to_team', teamId: techTeamId },
              { type: 'create_notification', targetRole: 'MANAGER' },
              { type: 'start_sla_timer' },
            ],
            status: 'ACTIVE',
            version: 1,
          },
        });

        await tx.workflow.upsert({
          where: { tenantId_name: { tenantId, name: 'SLA Breach Escalation' } },
          update: { status: 'ACTIVE' },
          create: {
            id: wf2Id,
            tenantId,
            name: 'SLA Breach Escalation',
            description: 'Escalates unresolved tickets when SLA resolution target expires and alerts management.',
            triggerEvent: 'sla.breached',
            conditions: { field: 'ticket.status', operator: 'not_equals', value: 'RESOLVED' },
            actions: [
              { type: 'escalate_ticket' },
              { type: 'notify_manager' },
            ],
            status: 'ACTIVE',
            version: 1,
          },
        });

        // Historical workflow executions (1 COMPLETED, 1 FAILED — no active jobs!)
        const wfExecOkId = deterministicUuid(`wf-exec:${spec.slug}:ok`);
        const wfExecFailId = deterministicUuid(`wf-exec:${spec.slug}:fail`);
        const execTime = hoursAgo(6);

        await tx.workflowExecution.upsert({
          where: { id: wfExecOkId },
          update: {},
          create: {
            id: wfExecOkId,
            tenantId,
            workflowId: wf1Id,
            triggerEntityType: 'ticket',
            triggerEntityId: ticketIds[0]!,
            status: 'COMPLETED',
            startedAt: execTime,
            completedAt: minutesFrom(execTime, 1),
          },
        });

        await tx.workflowExecutionStep.upsert({
          where: { id: deterministicUuid(`wf-step:${spec.slug}:ok:1`) },
          update: {},
          create: {
            id: deterministicUuid(`wf-step:${spec.slug}:ok:1`),
            tenantId,
            executionId: wfExecOkId,
            stepOrder: 1,
            actionType: 'assign_to_team',
            status: 'COMPLETED',
            inputPayload: { ticketId: ticketIds[0]!, teamId: techTeamId },
            outputPayload: { assigned: true },
            startedAt: execTime,
            completedAt: minutesFrom(execTime, 1),
          },
        });

        await tx.workflowExecution.upsert({
          where: { id: wfExecFailId },
          update: {},
          create: {
            id: wfExecFailId,
            tenantId,
            workflowId: wf2Id,
            triggerEntityType: 'ticket',
            triggerEntityId: ticketIds[1]!,
            status: 'FAILED',
            errorSummary: 'Notification sink returned transient 503 during historical drill',
            startedAt: hoursAgo(12),
            completedAt: minutesFrom(hoursAgo(12), 2),
          },
        });

        await tx.workflowExecutionStep.upsert({
          where: { id: deterministicUuid(`wf-step:${spec.slug}:fail:1`) },
          update: {},
          create: {
            id: deterministicUuid(`wf-step:${spec.slug}:fail:1`),
            tenantId,
            executionId: wfExecFailId,
            stepOrder: 1,
            actionType: 'notify_manager',
            status: 'FAILED',
            inputPayload: { ticketId: ticketIds[1]!, managerId: manager1Id },
            errorMessage: 'Mock email sink timeout after 3000ms (historical seed record)',
            startedAt: hoursAgo(12),
            completedAt: minutesFrom(hoursAgo(12), 2),
          },
        });

        // Notifications & Attempts
        const notifSpecs: Array<{
          key: string;
          recipientId: string;
          channel: 'IN_APP' | 'EMAIL';
          type: string;
          subject: string;
          status: 'SENT' | 'PENDING' | 'FAILED';
          ticketId: string;
        }> = [
          {
            key: 'assigned',
            recipientId: agent1Id,
            channel: 'IN_APP',
            type: 'ticket.assigned',
            subject: `Ticket ${spec.ticketPrefix}-1001 assigned to you`,
            status: 'SENT',
            ticketId: ticketIds[0]!,
          },
          {
            key: 'comment',
            recipientId: agent2Id,
            channel: 'EMAIL',
            type: 'ticket.comment_added',
            subject: `New customer reply on ${spec.ticketPrefix}-1003`,
            status: 'SENT',
            ticketId: ticketIds[2]!,
          },
          {
            key: 'sla-warning',
            recipientId: manager1Id,
            channel: 'EMAIL',
            type: 'sla.approaching',
            subject: `SLA threshold approaching for ${spec.ticketPrefix}-1002`,
            status: 'FAILED',
            ticketId: ticketIds[1]!,
          },
          {
            key: 'resolved',
            recipientId: customer1UserId,
            channel: 'IN_APP',
            type: 'ticket.resolved',
            subject: `Ticket ${spec.ticketPrefix}-1008 has been resolved`,
            status: 'SENT',
            ticketId: ticketIds[7]!,
          },
        ];

        for (const n of notifSpecs) {
          const notifId = deterministicUuid(`notif:${spec.slug}:${n.key}`);
          await tx.notification.upsert({
            where: { id: notifId },
            update: {},
            create: {
              id: notifId,
              tenantId,
              recipientUserId: n.recipientId,
              channel: n.channel,
              type: n.type,
              subject: n.subject,
              content: `Seeded operational notification for ${n.subject}.`,
              templateKey: `tpl.${n.type}`,
              status: n.status,
              retryCount: n.status === 'FAILED' ? 2 : 0,
              relatedEntityType: 'ticket',
              relatedEntityId: n.ticketId,
              sentAt: n.status === 'SENT' ? hoursAgo(3) : null,
            },
          });

          const attemptId = deterministicUuid(`notif-att:${spec.slug}:${n.key}:1`);
          await tx.notificationAttempt.upsert({
            where: { id: attemptId },
            update: {},
            create: {
              id: attemptId,
              tenantId,
              notificationId: notifId,
              attemptNumber: 1,
              provider: n.channel === 'EMAIL' ? 'dev-smtp-sink' : 'in-app-store',
              status: n.status === 'FAILED' ? 'FAILED' : 'SUCCESS',
              errorCode: n.status === 'FAILED' ? 'PROVIDER_TIMEOUT' : null,
              errorMessage:
                n.status === 'FAILED'
                  ? 'Redacted mock provider timeout (historical seed record)'
                  : null,
              attemptedAt: hoursAgo(3),
            },
          });
        }

        // Tenant Audit Logs (sanitized, zero secrets)
        const tenantAuditSpecs = [
          {
            key: 'tenant-created',
            actorUserId: ownerId,
            action: 'tenant.created',
            resourceType: 'tenant',
            resourceId: tenantId,
            summary: `Tenant workspace "${spec.name}" provisioned on ${spec.plan} plan`,
            createdAt: hoursAgo(720),
          },
          {
            key: 'user-invited',
            actorUserId: adminId,
            action: 'user.invited',
            resourceType: 'user',
            resourceId: agent1Id,
            summary: `Invited support agent account agent1@${spec.domain}`,
            createdAt: hoursAgo(500),
          },
          {
            key: 'role-updated',
            actorUserId: ownerId,
            action: 'user.role_updated',
            resourceType: 'membership',
            resourceId: manager1Id,
            summary: `Granted MANAGER role to manager1@${spec.domain}`,
            createdAt: hoursAgo(420),
          },
          {
            key: 'workflow-modified',
            actorUserId: adminId,
            action: 'workflow.modified',
            resourceType: 'workflow',
            resourceId: wf1Id,
            summary: 'Activated High-Priority Ticket Routing workflow v1',
            createdAt: hoursAgo(120),
          },
        ];

        for (const a of tenantAuditSpecs) {
          const auditId = deterministicUuid(`audit:${spec.slug}:${a.key}`);
          await tx.auditLog.upsert({
            where: { id: auditId },
            update: {},
            create: {
              id: auditId,
              tenantId,
              actorUserId: a.actorUserId,
              actorType: 'USER',
              action: a.action,
              resourceType: a.resourceType,
              resourceId: a.resourceId,
              summary: a.summary,
              metadata: { tenantSlug: spec.slug },
              createdAt: a.createdAt,
            },
          });
        }
      },
      { timeout: 60000 },
    );
  }

  // 5. Platform Audit Logs & Historical Demo Simulation / Fault Experiment Records
  const platformAuditEntries = [
    {
      key: 'platform-setting-changed',
      action: 'platform.setting_changed',
      resourceType: 'platform_setting',
      resourceId: 'simulation.limits',
      summary: 'Configured local simulation safety caps (maxConcurrency=100, maxRps=200)',
      createdAt: hoursAgo(240),
    },
    {
      key: 'platform-tenant-audit',
      action: 'platform.tenants.reviewed',
      resourceType: 'tenant',
      resourceId: seededTenantIds[0]!,
      summary: 'Super Admin reviewed tenant onboarding health for Acme Support Solutions',
      createdAt: hoursAgo(48),
    },
  ];

  for (const pa of platformAuditEntries) {
    const id = deterministicUuid(`platform-audit:${pa.key}`);
    await prisma.auditLog.upsert({
      where: { id },
      update: {},
      create: {
        id,
        tenantId: null,
        actorUserId: platformAdminId,
        actorType: 'PLATFORM_ADMIN',
        action: pa.action,
        resourceType: pa.resourceType,
        resourceId: pa.resourceId,
        summary: pa.summary,
        metadata: { scope: 'PLATFORM' },
        createdAt: pa.createdAt,
      },
    });
  }

  // Seeded historical demonstration simulation runs (explicitly marked isSeededDemo = true)
  const simSpecs = [
    {
      key: 'sim-1',
      name: 'Demo: Mixed customer traffic',
      scenario: 'mixed_customer_traffic',
      trafficProfile: 'STEADY' as const,
      virtualUsers: 50,
      targetRps: 35,
      rampUpSeconds: 10,
      durationSeconds: 60,
      attemptedCount: 2100,
      succeededCount: 2084,
      failedCount: 16,
      latencySummary: { p50Ms: 28, p95Ms: 74, p99Ms: 142, note: 'Seeded historical demo summary' },
      tenantId: seededTenantIds[0]!,
      hoursAgoStart: 72,
    },
    {
      key: 'sim-2',
      name: 'Demo: Ticket creation burst',
      scenario: 'ticket_creation_burst',
      trafficProfile: 'SPIKE' as const,
      virtualUsers: 100,
      targetRps: 80,
      rampUpSeconds: 15,
      durationSeconds: 120,
      attemptedCount: 7450,
      succeededCount: 7391,
      failedCount: 59,
      latencySummary: { p50Ms: 41, p95Ms: 118, p99Ms: 245, note: 'Seeded historical demo summary' },
      tenantId: seededTenantIds[1]!,
      hoursAgoStart: 36,
    },
    {
      key: 'sim-3',
      name: 'Demo: Read-heavy CRM',
      scenario: 'read_heavy_crm',
      trafficProfile: 'WAVE' as const,
      virtualUsers: 25,
      targetRps: 45,
      rampUpSeconds: 5,
      durationSeconds: 90,
      attemptedCount: 3820,
      succeededCount: 3820,
      failedCount: 0,
      latencySummary: { p50Ms: 16, p95Ms: 44, p99Ms: 89, note: 'Seeded historical demo summary' },
      tenantId: seededTenantIds[2]!,
      hoursAgoStart: 12,
    },
  ];

  for (const s of simSpecs) {
    const runId = deterministicUuid(`sim-run:${s.key}`);
    const startedAt = hoursAgo(s.hoursAgoStart);
    const endedAt = minutesFrom(startedAt, Math.ceil(s.durationSeconds / 60));

    await prisma.simulationRun.upsert({
      where: { id: runId },
      update: {},
      create: {
        id: runId,
        tenantId: s.tenantId,
        initiatedByUserId: platformAdminId,
        environment: 'local',
        name: s.name,
        scenario: s.scenario,
        status: 'COMPLETED',
        trafficProfile: s.trafficProfile,
        virtualUsers: s.virtualUsers,
        targetRps: s.targetRps,
        rampUpSeconds: s.rampUpSeconds,
        durationSeconds: s.durationSeconds,
        personaMix: {
          normal_customer: 40,
          active_customer: 30,
          read_heavy_customer: 20,
          retry_prone_client: 10,
        },
        config: {
          isHistoricalDemo: true,
          note: 'Historical demonstration run seeded for Platform Overview inspection.',
        },
        isSeededDemo: true,
        attemptedCount: s.attemptedCount,
        succeededCount: s.succeededCount,
        failedCount: s.failedCount,
        cancelledCount: 0,
        latencySummary: s.latencySummary,
        stopReason: 'Completed configured duration (historical demo)',
        startedAt,
        endedAt,
      },
    });

    const sampleRoutes: Array<{ method: string; route: string; step: string; status: number; durationMs: number }> = [
      { method: 'POST', route: '/api/v1/tickets', step: 'create_ticket', status: 201, durationMs: 38 },
      { method: 'GET', route: '/api/v1/customers', step: 'list_customers', status: 200, durationMs: 19 },
      { method: 'POST', route: '/api/v1/tickets/:id/comments', step: 'add_comment', status: 201, durationMs: 24 },
      { method: 'GET', route: '/api/v1/tickets/:id', step: 'view_ticket', status: 200, durationMs: 15 },
    ];

    for (let rIdx = 0; rIdx < sampleRoutes.length; rIdx++) {
      const sr = sampleRoutes[rIdx]!;
      const reqId = deterministicUuid(`sim-req:${s.key}:${rIdx}`);
      await prisma.simulationRequest.upsert({
        where: { id: reqId },
        update: {},
        create: {
          id: reqId,
          simulationRunId: runId,
          tenantId: s.tenantId,
          requestId: `demo-${s.key}-req-${rIdx + 1}`,
          correlationId: `demo-corr-${s.key}`,
          traceId: `demo-trace-${s.key}-${rIdx + 1}`,
          persona: rIdx % 2 === 0 ? 'active_customer' : 'read_heavy_customer',
          scenarioStep: sr.step,
          method: sr.method,
          routeTemplate: sr.route,
          statusCode: sr.status,
          durationMs: sr.durationMs,
          outcome: sr.status < 400 ? 'SUCCESS' : 'ERROR',
          isSeededDemo: true,
          occurredAt: minutesFrom(startedAt, rIdx + 1),
        },
      });
    }
  }

  // Seeded historical demonstration fault experiment records (never executes any real fault)
  const faultId = deterministicUuid('fault-demo:notification-degraded');
  await prisma.faultExperimentRun.upsert({
    where: { id: faultId },
    update: {},
    create: {
      id: faultId,
      experimentKey: 'notification_provider_degraded',
      name: 'Demo: Notification Provider Degraded Drill',
      hypothesis: 'Ticket creation remains healthy with <50ms p95 latency while mock notification sink returns transient errors.',
      environment: 'local',
      status: 'COMPLETED',
      initiatedByUserId: platformAdminId,
      simulationRunId: deterministicUuid('sim-run:sim-2'),
      targetComponent: 'mock-email-provider',
      durationSeconds: 45,
      maxDurationSeconds: 180,
      parameters: { failureRatePercent: 25, isHistoricalDemo: true },
      resultSummary: {
        ticketApiAvailable: true,
        note: 'Seeded historical demonstration record — no real fault executed.',
      },
      isSeededDemo: true,
      startedAt: hoursAgo(36),
      expiresAt: minutesFrom(hoursAgo(36), 3),
      endedAt: minutesFrom(hoursAgo(36), 1),
    },
  });

  // Seeded baseline deployment record (local reference metadata)
  const baselineDeployId = deterministicUuid('deployment:local-baseline');
  await prisma.deploymentRecord.upsert({
    where: { id: baselineDeployId },
    update: {},
    create: {
      id: baselineDeployId,
      environment: 'local',
      commitSha: 'local-baseline',
      imageRegistry: 'local',
      imageTag: 'dev-local',
      imageDigest: null,
      status: 'SUCCEEDED',
      deployedBy: 'seed-bootstrap',
      smokeTestPassed: true,
      notes: 'Baseline local workspace release metadata seeded for Phase 7 Deployments Explorer.',
      healthSummary: { apiReady: true, postgres: 'up', redis: 'up' },
      isSeededBaseline: true,
      deployedAt: hoursAgo(24),
    },
  });

  // 6. Integrity Verification Queries
  const [
    crossTenantTickets,
    crossTenantTeamMembers,
    platformAdminMemberships,
    unhashedPasswords,
    counts,
  ] = await Promise.all([
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*)::bigint AS count
      FROM tickets t
      JOIN customers c ON c.id = t.customer_id
      WHERE t.tenant_id <> c.tenant_id
    `,
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*)::bigint AS count
      FROM team_members tm
      JOIN teams t ON t.id = tm.team_id
      WHERE tm.tenant_id <> t.tenant_id
    `,
    prisma.membership.count({ where: { userId: platformAdminId } }),
    prisma.user.count({
      where: {
        NOT: {
          passwordHash: { startsWith: '$argon2id$' },
        },
      },
    }),
    Promise.all([
      prisma.tenant.count(),
      prisma.user.count({ where: { platformRoleId: { not: null } } }),
      prisma.user.count(),
      prisma.membership.count(),
      prisma.role.count(),
      prisma.permission.count(),
      prisma.customer.count(),
      prisma.team.count(),
      prisma.ticket.count(),
      prisma.ticketComment.count(),
      prisma.ticketEvent.count(),
      prisma.workflow.count(),
      prisma.workflowExecution.count(),
      prisma.notification.count(),
      prisma.auditLog.count(),
      prisma.simulationRun.count(),
    ]),
  ]);

  if (Number(crossTenantTickets[0]?.count ?? 0) > 0) {
    throw new Error('Verification failed: cross-tenant ticket/customer reference detected.');
  }
  if (Number(crossTenantTeamMembers[0]?.count ?? 0) > 0) {
    throw new Error('Verification failed: cross-tenant team membership detected.');
  }
  if (platformAdminMemberships > 0) {
    throw new Error('Verification failed: Platform Super Admin must not belong to a tenant.');
  }
  if (unhashedPasswords > 0) {
    throw new Error('Verification failed: detected user without Argon2id password hash.');
  }

  const [
    tenantCount,
    platformAdminCount,
    userCount,
    membershipCount,
    roleCount,
    permissionCount,
    customerCount,
    teamCount,
    ticketCount,
    ticketCommentCount,
    ticketEventCount,
    workflowCount,
    workflowExecutionCount,
    notificationCount,
    auditLogCount,
    simulationRunCount,
  ] = counts;

  console.log(`
====================================
       OpsPulse Database Seed
====================================

Tenants:              ${tenantCount}
Platform Admins:      ${platformAdminCount}
Users:                ${userCount}
Memberships:          ${membershipCount}
Roles:                ${roleCount}
Permissions:          ${permissionCount}
Customers:            ${customerCount}
Teams:                ${teamCount}
Tickets:              ${ticketCount}
Ticket Comments:      ${ticketCommentCount}
Ticket Events:        ${ticketEventCount}
Workflows:            ${workflowCount}
Workflow Executions:  ${workflowExecutionCount}
Notifications:        ${notificationCount}
Audit Logs:           ${auditLogCount}
Simulation Runs:      ${simulationRunCount}

Integrity Checks:     PASSED (0 cross-tenant links, all passwords Argon2id hashed)
====================================
Database seeding completed.
====================================
`);
}

main()
  .catch((error) => {
    console.error('Database seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
