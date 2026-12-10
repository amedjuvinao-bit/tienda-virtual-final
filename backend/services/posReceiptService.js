// backend/services/posReceiptService.js

const { Writable } = require('stream');

const Order = require('../models/Order');
const ElectronicInvoice = require('../models/ElectronicInvoice');
const SiteSettings = require('../models/SiteSettings');
const { sendMail } = require('../lib/mail/mailer');
const { generateOrderPdf } = require('../lib/orderPdfGenerator');

function cleanText(value, max = 500) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, max);
}

function cleanEmail(value) {
  return cleanText(value, 180).toLowerCase();
}

function money(value) {
  const number = Number(value || 0);
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(number) ? number : 0);
}

function formatDate(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('es-CO', { hour12: false });
}

function createReceiptError(message, code, statusCode = 400, details = {}) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  error.details = details;
  return error;
}

function getOrderId(value) {
  return cleanText(value, 80);
}

function getCustomerEmail(order = {}, fallbackEmail = '') {
  return cleanEmail(
    fallbackEmail ||
      order.customer?.email ||
      order.customer?.emailOrPhone ||
      order.billing?.email ||
      ''
  );
}

function getCustomerName(order = {}) {
  return cleanText(order.customer?.name || order.customer?.fullName || 'Consumidor final', 160);
}

function getStoreInfo(settings = {}) {
  const store = settings?.store || settings?.theme?.store || {};
  const billing = settings?.billing || {};
  const fiscalInfo = billing?.fiscalInfo || {};

  return {
    name: cleanText(store.name || fiscalInfo.businessName || fiscalInfo.legalRepresentative || (settings?.theme?.contentProfile === 'clean' ? 'Tienda' : 'Rosa Boutique'), 160),
    businessName: cleanText(store.businessName || fiscalInfo.businessName || '', 180),
    nit: cleanText(fiscalInfo.nit || '', 80),
    email: cleanEmail(store.email || fiscalInfo.billingEmail || ''),
    phone: cleanText(store.phone || '', 80),
    address: cleanText(store.address || '', 220),
  };
}

function mapOrderItems(order = {}) {
  const rawItems = Array.isArray(order.items) && order.items.length > 0
    ? order.items
    : Array.isArray(order.cart)
      ? order.cart
      : [];

  return rawItems.map((item) => {
    const quantity = Number(item.quantity || item.qty || 1);
    const unitPrice = Number(item.unitPrice || item.price || item.priceNumber || 0);

    return {
      title: cleanText(item.title || item.name || item.product?.title || 'Producto', 220),
      size: cleanText(item.size || '', 80),
      color: cleanText(item.color || '', 120),
      variantLabel: cleanText(
        item.variantLabel ||
          (Array.isArray(item.variantAttributes)
            ? item.variantAttributes
                .map((attribute) => attribute?.value)
                .filter(Boolean)
                .join(' / ')
            : '') ||
          [item.size, item.color].filter(Boolean).join(' / '),
        300
      ),
      quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
      unitPrice: Number.isFinite(unitPrice) && unitPrice > 0 ? unitPrice : 0,
      subtotal: (Number.isFinite(quantity) && quantity > 0 ? quantity : 1) * (Number.isFinite(unitPrice) && unitPrice > 0 ? unitPrice : 0),
    };
  });
}

function serializeInvoice(invoice = null) {
  if (!invoice) {
    return {
      exists: false,
      status: 'not_generated',
      message: 'La factura electrónica será enviada una vez sea emitida.',
    };
  }

  return {
    exists: true,
    id: String(invoice._id || ''),
    status: invoice.status || '',
    invoiceNumber: invoice.invoiceNumber || invoice.provider?.number || '',
    cufe: invoice.cufe || invoice.provider?.cufe || '',
    pdfUrl: invoice.pdfUrl || invoice.provider?.links?.pdf || invoice.provider?.links?.pdf_url || '',
    xmlUrl: invoice.xmlUrl || invoice.provider?.links?.xml || invoice.provider?.links?.xml_url || '',
    qrUrl: invoice.qrUrl || '',
    generatedAt: invoice.generatedAt || invoice.createdAt || null,
    message: invoice.status === 'generated'
      ? 'Factura electrónica generada.'
      : 'Factura electrónica pendiente o con novedad del proveedor.',
  };
}

