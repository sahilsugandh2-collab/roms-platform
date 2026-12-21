/** Shared domain enums (kept in sync with Prisma schema enum names). */

export const ORDER_CHANNELS = ['DINE_IN', 'TAKEAWAY', 'QR'] as const;
export type OrderChannel = (typeof ORDER_CHANNELS)[number];

export const ORDER_STATUSES = ['NEW', 'CONFIRMED', 'IN_PROGRESS', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Allowed forward transitions of the order-level state machine. */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  NEW: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['READY', 'CANCELLED'],
  READY: ['SERVED', 'COMPLETED'],
  SERVED: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

export const ORDER_ITEM_STATUSES = ['PENDING', 'ACCEPTED', 'IN_PROGRESS', 'READY', 'SERVED', 'CANCELLED'] as const;
export type OrderItemStatus = (typeof ORDER_ITEM_STATUSES)[number];

export const ORDER_ITEM_TRANSITIONS: Record<OrderItemStatus, OrderItemStatus[]> = {
  PENDING: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['READY', 'CANCELLED'],
  READY: ['SERVED'],
  SERVED: [],
  CANCELLED: [],
};

export const PAYMENT_METHODS = ['CASH', 'UPI', 'CARD', 'OTHER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const ORDER_PAYMENT_STATUSES = ['UNPAID', 'PARTIAL', 'PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'] as const;
export type OrderPaymentStatus = (typeof ORDER_PAYMENT_STATUSES)[number];

export const REFUND_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'PROCESSED'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const INVENTORY_STATES = ['NOT_TRACKED', 'RESERVED', 'CONSUMED', 'RELEASED'] as const;
export type InventoryState = (typeof INVENTORY_STATES)[number];

export const STOCK_MOVEMENT_TYPES = [
  'OPENING',
  'PURCHASE_RECEIPT',
  'RESERVATION',
  'RESERVATION_RELEASE',
  'CONSUMPTION',
  'MANUAL_ISSUE',
  'WASTAGE',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'COUNT_ADJUSTMENT',
  'REVERSAL',
] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

export const ADJUSTMENT_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type AdjustmentStatus = (typeof ADJUSTMENT_STATUSES)[number];

export const STOCK_COUNT_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED'] as const;
export type StockCountStatus = (typeof STOCK_COUNT_STATUSES)[number];

export const TRANSFER_STATUSES = ['REQUESTED', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED'] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export const PURCHASE_REQUEST_STATUSES = ['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CONVERTED', 'CANCELLED'] as const;
export type PurchaseRequestStatus = (typeof PURCHASE_REQUEST_STATUSES)[number];

export const PURCHASE_ORDER_STATUSES = ['ISSUED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const SUPPLIER_INVOICE_STATUSES = ['UNPAID', 'PARTIAL', 'PAID'] as const;
export type SupplierInvoiceStatus = (typeof SUPPLIER_INVOICE_STATUSES)[number];

export const TASK_STATUSES = ['PENDING', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED', 'COMPLETED', 'REJECTED', 'CANCELLED'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const RECURRENCE_RULES = ['NONE', 'DAILY', 'WEEKLY', 'MONTHLY'] as const;
export type RecurrenceRule = (typeof RECURRENCE_RULES)[number];

export const EMPLOYMENT_STATUSES = ['ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'EXITED'] as const;
export type EmploymentStatus = (typeof EMPLOYMENT_STATUSES)[number];

export const ATTENDANCE_STATUSES = ['PRESENT', 'ABSENT', 'LATE', 'HALF_DAY', 'ON_LEAVE'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const EXPENSE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const CASH_MOVEMENT_TYPES = ['OPENING', 'CASH_SALE', 'CASH_REFUND', 'CASH_IN', 'CASH_OUT', 'CLOSING'] as const;
export type CashMovementType = (typeof CASH_MOVEMENT_TYPES)[number];

export const CHECKLIST_CATEGORIES = [
  'OPENING',
  'CLOSING',
  'KITCHEN_HYGIENE',
  'FRIDGE_TEMP',
  'FOOD_QUALITY',
  'CLEANING',
  'EQUIPMENT',
  'INCIDENT',
] as const;
export type ChecklistCategory = (typeof CHECKLIST_CATEGORIES)[number];

export const CHECKLIST_FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY', 'PER_SHIFT', 'ADHOC'] as const;
export type ChecklistFrequency = (typeof CHECKLIST_FREQUENCIES)[number];

export const CHECKLIST_RUN_STATUSES = ['PENDING', 'IN_PROGRESS', 'SUBMITTED', 'VERIFIED', 'REJECTED'] as const;
export type ChecklistRunStatus = (typeof CHECKLIST_RUN_STATUSES)[number];

export const TABLE_STATUSES = ['AVAILABLE', 'OCCUPIED', 'RESERVED', 'INACTIVE'] as const;
export type TableStatus = (typeof TABLE_STATUSES)[number];

export const NOTIFICATION_TYPES = [
  'NEW_KITCHEN_ORDER',
  'ORDER_DELAYED',
  'ORDER_READY',
  'QR_ORDER_RECEIVED',
  'LOW_STOCK',
  'PURCHASE_REQUEST_CREATED',
  'PURCHASE_APPROVAL_PENDING',
  'GOODS_RECEIVED',
  'STOCK_ADJUSTMENT_PENDING',
  'REFUND_APPROVAL_REQUIRED',
  'TASK_ASSIGNED',
  'TASK_SUBMITTED',
  'TASK_OVERDUE',
  'EXPENSE_APPROVAL_PENDING',
  'QUALITY_INSPECTION_DUE',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const CONSUMPTION_TRIGGERS = ['ACCEPTED', 'READY', 'SERVED'] as const;
export type ConsumptionTrigger = (typeof CONSUMPTION_TRIGGERS)[number];

export const SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;
export type Severity = (typeof SEVERITIES)[number];

/** Human readable labels for enum values (used in badges, selects and reports). */
export const LABELS: Record<string, string> = {
  DINE_IN: 'Dine-in', TAKEAWAY: 'Takeaway', QR: 'QR Order',
  NEW: 'New', CONFIRMED: 'Confirmed', IN_PROGRESS: 'In Progress', READY: 'Ready', SERVED: 'Served',
  COMPLETED: 'Completed', CANCELLED: 'Cancelled',
  PENDING: 'Pending', ACCEPTED: 'Accepted', SUBMITTED: 'Submitted', REJECTED: 'Rejected',
  Partially: 'Partial',
  UNPAID: 'Unpaid', PARTIAL: 'Partial', PAID: 'Paid', PARTIALLY_REFUNDED: 'Partially Refunded', REFUNDED: 'Refunded',
  APPROVED: 'Approved', PROCESSED: 'Processed',
  NOT_TRACKED: 'Not Tracked', RESERVED: 'Reserved', CONSUMED: 'Consumed', RELEASED: 'Released',
  OPENING: 'Opening', PURCHASE_RECEIPT: 'Purchase Receipt', RESERVATION: 'Reservation', RESERVATION_RELEASE: 'Reservation Release',
  CONSUMPTION: 'Recipe Consumption', MANUAL_ISSUE: 'Manual Issue', WASTAGE: 'Wastage', ADJUSTMENT_IN: 'Adjustment In',
  ADJUSTMENT_OUT: 'Adjustment Out', TRANSFER_OUT: 'Transfer Out', TRANSFER_IN: 'Transfer In', COUNT_ADJUSTMENT: 'Count Adjustment', REVERSAL: 'Reversal',
  DRAFT: 'Draft', REQUESTED: 'Requested', IN_TRANSIT: 'In Transit', RECEIVED: 'Received',
  PENDING_APPROVAL: 'Pending Approval', CONVERTED: 'Converted', ISSUED: 'Issued', PARTIALLY_RECEIVED: 'Partially Received',
  LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', CRITICAL: 'Critical',
  DAILY: 'Daily', WEEKLY: 'Weekly', MONTHLY: 'Monthly', PER_SHIFT: 'Per Shift', ADHOC: 'Ad-hoc', NONE: 'None',
  ACTIVE: 'Active', ON_LEAVE: 'On Leave', SUSPENDED: 'Suspended', EXITED: 'Exited',
  PRESENT: 'Present', ABSENT: 'Absent', LATE: 'Late', HALF_DAY: 'Half Day',
  OPEN: 'Open', CLOSED: 'Closed', CASH: 'Cash', UPI: 'UPI', CARD: 'Card', OTHER: 'Other', BANK: 'Bank',
  AVAILABLE: 'Available', OCCUPIED: 'Occupied',
  VERIFIED: 'Verified', INFO: 'Info', WARNING: 'Warning',
  KITCHEN_HYGIENE: 'Kitchen Hygiene', FRIDGE_TEMP: 'Fridge Temperature', FOOD_QUALITY: 'Food Quality',
  CLEANING: 'Cleaning', EQUIPMENT: 'Equipment', INCIDENT: 'Incident', CLOSING: 'Closing',
  OK: 'OK', NOT_OK: 'Not OK', NA: 'N/A',
};

export function labelOf(value: string | null | undefined): string {
  if (!value) return '—';
  return LABELS[value] ?? value.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}
