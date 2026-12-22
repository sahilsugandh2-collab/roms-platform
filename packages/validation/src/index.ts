import { z } from 'zod';
import {
  CHECKLIST_CATEGORIES,
  CHECKLIST_FREQUENCIES,
  EMPLOYMENT_STATUSES,
  ORDER_CHANNELS,
  PAYMENT_METHODS,
  RECURRENCE_RULES,
  TASK_PRIORITIES,
} from '@roms/shared-types';

// ─────────────────────────── primitives ───────────────────────────
export const uuid = z.uuid('Must be a valid ID');
export const email = z.email('Enter a valid email address').max(200).transform((v) => v.toLowerCase().trim());
export const shortText = (label: string, max = 200) => z.string().trim().min(1, `${label} is required`).max(max, `${label} is too long`);
export const optionalText = (max = 2000) => z.string().trim().max(max).optional().nullable();
export const positiveNumber = z.coerce.number().positive('Must be greater than zero');
export const nonNegativeNumber = z.coerce.number().min(0, 'Cannot be negative');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'Use YYYY-MM-DD format');
const dateTime = z.string().min(1).refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date/time');
const timeString = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm format');
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #E11D48');
const nullableUuid = z.union([uuid, z.literal(''), z.null()]).optional().transform((v) => (v ? v : null));

// ─────────────────────────── auth & users ───────────────────────────
export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required').max(200),
  mfaCode: z.string().regex(/^\d{6}$/, 'Enter the 6-digit authenticator code').optional(),
});
export const mfaCodeSchema = z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit authenticator code') });
export const mfaDisableSchema = z.object({ password: z.string().min(1, 'Password is required') });
export const forgotPasswordSchema = z.object({ email });
export const resetPasswordSchema = z.object({
  token: z.string().min(10),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must include a letter')
    .regex(/[0-9]/, 'Password must include a number'),
});
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must include a letter')
    .regex(/[0-9]/, 'Password must include a number'),
});
export const updateProfileSchema = z.object({
  fullName: shortText('Full name', 120),
  phone: optionalText(30),
  avatarUrl: optionalText(500),
});
export const createUserSchema = z.object({
  email,
  fullName: shortText('Full name', 120),
  phone: optionalText(30),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  isActive: z.boolean().optional().default(true),
  assignments: z
    .array(
      z.object({
        roleId: uuid,
        outletId: nullableUuid,
      }),
    )
    .min(1, 'Assign at least one role'),
});
export const updateUserSchema = z.object({
  fullName: shortText('Full name', 120).optional(),
  phone: optionalText(30),
  isActive: z.boolean().optional(),
  assignments: z
    .array(z.object({ roleId: uuid, outletId: nullableUuid }))
    .min(1, 'Assign at least one role')
    .optional(),
});
export const adminResetPasswordSchema = z.object({
  newPassword: z.string().min(8, 'Password must be at least 8 characters').max(128),
});
export const roleSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .regex(/^[a-z][a-z0-9_]*$/, 'Use lowercase letters, numbers and underscores'),
  name: shortText('Role name', 100),
  description: optionalText(300),
  permissionCodes: z.array(z.string().min(1)).min(1, 'Select at least one permission'),
});
export const updateRoleSchema = z.object({
  name: shortText('Role name', 100).optional(),
  description: optionalText(300),
  permissionCodes: z.array(z.string().min(1)).min(1).optional(),
});

