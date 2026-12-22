/**
 * Permission catalog and default role templates.
 * The database is seeded from these definitions; runtime authorization reads
 * role_permissions from the database so roles remain configurable.
 */

export const PERMISSIONS = [
  // Dashboard
  { code: 'dashboard:read', module: 'dashboard', action: 'read', description: 'View role-aware operational dashboard' },
  // Organization & outlets
  { code: 'outlets:read', module: 'outlets', action: 'read', description: 'View outlets' },
  { code: 'outlets:manage', module: 'outlets', action: 'manage', description: 'Create, edit and deactivate outlets' },
  { code: 'users:read', module: 'users', action: 'read', description: 'View user accounts and assignments' },
  { code: 'users:manage', module: 'users', action: 'manage', description: 'Create, edit, deactivate users and reset passwords' },
  { code: 'roles:read', module: 'roles', action: 'read', description: 'View roles and permissions' },
  { code: 'roles:manage', module: 'roles', action: 'manage', description: 'Create roles and change permission matrices' },
  { code: 'settings:read', module: 'settings', action: 'read', description: 'View organization and outlet settings' },
  { code: 'settings:manage', module: 'settings', action: 'manage', description: 'Change organization and outlet settings' },
  // Menu & tables
  { code: 'menu:read', module: 'menu', action: 'read', description: 'View menu, categories, modifiers and routing' },
  { code: 'menu:manage', module: 'menu', action: 'manage', description: 'Manage menu, pricing, modifiers and outlet availability' },
  { code: 'tables:read', module: 'tables', action: 'read', description: 'View dining tables and floor sections' },
  { code: 'tables:manage', module: 'tables', action: 'manage', description: 'Manage tables, sections and status' },
  { code: 'qr:manage', module: 'qr', action: 'manage', description: 'Generate and revoke table QR codes' },
  // POS & orders
  { code: 'pos:operate', module: 'pos', action: 'operate', description: 'Create orders and operate the POS' },
  { code: 'orders:read', module: 'orders', action: 'read', description: 'View orders' },
  { code: 'orders:manage', module: 'orders', action: 'manage', description: 'Confirm, update and otherwise manage orders' },
  { code: 'orders:discount', module: 'orders', action: 'discount', description: 'Apply manual discounts to orders' },
  { code: 'orders:cancel', module: 'orders', action: 'cancel', description: 'Cancel orders or order items' },
  { code: 'orders:serve', module: 'orders', action: 'serve', description: 'Mark ready items as served and complete orders' },
  { code: 'payments:create', module: 'payments', action: 'create', description: 'Collect payments (including split payments)' },
  { code: 'payments:refund_request', module: 'payments', action: 'refund_request', description: 'Request refunds' },
  { code: 'payments:refund_approve', module: 'payments', action: 'refund_approve', description: 'Approve or reject refund requests' },
  // Kitchen
  { code: 'kitchen:read', module: 'kitchen', action: 'read', description: 'View kitchen display tickets' },
  { code: 'kitchen:update', module: 'kitchen', action: 'update', description: 'Accept, start and mark kitchen items ready' },
  { code: 'kitchen:manage', module: 'kitchen', action: 'manage', description: 'Manage kitchen stations and station routing' },
  // Inventory & recipes
  { code: 'inventory:read', module: 'inventory', action: 'read', description: 'View inventory, stock levels and movements' },
  { code: 'inventory:manage', module: 'inventory', action: 'manage', description: 'Manage inventory items, locations and manual issues' },
  { code: 'inventory:adjust', module: 'inventory', action: 'adjust', description: 'Request stock adjustments, wastage and transfers' },
  { code: 'inventory:approve_adjustment', module: 'inventory', action: 'approve_adjustment', description: 'Approve stock adjustments and transfers' },
  { code: 'inventory:count', module: 'inventory', action: 'count', description: 'Create, submit and approve physical stock counts' },
  { code: 'recipes:read', module: 'recipes', action: 'read', description: 'View recipes and food costs' },
  { code: 'recipes:manage', module: 'recipes', action: 'manage', description: 'Create and version recipes' },
  { code: 'inventory:bill_scan', module: 'inventory', action: 'bill_scan', description: 'Scan bill photos with AI to create or version recipes and update stock' },
  // Procurement
  { code: 'suppliers:read', module: 'suppliers', action: 'read', description: 'View suppliers' },
  { code: 'suppliers:manage', module: 'suppliers', action: 'manage', description: 'Manage suppliers' },
  { code: 'procurement:read', module: 'procurement', action: 'read', description: 'View purchase requests, orders, receipts and invoices' },
  { code: 'procurement:request', module: 'procurement', action: 'request', description: 'Create purchase requests' },
  { code: 'procurement:manage', module: 'procurement', action: 'manage', description: 'Create purchase orders and manage procurement documents' },
  { code: 'procurement:approve', module: 'procurement', action: 'approve', description: 'Approve purchase requests and purchase orders' },
  { code: 'procurement:receive', module: 'procurement', action: 'receive', description: 'Post goods receipts' },
  { code: 'procurement:pay', module: 'procurement', action: 'pay', description: 'Record supplier invoices and supplier payments' },
  // Tasks
  { code: 'tasks:read', module: 'tasks', action: 'read', description: 'View tasks' },
  { code: 'tasks:manage', module: 'tasks', action: 'manage', description: 'Create, assign and reopen tasks' },
  { code: 'tasks:update', module: 'tasks', action: 'update', description: 'Accept, progress and submit assigned tasks' },
  { code: 'tasks:verify', module: 'tasks', action: 'verify', description: 'Verify, complete or reject submitted tasks' },
  // People
  { code: 'employees:read', module: 'employees', action: 'read', description: 'View employees' },
  { code: 'employees:manage', module: 'employees', action: 'manage', description: 'Manage employees, departments and shift schedules' },
  { code: 'attendance:read', module: 'attendance', action: 'read', description: 'View attendance and leave records' },
  { code: 'attendance:mark', module: 'attendance', action: 'mark', description: 'Mark attendance / check-in / check-out' },
  { code: 'attendance:manage', module: 'attendance', action: 'manage', description: 'Manage shifts, attendance corrections and leave approvals' },
  // Finance
  { code: 'finance:read', module: 'finance', action: 'read', description: 'View financial summaries, expenses and cash sessions' },
  { code: 'expenses:create', module: 'expenses', action: 'create', description: 'Record expenses' },
  { code: 'expenses:approve', module: 'expenses', action: 'approve', description: 'Approve or reject expenses' },
  { code: 'cash:operate', module: 'cash', action: 'operate', description: 'Open/close cash register and record cash movements' },
  { code: 'cash:read', module: 'cash', action: 'read', description: 'View cash sessions' },
  // Reports & quality & audit
  { code: 'reports:read', module: 'reports', action: 'read', description: 'View analytics and operational reports' },
  { code: 'reports:export', module: 'reports', action: 'export', description: 'Export reports as CSV' },
  { code: 'quality:read', module: 'quality', action: 'read', description: 'View checklists, inspections and incidents' },
  { code: 'quality:manage', module: 'quality', action: 'manage', description: 'Manage checklist templates, perform inspections and report incidents' },
  { code: 'quality:verify', module: 'quality', action: 'verify', description: 'Verify submitted inspections' },
  { code: 'audit:read', module: 'audit', action: 'read', description: 'View audit logs' },
  { code: 'notifications:read', module: 'notifications', action: 'read', description: 'View own in-app notifications' },
] as const;