async function loadPosOrder(orderId, options = {}) {
  const cleanOrderId = getOrderId(orderId);

  if (!cleanOrderId) {
    throw createReceiptError('Debes indicar una orden POS.', 'POS_RECEIPT_ORDER_REQUIRED', 400);
  }

  const query = cleanOrderId.match(/^[0-9a-fA-F]{24}$/)
    ? { _id: cleanOrderId }
    : { orderNumber: cleanOrderId };

  if (Array.isArray(options.branchIds)) {
    const branchIds = options.branchIds
      .map((branchId) => cleanText(branchId, 80))
      .filter((branchId) => branchId.match(/^[0-9a-fA-F]{24}$/));
    query.branch = { $in: branchIds };
  }

  const order = await Order.findOne(query).lean();

  if (!order) {
    throw createReceiptError('Orden POS no encontrada.', 'POS_RECEIPT_ORDER_NOT_FOUND', 404, { orderId: cleanOrderId });
  }

  if (order.source !== 'pos') {
    throw createReceiptError('La orden indicada no corresponde a una venta POS.', 'POS_RECEIPT_NOT_POS_ORDER', 409, { orderId: cleanOrderId });
  }

  return order;
}

async function loadInvoiceForOrder(order) {
  if (!order?._id) return null;
  return ElectronicInvoice.findOne({ orderId: order._id }).lean();
}

async function buildPosReceipt(orderId, options = {}) {
  const order = await loadPosOrder(orderId, options);
  const settings = await SiteSettings.findOne().lean().catch(() => null);
  const invoice = await loadInvoiceForOrder(order);
  const store = getStoreInfo(settings || {});
  const items = mapOrderItems(order);

  return {
    order: {
      id: String(order._id),
      orderNumber: order.orderNumber || '',
      receiptNumber: order.pos?.receiptNumber || `REC-${order.orderNumber || ''}`,
      saleNumber: order.pos?.saleNumber || `POS-${order.orderNumber || ''}`,
      date: order.createdAt || order.pos?.confirmedAt || new Date(),
      status: order.status || '',
      fulfillmentStatus: order.fulfillmentStatus || '',
      source: order.source || '',
    },
    store,
    branch: order.branchSnapshot || {},
    cashier: order.cashierSnapshot || order.createdByAdminSnapshot || {},
    customer: {
      name: getCustomerName(order),
      email: cleanEmail(order.customer?.email || order.customer?.emailOrPhone || ''),
      phone: cleanText(order.customer?.phone || '', 80),
      documentType: cleanText(order.customer?.documentType || '', 40),
      documentNumber: cleanText(order.customer?.id || order.customer?.documentNumber || '', 80),
      address: cleanText(order.customer?.address || '', 220),
      city: cleanText(order.customer?.city || '', 120),
    },
    payment: {
      method: order.payment?.method || '',
      methodLabel: order.payment?.methodLabel || order.payment?.method || '',
      reference: cleanText(order.payment?.reference || '', 120),
      amount: Number(order.payment?.amount || order.total || 0),
      receivedAmount: Number(order.payment?.receivedAmount || order.payment?.amount || order.total || 0),
      changeAmount: Number(order.payment?.changeAmount || 0),
      splitPayments: (Array.isArray(order.payment?.splitPayments) ? order.payment.splitPayments : []).map((split) => ({
        method: cleanText(split.method || '', 40).toLowerCase(),
        methodLabel: cleanText(split.methodLabel || split.method || '', 80),
        reference: cleanText(split.reference || '', 120),
        amount: Number(split.amount || 0),
        receivedAmount: Number(split.receivedAmount || split.amount || 0),
        changeAmount: Number(split.changeAmount || 0),
      })),
      paidAt: order.payment?.paidAt || order.createdAt || null,
    },
    items,
    totals: {
      subtotal: Number(order.subtotal || 0),
      discount: Number(order.discount?.amount || 0),
      taxes: Number(order.taxes?.iva?.amount || 0),
      shipping: Number(order.shipping || 0),
      total: Number(order.total || 0),
    },
    invoice: serializeInvoice(invoice),
  };
}

