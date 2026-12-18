const mongoose = require('mongoose');

const CreditNoteItemSchema = new mongoose.Schema(
  {
    productId: { type: String, default: '' },
    codeReference: { type: String, default: '' },
    name: { type: String, default: '' },
    quantity: { type: Number, default: 0 },
    price: { type: Number, default: 0 },
    taxRate: { type: String, default: '0.00' },
    isExcluded: { type: Boolean, default: false },
    reason: { type: String, default: '' },
    raw: { type: Object, default: {} },
  },
  { _id: false }
);

const BillingSyncSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: ['never', 'success', 'failed'],
      default: 'never',
    },
    provider: { type: String, default: '' },
    providerStatus: { type: String, default: '' },
    message: { type: String, default: '' },
    httpStatus: { type: Number, default: null },
    adminUser: { type: String, default: '' },
    lastAttemptAt: { type: Date, default: null },
    lastSuccessAt: { type: Date, default: null },
  },
  { _id: false }
);

const InvoiceEmissionSchema = new mongoose.Schema(
  {
    state: {
      type: String,
      enum: ['processing', 'reconciliation_pending', 'completed', 'failed'],
      default: 'processing',
    },
    source: { type: String, default: '' },
    initiatedBy: { type: String, default: 'system' },
    lockToken: { type: String, default: '', select: false },
    lockExpiresAt: { type: Date, default: null },
    attempts: { type: Number, default: 1 },
    firstAttemptAt: { type: Date, default: null },
    lastAttemptAt: { type: Date, default: null },
    reconciliationRequestedAt: { type: Date, default: null },
    reconciledAt: { type: Date, default: null },
    confirmedNotFound: { type: Number, default: 0, min: 0 },
    completedAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
  },
  { _id: false }
);

const InvoiceTotalsSchema = new mongoose.Schema(
  {
    currency: { type: String, default: 'COP' },
    subtotal: { type: Number, default: 0 },
    productDiscount: { type: Number, default: 0 },
    subtotalAfterDiscount: { type: Number, default: 0 },
    originalShipping: { type: Number, default: 0 },
    shippingDiscount: { type: Number, default: 0 },
    shipping: { type: Number, default: 0 },
    totalDiscount: { type: Number, default: 0 },
    taxableBase: { type: Number, default: 0 },
    taxAmount: { type: Number, default: 0 },
    total: { type: Number, default: 0 },
  },
  { _id: false }
);

const OfficialDocumentFileSchema = new mongoose.Schema(
  {
    available: { type: Boolean, default: false },
    provider: { type: String, default: '' },
    invoiceNumber: { type: String, default: '' },
    cufe: { type: String, default: '' },
    cude: { type: String, default: '' },
    fileName: { type: String, default: '' },
    contentType: { type: String, default: '' },
    byteLength: { type: Number, default: 0 },
    sha256: { type: String, default: '' },
    lastDownloadedAt: { type: Date, default: null },
  },
  { _id: false }
);

const OfficialDocumentsSchema = new mongoose.Schema(
  {
    pdf: { type: OfficialDocumentFileSchema, default: undefined },
    xml: { type: OfficialDocumentFileSchema, default: undefined },
  },
  { _id: false }
);

const InvoiceEmailAttachmentSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['pdf', 'xml'], required: true },
    fileName: { type: String, default: '' },
    contentType: { type: String, default: '' },
    byteLength: { type: Number, default: 0 },
    sha256: { type: String, default: '' },
  },
  { _id: false }
);

const InvoiceEmailAttemptSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ['sent', 'error'], required: true },
    recipient: { type: String, default: '' },
    source: { type: String, enum: ['automatic', 'manual'], default: 'manual' },
    initiatedBy: { type: String, default: '' },
    messageId: { type: String, default: '' },
    errorMessage: { type: String, default: '' },
    attemptedAt: { type: Date, default: Date.now },
    attachments: { type: [InvoiceEmailAttachmentSchema], default: [] },
  },
  { _id: false }
);

const InvoiceEmailDeliverySchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: ['pending', 'sending', 'sent', 'error'],
      default: 'pending',
    },
    recipient: { type: String, default: '' },
    source: { type: String, enum: ['automatic', 'manual'], default: 'automatic' },
    initiatedBy: { type: String, default: '' },
    attempts: { type: Number, default: 0 },
    messageId: { type: String, default: '' },
    lastError: { type: String, default: '' },
    lastAttemptAt: { type: Date, default: null },
    lastSentAt: { type: Date, default: null },
    attachments: { type: [InvoiceEmailAttachmentSchema], default: [] },
    history: { type: [InvoiceEmailAttemptSchema], default: [] },
  },
  { _id: false }
);

