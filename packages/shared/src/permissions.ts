/**
 * Permission catalogue and the role → permission matrix.
 * This file is the single source of truth used by the seed script (to populate
 * the Role/Permission tables) and by the API authorization guards.
 */

export const PERMISSIONS = {
  // Organization & team
  ORG_READ: 'org:read',
  ORG_UPDATE: 'org:update',
  ORG_DELETE: 'org:delete',
  MEMBERS_READ: 'members:read',
  MEMBERS_INVITE: 'members:invite',
  MEMBERS_UPDATE: 'members:update',
  MEMBERS_REMOVE: 'members:remove',
  ROLES_READ: 'roles:read',
  ROLES_MANAGE: 'roles:manage',

  // Catalog
  PRODUCTS_READ: 'products:read',
  PRODUCTS_CREATE: 'products:create',
  PRODUCTS_UPDATE: 'products:update',
  PRODUCTS_DELETE: 'products:delete',
  CATEGORIES_READ: 'categories:read',
  CATEGORIES_MANAGE: 'categories:manage',
  INVENTORY_READ: 'inventory:read',
  INVENTORY_ADJUST: 'inventory:adjust',

  // Sales
  ORDERS_READ: 'orders:read',
  ORDERS_CREATE: 'orders:create',
  ORDERS_UPDATE: 'orders:update',
  ORDERS_CANCEL: 'orders:cancel',
  CUSTOMERS_READ: 'customers:read',
  CUSTOMERS_CREATE: 'customers:create',
  CUSTOMERS_UPDATE: 'customers:update',
  CUSTOMERS_DELETE: 'customers:delete',
  PAYMENTS_READ: 'payments:read',
  PAYMENTS_MANAGE: 'payments:manage',

  // Insights
  ANALYTICS_READ: 'analytics:read',
  AUDIT_READ: 'audit:read',

  // Integrations
  INTEGRATIONS_READ: 'integrations:read',
  INTEGRATIONS_MANAGE: 'integrations:manage',
  INTEGRATIONS_SYNC: 'integrations:sync',

  // Settings
  SETTINGS_READ: 'settings:read',
  SETTINGS_UPDATE: 'settings:update',
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export interface PermissionDefinition {
  key: PermissionKey;
  group: string;
  description: string;
}

export const PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  { key: PERMISSIONS.ORG_READ, group: 'Organization', description: 'View organization details' },
  { key: PERMISSIONS.ORG_UPDATE, group: 'Organization', description: 'Update organization details' },
  { key: PERMISSIONS.ORG_DELETE, group: 'Organization', description: 'Delete the organization' },
  { key: PERMISSIONS.MEMBERS_READ, group: 'Team', description: 'View team members' },
  { key: PERMISSIONS.MEMBERS_INVITE, group: 'Team', description: 'Invite new members' },
  { key: PERMISSIONS.MEMBERS_UPDATE, group: 'Team', description: 'Change member roles and status' },
  { key: PERMISSIONS.MEMBERS_REMOVE, group: 'Team', description: 'Remove members from the organization' },
  { key: PERMISSIONS.ROLES_READ, group: 'Team', description: 'View roles and their permissions' },
  { key: PERMISSIONS.ROLES_MANAGE, group: 'Team', description: 'Manage role permissions' },
  { key: PERMISSIONS.PRODUCTS_READ, group: 'Catalog', description: 'View products' },
  { key: PERMISSIONS.PRODUCTS_CREATE, group: 'Catalog', description: 'Create products' },
  { key: PERMISSIONS.PRODUCTS_UPDATE, group: 'Catalog', description: 'Edit products' },
  { key: PERMISSIONS.PRODUCTS_DELETE, group: 'Catalog', description: 'Delete products' },
  { key: PERMISSIONS.CATEGORIES_READ, group: 'Catalog', description: 'View categories' },
  { key: PERMISSIONS.CATEGORIES_MANAGE, group: 'Catalog', description: 'Create, edit and delete categories' },
  { key: PERMISSIONS.INVENTORY_READ, group: 'Catalog', description: 'View inventory history' },
  { key: PERMISSIONS.INVENTORY_ADJUST, group: 'Catalog', description: 'Adjust stock levels' },
  { key: PERMISSIONS.ORDERS_READ, group: 'Sales', description: 'View orders' },
  { key: PERMISSIONS.ORDERS_CREATE, group: 'Sales', description: 'Create manual orders' },
  { key: PERMISSIONS.ORDERS_UPDATE, group: 'Sales', description: 'Advance order status and edit shipping details' },
  { key: PERMISSIONS.ORDERS_CANCEL, group: 'Sales', description: 'Cancel or refund orders' },
  { key: PERMISSIONS.CUSTOMERS_READ, group: 'Sales', description: 'View customers' },
  { key: PERMISSIONS.CUSTOMERS_CREATE, group: 'Sales', description: 'Create customers' },
  { key: PERMISSIONS.CUSTOMERS_UPDATE, group: 'Sales', description: 'Edit customers' },
  { key: PERMISSIONS.CUSTOMERS_DELETE, group: 'Sales', description: 'Delete customers' },
  { key: PERMISSIONS.PAYMENTS_READ, group: 'Sales', description: 'View payments' },
  { key: PERMISSIONS.PAYMENTS_MANAGE, group: 'Sales', description: 'Record payments and refunds' },
  { key: PERMISSIONS.ANALYTICS_READ, group: 'Insights', description: 'View analytics and reports' },
  { key: PERMISSIONS.AUDIT_READ, group: 'Insights', description: 'View audit logs' },
  { key: PERMISSIONS.INTEGRATIONS_READ, group: 'Integrations', description: 'View integrations and sync history' },
  { key: PERMISSIONS.INTEGRATIONS_MANAGE, group: 'Integrations', description: 'Connect, configure and disconnect integrations' },
  { key: PERMISSIONS.INTEGRATIONS_SYNC, group: 'Integrations', description: 'Trigger manual synchronizations' },
  { key: PERMISSIONS.SETTINGS_READ, group: 'Settings', description: 'View organization settings' },
  { key: PERMISSIONS.SETTINGS_UPDATE, group: 'Settings', description: 'Update organization settings' },
];