function buildReceiptText(receipt) {
  const splitLines = receipt.payment.method === 'mixed'
    ? receipt.payment.splitPayments.map((split) => (
        `- ${split.methodLabel || split.method}: ${money(split.amount)}` +
        `${split.reference ? ` | Ref. ${split.reference}` : ''}` +
        `${split.changeAmount > 0 ? ` | Cambio ${money(split.changeAmount)}` : ''}`
      ))
    : [];
  const lines = [
    receipt.store.name,
    `Comprobante POS ${receipt.order.receiptNumber}`,
    `Orden: ${receipt.order.orderNumber}`,
    `Fecha: ${formatDate(receipt.order.date)}`,
    `Sede: ${receipt.branch?.name || ''}`,
    `Vendedor: ${receipt.cashier?.displayName || receipt.cashier?.username || ''}`,
    `Cliente: ${receipt.customer.name}`,
    '',
    'Productos:',
    ...receipt.items.map((item) => `- ${item.title}${item.variantLabel ? ` (${item.variantLabel})` : ''} x${item.quantity}: ${money(item.subtotal)}`),
    '',
    `Total: ${money(receipt.totals.total)}`,
    `Pago: ${receipt.payment.methodLabel || receipt.payment.method}`,
    ...(receipt.payment.method === 'cash'
      ? [
          `Recibido: ${money(receipt.payment.receivedAmount)}`,
          `Cambio: ${money(receipt.payment.changeAmount)}`,
        ]
      : []),
    ...(receipt.payment.reference ? [`Referencia: ${receipt.payment.reference}`] : []),
    ...splitLines,
    '',
    receipt.invoice.exists
      ? `Factura electronica: ${receipt.invoice.invoiceNumber || receipt.invoice.status}`
      : 'Factura electronica: pendiente de emision.',
  ];

  return lines.join('\n');
}