const CreditNoteSchema = new mongoose.Schema(
  {
    idempotencyKey: { type: String, default: '' },
    requestFingerprint: { type: String, default: '' },

    type: {
      type: String,
      enum: ['total', 'partial'],
      default: 'total',
    },

    status: {
      type: String,
      enum: [
        'pending',
        'processing',
        'sent',
        'validated',
        'rejected',
        'failed',
        'deleted',
      ],
      default: 'pending',
    },

    reasonCode: { type: String, default: '' },
    reasonText: { type: String, default: '' },

    referenceCode: { type: String, default: '' },
    billNumber: { type: String, default: '' },

    emission: {
      type: InvoiceEmissionSchema,
      default: undefined,
    },

    totalAmount: { type: Number, default: 0 },
    subtotal: { type: Number, default: 0 },
    taxAmount: { type: Number, default: 0 },

    items: {
      type: [CreditNoteItemSchema],
      default: [],
    },

    provider: {
      name: { type: String, default: 'factus' },
      id: { type: Number, default: null },
      status: { type: String, default: '' },
      number: { type: String, default: '' },
      cufe: { type: String, default: '' },
      cude: { type: String, default: '' },
      isValidated: { type: Boolean, default: false },
      validatedAt: { type: String, default: '' },
      links: { type: Object, default: {} },
      raw: { type: Object, default: {} },
    },

    providerErrors: {
      type: Object,
      default: {},
    },

    errorMessage: { type: String, default: '' },

    sync: {
      type: BillingSyncSchema,
      default: () => ({}),
    },

    officialDocuments: {
      type: OfficialDocumentsSchema,
      default: undefined,
    },

    createdBy: { type: String, default: 'admin' },
    createdAt: { type: Date, default: Date.now },
    sentAt: Date,
    validatedAt: Date,
    rejectedAt: Date,
    failedAt: Date,
    deletedAt: Date,
  },
  { _id: true }
);

const ElectronicInvoiceSchema = new mongoose.Schema(
  {
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
      index: true,
    },

    orderNumber: {
      type: String,
      required: true,
      index: true,
    },

    // Una clave estable por orden reserva la emisión antes de llamar al proveedor.
    // El índice parcial permite conservar documentos históricos que aún no la tienen.
    idempotencyKey: {
      type: String,
      trim: true,
    },

    required: {
      type: Boolean,
      default: false,
    },

    status: {
      type: String,
      enum: [
        'pending',
        'processing',
        'reconciliation_pending',
        'generated',
        'sent',
        'accepted',
        'rejected',
        'failed',
        'error',
      ],
      default: 'pending',
      index: true,
    },

    emission: {
      type: InvoiceEmissionSchema,
      default: undefined,
    },

    totals: {
      type: InvoiceTotalsSchema,
      default: undefined,
    },

    customer: {
      documentType: String,
      documentNumber: String,
      dv: String,
      personType: String,
      firstName: String,
      lastName: String,
      businessName: String,
      email: String,
      phone: String,
      address: String,
      city: String,
      municipalityCode: String,
      department: String,
      departmentCode: String,
      country: String,
      countryCode: String,
      tributeCode: String,
    },

    fiscalInfo: {
      nit: { type: String, default: '' },
      taxRegime: { type: String, default: '' },
      legalRepresentative: { type: String, default: '' },
      billingEmail: { type: String, default: '' },
    },

    dianResolution: {
      resolutionNumber: { type: String, default: '' },
      prefix: { type: String, default: '' },
      rangeFrom: { type: Number, default: 1 },
      rangeTo: { type: Number, default: 1 },
      currentNumber: { type: Number, default: 1 },
      resolutionDate: { type: String, default: '' },
      expirationDate: { type: String, default: '' },
      documentType: { type: String, default: '' },
    },

    legalTexts: {
      invoiceLegalText: { type: String, default: '' },
      internalReceiptNote: { type: String, default: '' },
    },

    invoiceNumber: String,
    cufe: String,

    pdfUrl: String,
    xmlUrl: String,
    xmlContent: String,
    qrUrl: String,

    officialDocuments: {
      type: OfficialDocumentsSchema,
      default: undefined,
    },

    emailDelivery: {
      type: InvoiceEmailDeliverySchema,
      default: () => ({}),
    },

    provider: {
      name: { type: String, default: '' },
      id: { type: Number, default: null },
      status: { type: String, default: '' },
      referenceCode: { type: String, default: '' },
      number: { type: String, default: '' },
      cufe: { type: String, default: '' },
      isValidated: { type: Boolean, default: false },
      validatedAt: { type: String, default: '' },
      links: { type: Object, default: {} },
      raw: { type: Object, default: {} },
    },

    dianResponse: {
      stage: { type: String, default: '' },
      environment: { type: String, default: '' },
      issueDate: { type: String, default: '' },
      issueTime: { type: String, default: '' },
      message: { type: String, default: '' },
      code: { type: String, default: '' },
      raw: { type: Object, default: {} },
    },

    errorMessage: String,

    providerErrors: {
      type: Object,
      default: {},
    },

    sync: {
      type: BillingSyncSchema,
      default: () => ({}),
    },

    creditNotes: {
      type: [CreditNoteSchema],
      default: [],
    },

    creditNoteControl: {
      state: {
        type: String,
        enum: ['idle', 'processing'],
        default: 'idle',
      },
      lockToken: { type: String, default: '', select: false },
      requestKey: { type: String, default: '' },
      lockedAt: { type: Date, default: null },
    },

    generatedAt: Date,
    sentAt: Date,
    acceptedAt: Date,
    rejectedAt: Date,
    failedAt: Date,
  },
  { timestamps: true }
);

