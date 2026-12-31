export type PermissionKey =
  | "dashboard.view"
  | "alerts.view"
  | "clients.view"
  | "clients.create"
  | "clients.edit"
  | "clients.assign"
  | "admin.client_users.view"
  | "admin.client_users.manage"
  | "rate_cards.manage"
  | "clients.activity.view"
  | "crm.view"
  | "crm.manage"
  | "shipments.view"
  | "shipments.create"
  | "shipments.edit"
  | "shipments.provider_data.correct"
  | "shipments.export"
  | "exceptions.view"
  | "tracking.view"
  | "tracking.update"
  | "pickup.view"
  | "pickup.create"
  | "pickup.assign"
  | "returns.view"
  | "tickets.view"
  | "tickets.reply"
  | "tickets.close"
  | "tickets.reassign"
  | "tickets.escalations.view"
  | "wallet.view"
  | "billing.view"
  | "billing.create"
  | "billing.approve"
  | "transactions.view"
  | "admin.provider_cost.view"
  | "development_bills.view"
  | "analytics.view"
  | "performance.view"
  | "reports.view"
  | "reports.export"
  | "employees.view"
  | "employees.create"
  | "employees.edit"
  | "employees.disable"
  | "departments.view"
  | "tasks.view"
  | "employee_activity.view"
  | "roles.view"
  | "roles.manage"
  | "automation.view"
  | "integrations.view"
  | "api_keys.view"
  | "security.view"
  | "notifications.view"
  | "settings.view"
  | "audit.view";

export type EmployeeStatus = "Active" | "Invited" | "Disabled";
export type OverrideMode = "grant" | "revoke";

export interface Permission {
  key: PermissionKey;
  label: string;
  description: string;
  group: string;
  panel?: string;
  resource?: string;
  action?: string;
  route?: string;
  assignableToEmployee?: boolean;
  audience?: string;
  sensitivity?: string;
  scopeKind?: string;
}

export interface Role {
  id: string;
  roleCode: string;
  name: string;
  description: string;
  department: string;
  permissionKeys: PermissionKey[];
  color: string;
  isSystem?: boolean;
}

export interface PermissionOverride {
  permissionKey: PermissionKey;
  mode: OverrideMode;
}

export interface Employee {
  id: string;
  employeeCode: string;
  name: string;
  email: string;
  phone: string;
  department: string;
  roleId: string;
  workspaceSlug: string;
  status: EmployeeStatus;
  lastActive: string;
  joinedAt: string;
  permissionOverrides: PermissionOverride[];
  isSuperAdmin?: boolean;
  identityEnvironment?: "production" | "test" | "unclassified";
  accessBlockReason?: string;
}

export function isExplicitTestEmployee(employee: Pick<Employee, "identityEnvironment" | "employeeCode" | "department">): boolean {
  if (employee.identityEnvironment === "test") return true;
  const explicitTestMarker = /(?:^|[\s_-])(?:qa|test)(?=$|[\s_-])/i;
  return explicitTestMarker.test(employee.employeeCode) || explicitTestMarker.test(employee.department);
}

export function canReceiveClient(employee: Employee): boolean {
  return employee.status === "Active" && !employee.isSuperAdmin && Boolean(employee.roleId)
    && !employee.accessBlockReason && !isExplicitTestEmployee(employee);
}

export function ownershipMatches(
  rows: ReadonlyArray<{client_id:string; employee_user_id:string; is_active:boolean}>,
  expected: {clientId:string; employeeId:string},
): boolean {
  const active = rows.filter(row => row.client_id === expected.clientId && row.is_active === true);
  return active.length === 1 && active[0].employee_user_id === expected.employeeId;
}

export interface Client {
  id: string;
  name: string;
  code: string;
  city: string;
  status: "Active" | "On hold";
  onboardedByEmployeeId: string;
  assignedToEmployeeId: string;
  shipmentVolume: number | null;
  openTickets: number | null;
  lastActivity: string;
}

export interface AuditEvent {
  id: string;
  actorEmployeeId: string;
  action: string;
  entityType: "Employee" | "Role" | "Client" | "Permission" | "Session" | "Shipment" | "Pickup" | "Ticket" | "Exception" | "Billing" | "Transaction" | "Report" | "Integration" | "System";
  entityId: string;
  entityLabel: string;
  timestamp: string;
  before?: string;
  after?: string;
  severity: "Info" | "Important" | "Security";
}

export interface AdminState {
  employees: Employee[];
  roles: Role[];
  clients: Client[];
  auditEvents: AuditEvent[];
  workspace: MasterWorkspaceState;
}


export interface EmployeeDraft {
  name: string;
  email: string;
  phone: string;
  employeeId?: string;
  department: string;
  roleId: string;
  workspaceSlug: string;
  temporaryPassword: string;
}