function escapeHtml(value) {
  return cleanText(value, 2000)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildReceiptHtml(receipt) {
  const invoiceLinks = [];
  const splitPaymentHtml = receipt.payment.method === 'mixed'
    ? `<div style="margin-top:8px;">${receipt.payment.splitPayments.map((split) => `
        <p style="margin:4px 0;">
          <strong>${escapeHtml(split.methodLabel || split.method)}:</strong> ${money(split.amount)}
          ${split.reference ? ` · Ref. ${escapeHtml(split.reference)}` : ''}
          ${split.changeAmount > 0 ? ` · Cambio ${money(split.changeAmount)}` : ''}
        </p>
      `).join('')}</div>`
    : '';
  if (receipt.invoice.pdfUrl) invoiceLinks.push(`<li><a href="${escapeHtml(receipt.invoice.pdfUrl)}">Descargar factura PDF</a></li>`);
  if (receipt.invoice.xmlUrl) invoiceLinks.push(`<li><a href="${escapeHtml(receipt.invoice.xmlUrl)}">Descargar factura XML</a></li>`);

  return `
    <div style="font-family: Arial, sans-serif; color:#222; line-height:1.5; max-width:720px; margin:0 auto;">
      <h2 style="margin:0 0 8px;">${escapeHtml(receipt.store.name)}</h2>
      <p style="margin:0 0 16px;color:#666;">Comprobante de venta POS</p>

      <div style="border:1px solid #eee;border-radius:14px;padding:16px;margin-bottom:16px;">
        <p><strong>Orden:</strong> ${escapeHtml(receipt.order.orderNumber)}</p>
        <p><strong>Comprobante:</strong> ${escapeHtml(receipt.order.receiptNumber)}</p>
        <p><strong>Fecha:</strong> ${escapeHtml(formatDate(receipt.order.date))}</p>
        <p><strong>Sede:</strong> ${escapeHtml(receipt.branch?.name || '')}</p>
        <p><strong>Vendedor:</strong> ${escapeHtml(receipt.cashier?.displayName || receipt.cashier?.username || '')}</p>
        <p><strong>Cliente:</strong> ${escapeHtml(receipt.customer.name)}</p>
      </div>

      <table style="width:100%;border-collapse:collapse;margin-bottom:16px;">
        <thead>
          <tr>
            <th align="left" style="border-bottom:1px solid #eee;padding:8px;">Producto</th>
            <th align="center" style="border-bottom:1px solid #eee;padding:8px;">Cant.</th>
            <th align="right" style="border-bottom:1px solid #eee;padding:8px;">Valor</th>
          </tr>
        </thead>
        <tbody>
          ${receipt.items.map((item) => `
            <tr>
              <td style="border-bottom:1px solid #f4f4f4;padding:8px;">
                <strong>${escapeHtml(item.title)}</strong><br />
                <span style="color:#777;font-size:12px;">${escapeHtml(item.variantLabel || '')}</span>
              </td>
              <td align="center" style="border-bottom:1px solid #f4f4f4;padding:8px;">${item.quantity}</td>
              <td align="right" style="border-bottom:1px solid #f4f4f4;padding:8px;">${money(item.subtotal)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>

      <div style="border:1px solid #eee;border-radius:14px;padding:16px;margin-bottom:16px;">
        <p><strong>Subtotal:</strong> ${money(receipt.totals.subtotal)}</p>
        <p><strong>Descuento:</strong> ${money(receipt.totals.discount)}</p>
        <p><strong>Impuestos:</strong> ${money(receipt.totals.taxes)}</p>
        <p style="font-size:18px;"><strong>Total pagado:</strong> ${money(receipt.totals.total)}</p>
        <p><strong>Método de pago:</strong> ${escapeHtml(receipt.payment.methodLabel || receipt.payment.method)}</p>
        ${receipt.payment.method === 'cash' ? `<p><strong>Recibido:</strong> ${money(receipt.payment.receivedAmount)}</p><p><strong>Cambio:</strong> ${money(receipt.payment.changeAmount)}</p>` : ''}
        ${receipt.payment.reference ? `<p><strong>Referencia:</strong> ${escapeHtml(receipt.payment.reference)}</p>` : ''}
        ${splitPaymentHtml}
      </div>

      <div style="border:1px solid #eee;border-radius:14px;padding:16px;">
        <p><strong>Factura electrónica:</strong> ${escapeHtml(receipt.invoice.message)}</p>
        ${receipt.invoice.invoiceNumber ? `<p><strong>Número:</strong> ${escapeHtml(receipt.invoice.invoiceNumber)}</p>` : ''}
        ${receipt.invoice.cufe ? `<p><strong>CUFE:</strong> ${escapeHtml(receipt.invoice.cufe)}</p>` : ''}
        ${invoiceLinks.length ? `<ul>${invoiceLinks.join('')}</ul>` : '<p>La factura electrónica será enviada una vez sea emitida.</p>'}
      </div>
    </div>
  `;
}

function normalizeOrderForOrderPdf(order = {}, receipt = {}) {
  const customer = order.customer || {};
  const items = Array.isArray(order.items) && order.items.length > 0
    ? order.items
    : Array.isArray(order.cart)
      ? order.cart
      : [];

  return {
    ...order,
    customer: {
      ...customer,
      name: customer.name || customer.fullName || receipt.customer?.name || 'Consumidor final',
      lastname: customer.lastname || '',
      id: customer.id || customer.documentNumber || receipt.customer?.documentNumber || '',
      email: customer.email || receipt.customer?.email || '',
      phone: customer.phone || receipt.customer?.phone || '',
      emailOrPhone: customer.emailOrPhone || customer.email || customer.phone || receipt.customer?.email || receipt.customer?.phone || '',
      address: customer.address || receipt.customer?.address || '',
      city: customer.city || receipt.customer?.city || '',
      department: customer.department || '',
      country: customer.country || 'CO',
    },
    payment: {
      ...(order.payment || {}),
      method: order.payment?.method || receipt.payment?.method || 'cash',
      status: order.payment?.status || order.status || 'paid',
    },
    items: items.map((item) => {
      const unitPrice = Number(item.unitPrice || item.price || item.priceNumber || item.product?.price || 0);
      return {
        ...item,
        title: item.title || item.name || item.product?.title || 'Producto',
        price: unitPrice,
        unitPrice,
        product: {
          ...(item.product || {}),
          title: item.product?.title || item.title || item.name || 'Producto',
          price: Number(item.product?.price || unitPrice || 0),
          sku: item.product?.sku || item.sku || '',
        },
      };
    }),
    cart: items,
    shipping: Number(order.shipping || 0),
    subtotal: Number(order.subtotal || receipt.totals?.subtotal || 0),
    total: Number(order.total || receipt.totals?.total || 0),
  };
}

function normalizeInvoiceForOrderPdf(invoice = null, order = {}) {
  if (!invoice) {
    return {
      orderNumber: order.orderNumber || '',
    };
  }

  return {
    ...invoice,
    orderNumber: order.orderNumber || invoice.orderNumber || invoice.invoiceNumber || '',
  };
}

async function renderOrderPdfToBuffer({ order, invoice, settings }) {
  const chunks = [];
  const sink = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.from(chunk));
      callback();
    },
  });

  sink.setHeader = () => {};
  sink.status = () => sink;

  const finished = new Promise((resolve, reject) => {
    sink.on('finish', () => resolve(Buffer.concat(chunks)));
    sink.on('error', reject);
  });

  await generateOrderPdf({
    order,
    invoice,
    settings,
    res: sink,
  });

  return finished;
}

async function buildReceiptPdfBuffer(receipt) {
  const order = await loadPosOrder(receipt?.order?.id || receipt?.order?.orderNumber);
  const settings = await SiteSettings.findOne().lean().catch(() => null);
  const invoice = await loadInvoiceForOrder(order);

  return renderOrderPdfToBuffer({
    order: normalizeOrderForOrderPdf(order, receipt),
    invoice: normalizeInvoiceForOrderPdf(invoice, order),
    settings: settings || {},
  });
}

async function sendPosReceiptEmail(orderId, options = {}) {
  const receipt = await buildPosReceipt(orderId, {
    branchIds: options.branchIds,
  });
  const to = getCustomerEmail({ customer: receipt.customer, billing: { email: receipt.customer.email } }, options.to);

  if (!to) {
    throw createReceiptError(
      'El cliente no tiene correo. Agrega un correo al cliente o escribe un destinatario.',
      'POS_RECEIPT_EMAIL_REQUIRED',
      400
    );
  }

  const pdfBuffer = await buildReceiptPdfBuffer(receipt);
  const attachments = [
    {
      filename: `comprobante-pos-${receipt.order.orderNumber}.pdf`,
      content: pdfBuffer,
      contentType: 'application/pdf',
    },
  ];

  if (receipt.invoice.exists && receipt.invoice.cufe) {
    attachments.push({
      filename: `factura-electronica-${receipt.invoice.invoiceNumber || receipt.order.orderNumber}.txt`,
      content: [
        `Factura electrónica: ${receipt.invoice.invoiceNumber || ''}`,
        `CUFE: ${receipt.invoice.cufe || ''}`,
        receipt.invoice.pdfUrl ? `PDF: ${receipt.invoice.pdfUrl}` : '',
        receipt.invoice.xmlUrl ? `XML: ${receipt.invoice.xmlUrl}` : '',
      ].filter(Boolean).join('\n'),
      contentType: 'text/plain; charset=utf-8',
    });
  }

  const subject = `Comprobante de compra - Orden ${receipt.order.orderNumber}`;
  const html = buildReceiptHtml(receipt);
  const text = buildReceiptText(receipt);

  await sendMail({
    to,
    subject,
    text,
    html,
    attachments,
  });

  return {
    ok: true,
    to,
    subject,
    receipt,
    invoice: receipt.invoice,
    message: `Comprobante enviado correctamente a ${to}.`,
  };
}

module.exports = {
  buildPosReceipt,
  buildReceiptText,
  buildReceiptHtml,
  buildReceiptPdfBuffer,
  sendPosReceiptEmail,
};