// ─────────────────────────── outlets ───────────────────────────
const taxConfigSchema = z.object({
  pricesIncludeTax: z.boolean().default(false),
  roundOff: z.boolean().default(false),
  defaultTaxRate: nonNegativeNumber.max(100).default(5),
  gstin: optionalText(30),
  fssaiNumber: optionalText(30),
  serviceChargePercent: nonNegativeNumber.max(100).optional().default(0),
});
export const createOutletSchema = z.object({
  name: shortText('Outlet name', 120),
  code: z
    .string()
    .trim()
    .min(2)
    .max(12)
    .regex(/^[A-Za-z0-9_-]+$/, 'Code may contain letters, numbers, - and _')
    .transform((v) => v.toUpperCase()),
  address: optionalText(300),
  city: optionalText(100),
  state: optionalText(100),
  pincode: optionalText(12),
  phone: optionalText(30),
  email: z.union([email, z.literal(''), z.null()]).optional(),
  timezone: z.string().default('Asia/Kolkata'),
  businessHours: z.record(z.string(), z.any()).optional(),
  taxConfig: taxConfigSchema.partial().optional(),
  settings: z.record(z.string(), z.any()).optional(),
  isActive: z.boolean().optional().default(true),
});
export const updateOutletSchema = createOutletSchema.partial();
export const updateOrganizationSchema = z.object({
  name: shortText('Organization name', 150).optional(),
  legalName: optionalText(200),
  phone: optionalText(30),
  email: z.union([email, z.literal(''), z.null()]).optional(),
  address: optionalText(300),
  gstin: optionalText(30),
  currency: z.string().length(3).optional(),
  timezone: z.string().optional(),
  settings: z.record(z.string(), z.any()).optional(),
});

// ─────────────────────────── menu & tables ───────────────────────────
export const categorySchema = z.object({
  name: shortText('Category name', 100),
  description: optionalText(300),
  imageUrl: optionalText(500),
  sortOrder: z.coerce.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});
export const menuItemSchema = z.object({
  categoryId: uuid,
  name: shortText('Item name', 120),
  description: optionalText(500),
  sku: optionalText(40),
  imageUrl: optionalText(500),
  basePrice: nonNegativeNumber,
  taxRate: nonNegativeNumber.max(100).default(5),
  isVeg: z.boolean().default(true),
  isActive: z.boolean().default(true),
  prepMinutes: z.coerce.number().int().min(0).max(240).default(10),
  modifierGroupIds: z.array(uuid).optional().default([]),
});
export const menuItemOutletSettingSchema = z.object({
  outletId: uuid,
  price: nonNegativeNumber.optional().nullable(),
  isAvailable: z.boolean().optional(),
  isQrEnabled: z.boolean().optional(),
  taxRate: nonNegativeNumber.max(100).optional().nullable(),
});
export const modifierGroupSchema = z.object({
  name: shortText('Group name', 100),
  minSelect: z.coerce.number().int().min(0).max(20).default(0),
  maxSelect: z.coerce.number().int().min(1).max(20).default(1),
  isRequired: z.boolean().default(false),
  sortOrder: z.coerce.number().int().min(0).default(0),
  options: z
    .array(
      z.object({
        id: uuid.optional(),
        name: shortText('Option name', 100),
        priceDelta: z.coerce.number().min(-100000).max(100000).default(0),
        isActive: z.boolean().default(true),
        sortOrder: z.coerce.number().int().min(0).default(0),
      }),
    )
    .min(1, 'Add at least one option'),
}).refine((v) => v.maxSelect >= v.minSelect, { message: 'Max selections must be >= min selections', path: ['maxSelect'] });
export const tableSchema = z.object({
  name: shortText('Table name', 60),
  section: optionalText(60),
  seats: z.coerce.number().int().min(1).max(50).default(4),
  sortOrder: z.coerce.number().int().min(0).default(0),
  status: z.enum(['AVAILABLE', 'OCCUPIED', 'RESERVED', 'INACTIVE']).optional().default('AVAILABLE'),
});
export const tableStatusSchema = z.object({ status: z.enum(['AVAILABLE', 'OCCUPIED', 'RESERVED', 'INACTIVE']) });
export const updateOutletSettingsSchema = z.object({
  qrPayBeforeSubmit: z.boolean().optional(),
  receiptFooter: z.string().max(500).optional(),
  consumptionTrigger: z.enum(['ACCEPTED', 'READY', 'SERVED']).optional(),
  lowStockAlerts: z.boolean().optional(),
  delayedOrderMinutes: z.coerce.number().int().min(1).max(240).optional(),
  discountLimitPercent: z.coerce.number().min(0).max(100).optional(),
  stockAdjustmentApprovalThreshold: z.coerce.number().min(0).optional(),
  enableQrOrdering: z.boolean().optional(),
  enableQrPayment: z.boolean().optional(),
  qrPaymentNote: z.string().max(300).optional(),
});
export const stationSchema = z.object({
  name: shortText('Station name', 80),
  code: z.string().trim().min(2).max(16).regex(/^[A-Za-z0-9_-]+$/).transform((v) => v.toUpperCase()),
  description: optionalText(200),
  isActive: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).default(0),
});
export const stationRouteSchema = z.object({
  outletId: uuid,
  menuItemId: uuid,
  stationIds: z.array(uuid).min(1, 'Select at least one station'),
});