export const permissions: Permission[] = [
  { key: "dashboard.view", label: "View dashboard", description: "See assigned operational metrics.", group: "Overview" },
  { key: "alerts.view", label: "View alerts", description: "Review organization attention and alert queues.", group: "Overview" },
  { key: "clients.view", label: "View clients", description: "View clients within assigned data scope.", group: "Clients" },
  { key: "clients.create", label: "Create clients", description: "Onboard a new client account.", group: "Clients" },
  { key: "clients.edit", label: "Edit clients", description: "Update client business details.", group: "Clients" },
  { key: "clients.assign", label: "Assign clients", description: "Transfer operational client responsibility.", group: "Clients" },
  { key: "admin.client_users.view", label: "View client user access", description: "View authenticated client users and all workspace memberships.", group: "Clients", panel: "admin", resource: "client_users", action: "view", route: "/client-user-access", assignableToEmployee: true, audience: "employee", sensitivity: "confidential", scopeKind: "organization" },
  { key: "admin.client_users.manage", label: "Manage client user access", description: "Assign, suspend, or reactivate client workspace memberships.", group: "Clients", panel: "admin", resource: "client_users", action: "manage", route: "/client-user-access", assignableToEmployee: true, audience: "employee", sensitivity: "restricted", scopeKind: "organization" },
  { key: "rate_cards.manage", label: "Manage rate cards", description: "Upload and replace rate cards for authorized clients.", group: "Clients" },
  { key: "clients.activity.view", label: "View client activity", description: "Review unified client activity timelines.", group: "Clients" },
  { key: "crm.view", label: "View CRM", description: "Review client relationships and prospect pipeline.", group: "CRM" },
  { key: "crm.manage", label: "Manage CRM", description: "Create and update CRM contacts, interactions, notes, and follow-ups.", group: "CRM" },
  { key: "shipments.view", label: "View shipments", description: "View shipments in assigned scope.", group: "Operations" },
  { key: "shipments.create", label: "Create bookings", description: "Create single and bulk bookings.", group: "Operations" },
  { key: "shipments.edit", label: "Edit shipments", description: "Update shipment records.", group: "Operations" },
  { key: "shipments.provider_data.correct", label: "Record provider-data correction", description: "Record a reasoned internal correction proposal while preserving the courier-reported value. Super Admin only.", group: "Operations", panel: "admin", resource: "shipment_provider_data", action: "correct", route: "/operations/shipments", assignableToEmployee: false, audience: "super_admin", sensitivity: "restricted", scopeKind: "organization" },
  { key: "shipments.export", label: "Export shipments", description: "Export operational shipment data.", group: "Operations" },
  { key: "exceptions.view", label: "View exceptions", description: "Review operational holds, delays, and failures.", group: "Operations" },
  { key: "tracking.view", label: "View tracking", description: "View tracking milestones.", group: "Operations" },
  { key: "tracking.update", label: "Update tracking", description: "Add tracking actions and notes.", group: "Operations" },
  { key: "pickup.view", label: "View pickups", description: "View scheduled pickup requests.", group: "Operations" },
  { key: "pickup.create", label: "Create pickups", description: "Schedule a pickup request.", group: "Operations" },
  { key: "pickup.assign", label: "Assign pickups", description: "Assign pickup ownership.", group: "Operations" },
  { key: "returns.view", label: "View returns", description: "Review RTO movement and document readiness.", group: "Operations" },
  { key: "tickets.view", label: "View tickets", description: "View assigned support tickets.", group: "Support" },
  { key: "tickets.reply", label: "Reply to tickets", description: "Respond to assigned clients.", group: "Support" },
  { key: "tickets.close", label: "Resolve tickets", description: "Resolve or close support tickets.", group: "Support" },
  { key: "tickets.reassign", label: "Reassign tickets", description: "Transfer ticket responsibility.", group: "Support" },
  { key: "tickets.escalations.view", label: "View SLA escalations", description: "Review due-soon and breached support commitments.", group: "Support" },
  { key: "wallet.view", label: "View wallets", description: "Review client wallet balances and adjustments.", group: "Finance" },
  { key: "billing.view", label: "View billing", description: "View client billing records.", group: "Finance" },
  { key: "billing.create", label: "Create invoices", description: "Prepare invoices and adjustments.", group: "Finance" },
  { key: "billing.approve", label: "Approve billing", description: "Approve finance transactions.", group: "Finance" },
  { key: "transactions.view", label: "View transactions", description: "Review wallet and billing transaction history.", group: "Finance" },
  { key: "admin.provider_cost.view", label: "View profit margins", description: "View internal client billing versus Delhivery provider cost and margin data.", group: "Finance", panel: "admin", resource: "provider_cost", action: "view", route: "/finance/margins", assignableToEmployee: false, audience: "super_admin", sensitivity: "restricted", scopeKind: "organization" },
  { key: "development_bills.view", label: "View development bills", description: "View Cloudflare usage, included allowances, projected charges, and quota alerts.", group: "Finance", panel: "admin", resource: "development_bills", action: "view", route: "/development-bills", assignableToEmployee: false, audience: "super_admin", sensitivity: "restricted", scopeKind: "organization" },
  { key: "analytics.view", label: "View analytics", description: "Review organization operational analytics.", group: "Insights" },
  { key: "performance.view", label: "View performance", description: "Review client, employee, courier, and SLA scorecards.", group: "Insights" },
  { key: "reports.view", label: "View reports", description: "View organization reports.", group: "Insights" },
  { key: "reports.export", label: "Export reports", description: "Export report data.", group: "Insights" },
  { key: "employees.view", label: "View employees", description: "View the employee directory.", group: "Organization" },
  { key: "employees.create", label: "Create employees", description: "Invite internal employees.", group: "Organization" },
  { key: "employees.edit", label: "Edit employees", description: "Update employee identity and access.", group: "Organization" },
  { key: "employees.disable", label: "Disable employees", description: "Suspend employee access.", group: "Organization" },
  { key: "departments.view", label: "View departments", description: "Review department structure and capacity.", group: "Organization" },
  { key: "tasks.view", label: "View all tasks", description: "Review employee work across the organization.", group: "Organization" },
  { key: "employee_activity.view", label: "View employee activity", description: "Review employee workspace activity.", group: "Organization" },
  { key: "roles.view", label: "View roles", description: "Review roles and permissions.", group: "Organization" },
  { key: "roles.manage", label: "Manage roles", description: "Change reusable role permissions.", group: "Organization" },
  { key: "automation.view", label: "View automation", description: "Review workflow rules and scheduled jobs.", group: "Platform" },
  { key: "integrations.view", label: "View integrations", description: "Review courier and communication integrations.", group: "Platform" },
  { key: "api_keys.view", label: "View API keys", description: "Review external credentials and webhook endpoints.", group: "Platform" },
  { key: "security.view", label: "View security", description: "Review authentication risk and active sessions.", group: "System" },
  { key: "notifications.view", label: "View notifications", description: "Review administrative notifications.", group: "System" },
  { key: "settings.view", label: "View platform settings", description: "Review organization-wide platform configuration.", group: "System" },
  { key: "audit.view", label: "View audit log", description: "Inspect critical change history.", group: "System" },
];