ElectronicInvoiceSchema.index({ status: 1, createdAt: -1 });
ElectronicInvoiceSchema.index({ 'emission.state': 1, 'emission.lastAttemptAt': 1 });
ElectronicInvoiceSchema.index(
  { 'emailDelivery.status': 1, 'emailDelivery.lastAttemptAt': 1 },
  { name: 'billing_operations_email_delivery' }
);
ElectronicInvoiceSchema.index(
  {
    'creditNotes.status': 1,
    'creditNotes.emission.lastAttemptAt': 1,
  },
  { name: 'billing_operations_credit_note_emission' }
);
ElectronicInvoiceSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    name: 'uniq_electronic_invoice_idempotency_key',
  }
);
ElectronicInvoiceSchema.index({ invoiceNumber: 1 });
ElectronicInvoiceSchema.index({ cufe: 1 });
ElectronicInvoiceSchema.index({ 'creditNotes.referenceCode': 1 });
ElectronicInvoiceSchema.index({ 'creditNotes.idempotencyKey': 1 });
ElectronicInvoiceSchema.index({ 'creditNotes.status': 1 });
ElectronicInvoiceSchema.index(
  { generatedAt: -1 },
  { name: 'billing_report_generated_at' }
);
ElectronicInvoiceSchema.index(
  { acceptedAt: -1 },
  { name: 'billing_report_accepted_at' }
);
ElectronicInvoiceSchema.index(
  { 'provider.validatedAt': -1 },
  { name: 'billing_report_provider_validated_at' }
);
ElectronicInvoiceSchema.index(
  { 'dianResponse.issueDate': -1 },
  { name: 'billing_report_dian_issue_date' }
);
ElectronicInvoiceSchema.index(
  { 'creditNotes.createdAt': -1 },
  { name: 'billing_report_credit_note_created_at' }
);
ElectronicInvoiceSchema.index(
  { 'creditNotes.validatedAt': -1 },
  { name: 'billing_report_credit_note_validated_at' }
);
ElectronicInvoiceSchema.index(
  { 'creditNotes.provider.validatedAt': -1 },
  { name: 'billing_report_credit_note_provider_validated_at' }
);
ElectronicInvoiceSchema.index(
  {
    'creditNotes.status': 1,
    'creditNotes.type': 1,
    'creditNotes.createdAt': -1,
  },
  { name: 'billing_credit_notes_status_type_date' }
);

const { installOrderScope, finalizeOrderIndexes } = require('../saas/orders/orderScope');
const { financeTenancyEnabled } = require('../saas/finance/financeScope');
if (financeTenancyEnabled()) require('../saas/catalog/tenantPersistence').installTenantScope(ElectronicInvoiceSchema, { modelName: 'ElectronicInvoice', lookups: ['orders'] });
else installOrderScope(ElectronicInvoiceSchema, 'ElectronicInvoice');
finalizeOrderIndexes(ElectronicInvoiceSchema);

module.exports =
  mongoose.models.ElectronicInvoice ||
  mongoose.model('ElectronicInvoice', ElectronicInvoiceSchema);