// ─────────────────────────── POS orders ───────────────────────────
export const orderItemInputSchema = z.object({
  menuItemId: uuid,
  quantity: z.coerce.number().int().min(1, 'Quantity must be at least 1').max(99),
  modifierOptionIds: z.array(uuid).optional().default([]),
  instructions: z.string().trim().max(300).optional().nullable(),
});
export const discountSchema = z.object({
  type: z.enum(['PERCENT', 'AMOUNT']),
  value: nonNegativeNumber,
  reason: z.string().trim().min(1, 'Discount reason is required').max(200),
});
export const createOrderSchema = z.object({
  outletId: uuid,
  channel: z.enum(ORDER_CHANNELS),
  tableId: nullableUuid,
  customerName: optionalText(120),
  customerPhone: optionalText(20),
  guestCount: z.coerce.number().int().min(1).max(100).optional().nullable(),
  waiterId: nullableUuid,
  orderNote: z.string().trim().max(500).optional().nullable(),
  items: z.array(orderItemInputSchema).min(1, 'Add at least one item').max(100),
  discount: discountSchema.optional().nullable(),
  idempotencyKey: z.string().min(8).max(100).optional(),
  autoConfirm: z.boolean().optional().default(false),
});
export const qrOrderSchema = z.object({
  items: z.array(orderItemInputSchema).min(1, 'Add at least one item').max(50),
  customerName: z.string().trim().min(2, 'Please enter your name').max(80),
  customerPhone: z.string().trim().regex(/^[0-9+\-\s]{8,15}$/, 'Enter a valid phone number'),
  guestCount: z.coerce.number().int().min(1).max(50).optional().nullable(),
  orderNote: z.string().trim().max(300).optional().nullable(),
  idempotencyKey: z.string().min(8).max(100).optional(),
});
export const orderStatusSchema = z.object({
  status: z.enum(['CONFIRMED', 'IN_PROGRESS', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED']),
  note: z.string().trim().max(300).optional().nullable(),
});
export const orderItemStatusSchema = z.object({
  status: z.enum(['ACCEPTED', 'IN_PROGRESS', 'READY', 'SERVED', 'CANCELLED']),
  reason: z.string().trim().max(300).optional().nullable(),
});
export const cancelOrderSchema = z.object({ reason: z.string().trim().min(3, 'Provide a cancellation reason').max(300) });
export const cancelItemSchema = z.object({ reason: z.string().trim().min(3, 'Provide a cancellation reason').max(300) });
export const applyDiscountSchema = discountSchema;
export const paymentEntrySchema = z.object({
  method: z.enum(PAYMENT_METHODS),
  amount: positiveNumber,
  referenceNo: optionalText(80),
  notes: optionalText(200),
});
export const collectPaymentSchema = z.object({
  payments: z.array(paymentEntrySchema).min(1, 'Add at least one payment').max(6),
  idempotencyKey: z.string().min(8).max(100).optional(),
});
export const refundRequestSchema = z.object({
  orderId: uuid,
  paymentId: nullableUuid,
  amount: positiveNumber,
  reason: z.string().trim().min(3, 'Refund reason is required').max(300),
  method: z.enum(PAYMENT_METHODS).optional(),
});
export const refundDecisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  note: optionalText(300),
});