export type PermissionCode = (typeof PERMISSIONS)[number]['code'];

export const ALL_PERMISSION_CODES = PERMISSIONS.map((p) => p.code) as PermissionCode[];

const ALL = [...ALL_PERMISSION_CODES];

export interface RoleTemplateDef {
  code: string;
  name: string;
  description: string;
  permissions: string[];
  /** Default assignment scope when seeded: 'org' = all outlets, number = assigned outlets */
  defaultScope: 'org' | 'outlets';
}

/**
 * Initial role templates. Roles are stored in DB and editable by owners.
 * Separation of duties: requesters cannot approve their own refunds, adjustments,
 * expenses or purchase approvals (enforced in the API regardless of role).
 */
export const ROLE_TEMPLATES: RoleTemplateDef[] = [
  {
    code: 'owner',
    name: 'Owner / Super Admin',
    description: 'Unrestricted organization-wide access including settings, roles and users.',
    permissions: ALL,
    defaultScope: 'org',
  },
  {
    code: 'general_manager',
    name: 'General Manager',
    description: 'Organization-wide operations management with approvals; no role/user administration.',
    permissions: [
      'dashboard:read', 'outlets:read', 'users:read', 'roles:read', 'settings:read', 'settings:manage',
      'menu:read', 'menu:manage', 'tables:read', 'tables:manage', 'qr:manage',
      'pos:operate', 'orders:read', 'orders:manage', 'orders:discount', 'orders:cancel', 'orders:serve',
      'payments:create', 'payments:refund_request', 'payments:refund_approve',
      'kitchen:read', 'kitchen:update', 'kitchen:manage',
      'inventory:read', 'inventory:manage', 'inventory:adjust', 'inventory:approve_adjustment', 'inventory:count', 'inventory:bill_scan',
      'recipes:read', 'recipes:manage', 'suppliers:read', 'suppliers:manage',
      'procurement:read', 'procurement:request', 'procurement:manage', 'procurement:approve', 'procurement:receive', 'procurement:pay',
      'tasks:read', 'tasks:manage', 'tasks:update', 'tasks:verify',
      'employees:read', 'employees:manage', 'attendance:read', 'attendance:mark', 'attendance:manage',
      'finance:read', 'expenses:create', 'expenses:approve', 'cash:read', 'cash:operate',
      'reports:read', 'reports:export', 'quality:read', 'quality:manage', 'quality:verify',
      'audit:read', 'notifications:read',
    ],
    defaultScope: 'org',
  },
  {
    code: 'outlet_manager',
    name: 'Outlet Manager',
    description: 'Full operational control of the assigned outlet(s).',
    permissions: [
      'dashboard:read', 'outlets:read', 'users:read', 'settings:read', 'settings:manage',
      'menu:read', 'tables:read', 'tables:manage', 'qr:manage',
      'pos:operate', 'orders:read', 'orders:manage', 'orders:discount', 'orders:cancel', 'orders:serve',
      'payments:create', 'payments:refund_request', 'payments:refund_approve',
      'kitchen:read', 'kitchen:update', 'kitchen:manage',
      'inventory:read', 'inventory:manage', 'inventory:adjust', 'inventory:approve_adjustment', 'inventory:count', 'inventory:bill_scan',
      'recipes:read', 'suppliers:read',
      'procurement:read', 'procurement:request', 'procurement:approve', 'procurement:receive',
      'tasks:read', 'tasks:manage', 'tasks:update', 'tasks:verify',
      'employees:read', 'attendance:read', 'attendance:mark', 'attendance:manage',
      'finance:read', 'expenses:create', 'expenses:approve', 'cash:read', 'cash:operate',
      'reports:read', 'reports:export', 'quality:read', 'quality:manage', 'quality:verify',
      'notifications:read',
    ],
    defaultScope: 'outlets',
  },
  {
    code: 'sales_ops_manager',
    name: 'Sales Operations Manager',
    description: 'Monitors sales, orders and channels across assigned outlets.',
    permissions: [
      'dashboard:read', 'outlets:read', 'menu:read', 'tables:read', 'qr:manage',
      'pos:operate', 'orders:read', 'orders:manage', 'orders:discount', 'orders:cancel', 'orders:serve',
      'payments:create', 'payments:refund_request',
      'kitchen:read', 'inventory:read', 'recipes:read',
      'tasks:read', 'tasks:manage', 'tasks:update', 'reports:read', 'reports:export', 'notifications:read',
    ],
    defaultScope: 'org',
  },
  {
    code: 'kitchen_manager',
    name: 'Kitchen Manager',
    description: 'Supervises kitchen stations, preparation flow and kitchen staff.',
    permissions: [
      'dashboard:read', 'orders:read', 'orders:manage', 'orders:serve',
      'kitchen:read', 'kitchen:update', 'kitchen:manage',
      'menu:read', 'recipes:read', 'inventory:read', 'inventory:bill_scan', 'procurement:request', 'procurement:read',
      'tasks:read', 'tasks:manage', 'tasks:update', 'tasks:verify',
      'employees:read', 'attendance:mark', 'reports:read', 'quality:read', 'quality:manage', 'notifications:read',
    ],
    defaultScope: 'outlets',
  },
  {
    code: 'chef',
    name: 'Chef / Kitchen Staff',
    description: 'Works on assigned kitchen tickets and station items.',
    permissions: [
      'dashboard:read', 'orders:read', 'kitchen:read', 'kitchen:update',
      'recipes:read', 'inventory:read', 'inventory:bill_scan', 'tasks:read', 'tasks:update',
      'quality:read', 'quality:manage', 'notifications:read',
    ],
    defaultScope: 'outlets',
  },
  {
    code: 'inventory_manager',
    name: 'Inventory Manager',
    description: 'Manages raw materials, stock ledger, counts, wastage and transfers.',
    permissions: [
      'dashboard:read', 'inventory:read', 'inventory:manage', 'inventory:adjust',
      'inventory:approve_adjustment', 'inventory:count', 'inventory:bill_scan', 'recipes:read', 'menu:read',
      'suppliers:read', 'procurement:read', 'procurement:request', 'procurement:receive',
      'tasks:read', 'tasks:manage', 'tasks:update', 'reports:read', 'reports:export',
      'audit:read', 'notifications:read',
    ],
    defaultScope: 'outlets',
  },
  {
    code: 'purchase_manager',
    name: 'Purchase Manager',
    description: 'Handles vendors, purchase requests, purchase orders and goods receipts.',
    permissions: [
      'dashboard:read', 'inventory:read', 'inventory:adjust', 'recipes:read',
      'suppliers:read', 'suppliers:manage',
      'procurement:read', 'procurement:request', 'procurement:manage', 'procurement:approve', 'procurement:receive',
      'tasks:read', 'tasks:manage', 'tasks:update', 'reports:read', 'reports:export', 'notifications:read',
    ],
    defaultScope: 'org',
  },
  {
    code: 'accounts_manager',
    name: 'Accounts Manager',
    description: 'Manages expenses, supplier payments, cash reconciliation and financial reporting.',
    permissions: [
      'dashboard:read', 'outlets:read', 'orders:read', 'inventory:read',
      'procurement:read', 'procurement:pay', 'suppliers:read',
      'finance:read', 'expenses:create', 'expenses:approve', 'cash:read', 'cash:operate',
      'payments:refund_request', 'payments:refund_approve',
      'reports:read', 'reports:export', 'audit:read', 'tasks:read', 'tasks:update', 'notifications:read',
    ],
    defaultScope: 'org',
  },
  {
    code: 'hr_manager',
    name: 'HR / Staff Manager',
    description: 'Manages employee records, schedules, attendance and leave.',
    permissions: [
      'dashboard:read', 'outlets:read', 'employees:read', 'employees:manage',
      'attendance:read', 'attendance:manage', 'attendance:mark',
      'tasks:read', 'tasks:manage', 'tasks:update', 'tasks:verify',
      'reports:read', 'notifications:read',
    ],
    defaultScope: 'org',
  },
  {
    code: 'floor_manager',
    name: 'Floor Manager',
    description: 'Runs front-of-house service, tables and order serving.',
    permissions: [
      'dashboard:read', 'menu:read', 'tables:read', 'tables:manage',
      'pos:operate', 'orders:read', 'orders:manage', 'orders:serve', 'orders:cancel',
      'payments:create', 'payments:refund_request', 'kitchen:read',
      'tasks:read', 'tasks:manage', 'tasks:update', 'quality:read', 'quality:manage',
      'employees:read', 'attendance:mark', 'attendance:read', 'notifications:read',
    ],
    defaultScope: 'outlets',
  },
  {
    code: 'quality_manager',
    name: 'Quality Control Manager',
    description: 'Owns hygiene, food quality, inspections and incident follow-up.',
    permissions: [
      'dashboard:read', 'quality:read', 'quality:manage', 'quality:verify',
      'tasks:read', 'tasks:manage', 'tasks:update', 'tasks:verify',
      'inventory:read', 'kitchen:read', 'menu:read', 'recipes:read',
      'employees:read', 'reports:read', 'notifications:read',
    ],
    defaultScope: 'outlets',
  },
  {
    code: 'cashier',
    name: 'Cashier',
    description: 'Operates POS, collects payments and manages the cash drawer.',
    permissions: [
      'dashboard:read', 'menu:read', 'tables:read', 'pos:operate', 'orders:read',
      'payments:create', 'payments:refund_request', 'cash:operate', 'cash:read',
      'tasks:read', 'tasks:update', 'notifications:read',
    ],
    defaultScope: 'outlets',
  },
  {
    code: 'waiter',
    name: 'Waiter / Service Staff',
    description: 'Takes orders, serves food and updates table status.',
    permissions: [
      'dashboard:read', 'menu:read', 'tables:read', 'tables:manage',
      'pos:operate', 'orders:read', 'orders:serve', 'kitchen:read',
      'tasks:read', 'tasks:update', 'notifications:read',
    ],
    defaultScope: 'outlets',
  },
];