export function createEmptyAdminState(): AdminState {
  const workspace: MasterWorkspaceState = {
    version: 3,
    shipments: [], trackingEvents: [], pickups: [], returns: [], exceptions: [], ndrCases: [],
    tickets: [], ticketMessages: [], wallets: [], transactions: [], billing: [], reports: [],
    activities: [], notifications: [], departments: [], tasks: [], automationRules: [], scheduledJobs: [],
    integrations: [], apiCredentials: [], sessions: [], crmProspects: [], crmContacts: [], crmInteractions: [],
    crmFollowUps: [], crmNotes: [], crmClientHealth: {},
    crmSettings: { defaultFollowUpDays: 3, remindersEnabled: false, defaultPipelineStage: "New" },
    settings: { timezone: "Asia/Kolkata", shipmentRetention: "90 days", walletApprovalRequired: false, operationalAlerts: false, defaultCourier: "" },
  };
  return {
    roles: [],
    employees: [],
    clients: [],
    auditEvents: [],
    workspace,
  };
}

export function isSuperAdmin(employee: Employee | undefined) {
  return employee?.isSuperAdmin === true;
}

export function getEffectivePermissions(employee: Employee, role: Role | undefined) {
  if(employee.status!=="Active"||employee.accessBlockReason) return new Set<PermissionKey>();
  if (isSuperAdmin(employee)) return new Set<PermissionKey>(permissions.map((permission) => permission.key));
  const effective = new Set<PermissionKey>(role?.permissionKeys ?? []);
  employee.permissionOverrides.forEach((override) => {
    if (override.mode === "grant") effective.add(override.permissionKey);
    else effective.delete(override.permissionKey);
  });
  return effective;
}

export function can(employee: Employee | undefined, role: Role | undefined, permission: PermissionKey) {
  return employee ? getEffectivePermissions(employee, role).has(permission) : false;
}

export function makeWorkspaceSlug(name: string) {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function nextEmployeeCode(employees: Employee[]) {
  const maximum = Math.max(...employees.map((employee) => Number(employee.employeeCode.replace("EMP-", ""))), 0);
  return `EMP-${String(maximum + 1).padStart(4, "0")}`;
}
import type { MasterWorkspaceState } from "@/lib/master-domain";