// ─────────────────────────── inventory ───────────────────────────
export const uomSchema = z.object({
  code: z.string().trim().min(1).max(10).transform((v) => v.toLowerCase()),
  name: shortText('Unit name', 50),
  kind: z.enum(['WEIGHT', 'VOLUME', 'COUNT']),
  factorToBase: positiveNumber,
});
export const inventoryCategorySchema = z.object({ name: shortText('Category name', 100), description: optionalText(300) });
export const inventoryItemSchema = z.object({
  sku: shortText('SKU', 40).transform((v) => v.toUpperCase()),
  name: shortText('Item name', 120),
  categoryId: nullableUuid,
  baseUnitId: uuid,
  purchaseUnitId: nullableUuid,
  reorderLevel: nonNegativeNumber.default(0),
  reorderQty: nonNegativeNumber.optional().nullable(),
  costPerBaseUnit: nonNegativeNumber.default(0),
  isActive: z.boolean().default(true),
  storageType: optionalText(60),
  defaultSupplierId: nullableUuid,
});
export const inventoryLocationSchema = z.object({
  outletId: uuid,
  name: shortText('Location name', 80),
  code: z.string().trim().min(2).max(16).regex(/^[A-Za-z0-9_-]+$/).transform((v) => v.toUpperCase()),
  type: z.enum(['MAIN_STORE', 'KITCHEN', 'BAR', 'FRIDGE', 'FREEZER', 'OTHER']).default('MAIN_STORE'),
  isActive: z.boolean().default(true),
});
export const openingStockSchema = z.object({
  outletId: uuid,
  locationId: uuid,
  inventoryItemId: uuid,
  quantity: positiveNumber,
  unitCost: nonNegativeNumber.default(0),
  note: optionalText(200),
});
export const manualStockMovementSchema = z.object({
  outletId: uuid,
  locationId: uuid,
  inventoryItemId: uuid,
  movementType: z.enum(['MANUAL_ISSUE', 'WASTAGE']),
  quantity: positiveNumber,
  reason: z.string().trim().min(3, 'Reason is required').max(300),
  notes: optionalText(300),
});
export const stockAdjustmentSchema = z.object({
  outletId: uuid,
  locationId: uuid,
  inventoryItemId: uuid,
  direction: z.enum(['IN', 'OUT']),
  quantity: positiveNumber,
  reason: z.string().trim().min(3, 'Reason is required').max(300),
});
export const adjustmentDecisionSchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: optionalText(300) });
export const stockCountCreateSchema = z.object({
  outletId: uuid,
  locationId: uuid,
  notes: optionalText(300),
});
export const stockCountSubmitSchema = z.object({
  lines: z
    .array(z.object({ inventoryItemId: uuid, countedQty: nonNegativeNumber }))
    .min(1, 'Enter at least one counted quantity'),
});
export const stockTransferSchema = z.object({
  fromOutletId: uuid,
  fromLocationId: uuid,
  toOutletId: uuid,
  toLocationId: uuid,
  notes: optionalText(300),
  items: z.array(z.object({ inventoryItemId: uuid, quantity: positiveNumber })).min(1, 'Add at least one item'),
});

// ─────────────────────────── recipes ───────────────────────────
export const recipeSchema = z.object({
  menuItemId: uuid,
  name: shortText('Recipe name', 120),
  yieldQty: positiveNumber.default(1),
  yieldUnit: optionalText(30),
  portionSize: optionalText(40),
  instructions: optionalText(3000),
  ingredients: z
    .array(
      z.object({
        inventoryItemId: nullableUuid,
        subRecipeId: nullableUuid,
        quantity: positiveNumber,
        unitId: uuid,
        wastagePercent: nonNegativeNumber.max(100).default(0),
        notes: optionalText(200),
      }),
    )
    .min(1, 'Add at least one ingredient'),
});

