import api from '../../../lib/api';

export function createPaymentSettingsApi(api) {
async function fetchPaymentSettings() {
  const { data } = await api.get('/api/admin/payment-settings');
  return data;
}

async function savePaymentSettings(payload) {
  const { data } = await api.put('/api/admin/payment-settings', payload);
  return data;
}

async function testWompiMerchant(payload) {
  const { data } = await api.post('/api/payments/admin/wompi/test-merchant', payload);
  return data;
}

return { fetchPaymentSettings, savePaymentSettings, testWompiMerchant };
}

export const { fetchPaymentSettings, savePaymentSettings, testWompiMerchant } = createPaymentSettingsApi(api);