/** Demo persona → role, outlet scope and display name (used only by the seed script). */
export interface DemoAccount {
  email: string;
  fullName: string;
  role: string;
  /** 'all' = org-wide, 'outlet1' | 'outlet2' | 'outlet1+2' = assigned outlets */
  outlets: 'all' | 'outlet1' | 'outlet2' | 'outlet1+2';
  stationCode?: string;
}

export const DEMO_ACCOUNTS: DemoAccount[] = [
  { email: 'owner@spiceroute.test', fullName: 'Aarav Mehta', role: 'owner', outlets: 'all' },
  { email: 'gm@spiceroute.test', fullName: 'Priya Nair', role: 'general_manager', outlets: 'all' },
  { email: 'outlet.manager@spiceroute.test', fullName: 'Rohan Kulkarni', role: 'outlet_manager', outlets: 'outlet1' },
  { email: 'outlet2.manager@spiceroute.test', fullName: 'Sneha Reddy', role: 'outlet_manager', outlets: 'outlet2' },
  { email: 'sales@spiceroute.test', fullName: 'Vikram Singh', role: 'sales_ops_manager', outlets: 'all' },
  { email: 'kitchen.manager@spiceroute.test', fullName: 'Chef Imran Qureshi', role: 'kitchen_manager', outlets: 'outlet1' },
  { email: 'chef.main@spiceroute.test', fullName: 'Chef Lakshmi Menon', role: 'chef', outlets: 'outlet1', stationCode: 'MAIN' },
  { email: 'chef.tandoor@spiceroute.test', fullName: 'Chef Rajesh Kumar', role: 'chef', outlets: 'outlet1', stationCode: 'TANDOOR' },
  { email: 'chef.chinese@spiceroute.test', fullName: 'Chef Meera Joshi', role: 'chef', outlets: 'outlet1', stationCode: 'CHINESE' },
  { email: 'chef.beverages@spiceroute.test', fullName: 'Chef Karan Bhatia', role: 'chef', outlets: 'outlet1', stationCode: 'BEVERAGE' },
  { email: 'inventory@spiceroute.test', fullName: 'Anita Desai', role: 'inventory_manager', outlets: 'all' },
  { email: 'purchase@spiceroute.test', fullName: 'Suresh Iyer', role: 'purchase_manager', outlets: 'all' },
  { email: 'accounts@spiceroute.test', fullName: 'Deepa Krishnan', role: 'accounts_manager', outlets: 'all' },
  { email: 'hr@spiceroute.test', fullName: 'Neha Kapoor', role: 'hr_manager', outlets: 'all' },
  { email: 'floor@spiceroute.test', fullName: 'Arjun Rao', role: 'floor_manager', outlets: 'outlet1' },
  { email: 'quality@spiceroute.test', fullName: 'Dr. Kavita Sharma', role: 'quality_manager', outlets: 'all' },
  { email: 'cashier@spiceroute.test', fullName: 'Pooja Patel', role: 'cashier', outlets: 'outlet1' },
  { email: 'waiter@spiceroute.test', fullName: 'Sameer Khan', role: 'waiter', outlets: 'outlet1' },
];