export const billScanLineSchema = z.object({
  rawName: shortText('Product name', 150),
  inventoryItemId: nullableUuid,
  createNewItem: z.boolean().default(false),
  newItemName: optionalText(120),
  newItemSku: optionalText(40),
  newItemCategoryId: nullableUuid,
  quantity: positiveNumber,
  unitId: uuid,
  unitPrice: nonNegativeNumber.default(0),
  wastagePercent: nonNegativeNumber.max(100).default(0),
  includeInRecipe: z.boolean().default(true),
  updateInventory: z.boolean().default(true),
  notes: optionalText(200),
});

export const billScanRecipeSchema = z.object({
  mode: z.enum(['CREATE', 'NEW_VERSION', 'NONE']).default('CREATE'),
  menuItemId: nullableUuid,
  recipeId: nullableUuid,
  newMenuItem: z
    .object({
      name: shortText('Dish name', 120),
      categoryId: nullableUuid,
      basePrice: nonNegativeNumber.default(0),
      taxRate: nonNegativeNumber.max(100).default(5),
      isVeg: z.boolean().default(true),
    })
    .optional()
    .nullable(),
  name: optionalText(120),
  yieldQty: positiveNumber.default(1),
  yieldUnit: optionalText(30),
  portionSize: optionalText(40),
  instructions: optionalText(3000),
});

export const billScanApplySchema = z.object({
  outletId: uuid,
  locationId: uuid,
  mode: z.enum(['STOCK_IN', 'STOCK_OUT']).default('STOCK_IN'),
  imageUrl: optionalText(500),
  vendorName: optionalText(150),
  billNumber: optionalText(80),
  billDate: optionalText(30),
  updateUnitCosts: z.boolean().default(true),
  recipe: billScanRecipeSchema.optional().nullable(),
  lines: z.array(billScanLineSchema).min(1, 'Include at least one product line'),
  idempotencyKey: z.string().min(8).max(100).optional(),
});

// ─────────────────────────── procurement ───────────────────────────
export const supplierSchema = z.object({
  name: shortText('Supplier name', 150),
  contactPerson: optionalText(120),
  phone: optionalText(30),
  email: z.union([email, z.literal(''), z.null()]).optional(),
  address: optionalText(300),
  gstin: optionalText(30),
  paymentTermsDays: z.coerce.number().int().min(0).max(365).default(0),
  notes: optionalText(500),
  isActive: z.boolean().default(true),
});
export const supplierItemSchema = z.object({
  supplierId: uuid,
  inventoryItemId: uuid,
  supplierSku: optionalText(60),
  lastPurchasePrice: nonNegativeNumber.optional().nullable(),
  leadTimeDays: z.coerce.number().int().min(0).max(365).optional().nullable(),
  isPreferred: z.boolean().default(false),
});
export const purchaseRequestSchema = z.object({
  outletId: uuid,
  requiredByDate: isoDate.optional().nullable(),
  notes: optionalText(500),
  lines: z
    .array(
      z.object({
        inventoryItemId: uuid,
        quantity: positiveNumber,
        unitId: uuid,
        estimatedUnitPrice: nonNegativeNumber.default(0),
        notes: optionalText(200),
      }),
    )
    .min(1, 'Add at least one line'),
});
export const purchaseRequestDecisionSchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: optionalText(300) });
export const purchaseOrderSchema = z.object({
  supplierId: uuid,
  outletId: uuid,
  purchaseRequestId: nullableUuid,
  expectedDeliveryDate: isoDate.optional().nullable(),
  notes: optionalText(500),
  lines: z
    .array(
      z.object({
        inventoryItemId: uuid,
        quantity: positiveNumber,
        unitId: uuid,
        unitPrice: nonNegativeNumber,
        taxRate: nonNegativeNumber.max(100).default(5),
      }),
    )
    .min(1, 'Add at least one line'),
});
export const goodsReceiptSchema = z.object({
  purchaseOrderId: uuid,
  locationId: uuid,
  invoiceNo: optionalText(60),
  invoiceDate: isoDate.optional().nullable(),
  notes: optionalText(300),
  lines: z
    .array(
      z.object({
        purchaseOrderLineId: uuid,
        quantity: positiveNumber,
        unitCost: nonNegativeNumber.optional().nullable(),
        batchNo: optionalText(60),
        expiryDate: isoDate.optional().nullable(),
      }),
    )
    .min(1, 'Enter received quantities'),
});
export const supplierInvoiceSchema = z.object({
  outletId: uuid,
  supplierId: uuid,
  purchaseOrderId: nullableUuid,
  goodsReceiptId: nullableUuid,
  invoiceNumber: shortText('Invoice number', 60),
  invoiceDate: isoDate,
  dueDate: isoDate.optional().nullable(),
  subtotal: nonNegativeNumber,
  taxTotal: nonNegativeNumber.default(0),
  notes: optionalText(300),
});
export const supplierPaymentSchema = z.object({
  outletId: uuid,
  amount: positiveNumber,
  method: z.enum(['CASH', 'UPI', 'CARD', 'BANK', 'CHEQUE', 'OTHER']),
  referenceNo: optionalText(80),
  paidAt: dateTime.optional(),
  notes: optionalText(300),
});