export const ROLE_NAMES = ['OWNER', 'ADMIN', 'MANAGER', 'OPERATOR', 'VIEWER'] as const;
export type RoleName = (typeof ROLE_NAMES)[number];

export const ROLE_DESCRIPTIONS: Record<RoleName, string> = {
  OWNER: 'Full control of the organization, including billing, deletion and ownership transfer.',
  ADMIN: 'Manages everything except deleting the organization or demoting the owner.',
  MANAGER: 'Manages catalog, orders, customers, integrations and team invitations.',
  OPERATOR: 'Day-to-day operations: products, orders and customers.',
  VIEWER: 'Read-only access to operational data.',
};

const P = PERMISSIONS;

const VIEWER: PermissionKey[] = [
  P.ORG_READ, P.MEMBERS_READ, P.ROLES_READ,
  P.PRODUCTS_READ, P.CATEGORIES_READ, P.INVENTORY_READ,
  P.ORDERS_READ, P.CUSTOMERS_READ, P.PAYMENTS_READ,
  P.ANALYTICS_READ, P.INTEGRATIONS_READ, P.SETTINGS_READ,
];

const OPERATOR: PermissionKey[] = [
  ...VIEWER,
  P.PRODUCTS_CREATE, P.PRODUCTS_UPDATE, P.INVENTORY_ADJUST,
  P.ORDERS_CREATE, P.ORDERS_UPDATE, P.CUSTOMERS_CREATE, P.CUSTOMERS_UPDATE,
  P.INTEGRATIONS_SYNC,
];

const MANAGER: PermissionKey[] = [
  ...OPERATOR,
  P.PRODUCTS_DELETE, P.CATEGORIES_MANAGE,
  P.ORDERS_CANCEL, P.CUSTOMERS_DELETE, P.PAYMENTS_MANAGE,
  P.AUDIT_READ,
  P.MEMBERS_INVITE,
  P.INTEGRATIONS_MANAGE,
];

const ADMIN: PermissionKey[] = [
  ...MANAGER,
  P.ORG_UPDATE, P.MEMBERS_UPDATE, P.MEMBERS_REMOVE, P.ROLES_MANAGE, P.SETTINGS_UPDATE,
];

const OWNER: PermissionKey[] = [
  ...ADMIN,
  P.ORG_DELETE,
];

export const ROLE_PERMISSIONS: Record<RoleName, PermissionKey[]> = {
  OWNER: Array.from(new Set(OWNER)),
  ADMIN: Array.from(new Set(ADMIN)),
  MANAGER: Array.from(new Set(MANAGER)),
  OPERATOR: Array.from(new Set(OPERATOR)),
  VIEWER: Array.from(new Set(VIEWER)),
};

/** Role hierarchy rank — higher rank can manage lower-ranked members. */
export const ROLE_RANK: Record<RoleName, number> = {
  OWNER: 50,
  ADMIN: 40,
  MANAGER: 30,
  OPERATOR: 20,
  VIEWER: 10,
};
