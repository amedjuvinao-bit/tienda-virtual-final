'use strict';
// Tenant consultation exposes accounting facts, never provider payloads, saved
// document URLs or encrypted configuration snapshots copied into an invoice.
const pick = (value, fields) => Object.fromEntries(fields.filter(key => value?.[key] !== undefined && (value[key] === null || ['string', 'number', 'boolean'].includes(typeof value[key]) || value[key] instanceof Date)).map(key => [key, value[key]]));
function fiscalLabel(row) {
  if (!require('../factus/policy').factusEnabled()) return {};
  const value = row.dianResponse?.environment;
  return { environment: value === undefined ? require('../factus/readScope').currentInvoiceEnvironment() || 'sandbox' : value === '1' ? 'production' : 'sandbox' };
}
function invoiceSummary(row) {
  return {
    ...fiscalLabel(row),
    ...pick(row, ['id', 'orderNumber', 'required', 'status', 'invoiceNumber', 'cufe', 'creditNotesCount', 'createdAt', 'updatedAt', 'generatedAt', 'acceptedAt']),
    customer: pick(row.customer, ['businessName', 'firstName', 'lastName', 'name', 'email', 'documentType', 'documentNumber']),
    totals: pick(row.totals, ['subtotal', 'shipping', 'total', 'taxAmount', 'taxableBase', 'productDiscount', 'shippingDiscount']),
    provider: pick(row.provider, ['name', 'number', 'status', 'isValidated', 'validatedAt', 'cufe']),
    orderId: '', links: {}, hasPdf: false, hasXml: false,
    officialDocuments: { pdf: null, xml: null }, emailDelivery: { status: 'unavailable' },
  };
}
function creditNoteSummary(row) {
  return { ...fiscalLabel(row), ...pick(row, ['id', 'invoiceId', 'orderNumber', 'invoiceNumber', 'invoiceStatus', 'noteNumber', 'type', 'status', 'reasonCode', 'reasonText', 'subtotal', 'taxAmount', 'totalAmount', 'createdAt', 'updatedAt']),
    customer: invoiceSummary(row).customer, provider: pick(row.provider, ['name', 'number', 'status', 'isValidated', 'validatedAt']),
    invoice: invoiceSummary(row.invoice || {}), orderId: '', links: {}, hasPdf: false, hasXml: false };
}
module.exports = { invoiceSummary, creditNoteSummary };