// ─────────────────────────── tasks ───────────────────────────
export const taskSchema = z.object({
  outletId: uuid,
  title: shortText('Task title', 150),
  description: optionalText(2000),
  departmentId: nullableUuid,
  priority: z.enum(TASK_PRIORITIES).default('MEDIUM'),
  assignedToEmployeeId: nullableUuid,
  dueAt: dateTime.optional().nullable(),
  recurrenceRule: z.enum(RECURRENCE_RULES).default('NONE'),
  recurrenceEndDate: isoDate.optional().nullable(),
});
export const taskUpdateSchema = z.object({
  title: shortText('Task title', 150).optional(),
  description: optionalText(2000),
  priority: z.enum(TASK_PRIORITIES).optional(),
  assignedToEmployeeId: nullableUuid,
  dueAt: dateTime.optional().nullable(),
});
export const taskActionSchema = z.object({
  action: z.enum(['ACCEPT', 'START', 'SUBMIT', 'VERIFY', 'REJECT', 'REOPEN', 'CANCEL']),
  note: optionalText(500),
});
export const taskCommentSchema = z.object({ body: z.string().trim().min(1, 'Comment cannot be empty').max(1000) });

// ─────────────────────────── employees & attendance ───────────────────────────
export const departmentSchema = z.object({ name: shortText('Department name', 100), description: optionalText(300), isActive: z.boolean().default(true) });
export const employeeSchema = z.object({
  employeeCode: z.string().trim().min(2).max(20).transform((v) => v.toUpperCase()),
  fullName: shortText('Full name', 120),
  email: z.union([email, z.literal(''), z.null()]).optional(),
  phone: optionalText(20),
  departmentId: nullableUuid,
  designation: optionalText(80),
  outletId: nullableUuid,
  joiningDate: isoDate,
  employmentStatus: z.enum(EMPLOYMENT_STATUSES).default('ACTIVE'),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT']).default('FULL_TIME'),
  userId: nullableUuid,
  address: optionalText(300),
  emergencyContact: optionalText(120),
});
export const shiftSchema = z.object({
  outletId: uuid,
  name: shortText('Shift name', 60),
  startTime: timeString,
  endTime: timeString,
  breakMinutes: z.coerce.number().int().min(0).max(180).default(30),
  isActive: z.boolean().default(true),
});
export const scheduleShiftSchema = z.object({
  employeeId: uuid,
  shiftId: uuid,
  workDate: isoDate,
  notes: optionalText(200),
});
export const attendanceCheckSchema = z.object({ employeeId: uuid, notes: optionalText(200) });
export const attendanceMarkSchema = z.object({
  employeeId: uuid,
  workDate: isoDate,
  status: z.enum(['PRESENT', 'ABSENT', 'LATE', 'HALF_DAY', 'ON_LEAVE']),
  checkInAt: dateTime.optional().nullable(),
  checkOutAt: dateTime.optional().nullable(),
  notes: optionalText(200),
});
export const leaveRequestSchema = z.object({
  employeeId: uuid,
  fromDate: isoDate,
  toDate: isoDate,
  type: z.enum(['CASUAL', 'SICK', 'EARNED', 'UNPAID', 'OTHER']),
  reason: z.string().trim().min(3).max(500),
});
export const leaveDecisionSchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: optionalText(300) });

// ─────────────────────────── finance ───────────────────────────
export const expenseCategorySchema = z.object({ name: shortText('Category name', 100), description: optionalText(300), isActive: z.boolean().default(true) });
export const expenseSchema = z.object({
  outletId: uuid,
  categoryId: uuid,
  amount: positiveNumber,
  expenseDate: isoDate,
  paymentMethod: z.enum(['CASH', 'UPI', 'CARD', 'BANK', 'OTHER']),
  vendorName: optionalText(150),
  description: z.string().trim().min(3, 'Description is required').max(500),
  receiptUrl: optionalText(500),
});
export const expenseDecisionSchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: optionalText(300) });
export const openCashSessionSchema = z.object({ outletId: uuid, openingFloat: nonNegativeNumber, notes: optionalText(300) });
export const closeCashSessionSchema = z.object({ countedCash: nonNegativeNumber, notes: optionalText(300) });
export const cashMovementSchema = z.object({
  type: z.enum(['CASH_IN', 'CASH_OUT']),
  amount: positiveNumber,
  reason: z.string().trim().min(3, 'Reason is required').max(300),
});

// ─────────────────────────── quality ───────────────────────────
export const checklistTemplateSchema = z.object({
  outletId: nullableUuid,
  title: shortText('Title', 150),
  description: optionalText(500),
  category: z.enum(CHECKLIST_CATEGORIES),
  frequency: z.enum(CHECKLIST_FREQUENCIES),
  assigneeRoleId: nullableUuid,
  isActive: z.boolean().default(true),
  items: z
    .array(
      z.object({
        label: shortText('Item label', 200),
        requiresPhoto: z.boolean().default(false),
        requiresValue: z.boolean().default(false),
        valueUnit: optionalText(20),
      }),
    )
    .min(1, 'Add at least one checklist item'),
});
export const checklistRunCreateSchema = z.object({
  outletId: uuid,
  templateId: uuid,
  runDate: isoDate.optional(),
  assignedToEmployeeId: nullableUuid,
});
export const checklistRunSubmitSchema = z.object({
  notes: optionalText(500),
  items: z
    .array(
      z.object({
        runItemId: uuid,
        result: z.enum(['OK', 'NOT_OK', 'NA']),
        value: optionalText(60),
        remarks: optionalText(300),
        photoUrl: optionalText(500),
      }),
    )
    .min(1, 'Complete the checklist items'),
});
export const checklistVerifySchema = z.object({ decision: z.enum(['VERIFY', 'REJECT']), note: optionalText(300) });

// ─────────────────────────── notifications ───────────────────────────
export const notificationPrefsSchema = z.object({
  preferences: z.array(z.object({ type: z.string().min(1), inApp: z.boolean(), email: z.boolean() })),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type QrOrderInput = z.infer<typeof qrOrderSchema>;
export type CollectPaymentInput = z.infer<typeof collectPaymentSchema>;
export type CreateOutletInput = z.infer<typeof createOutletSchema>;
export type RecipeInput = z.infer<typeof recipeSchema>;
