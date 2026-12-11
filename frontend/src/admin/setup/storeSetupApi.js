import api from '../../lib/api';

export async function fetchStoreSetup({ signal } = {}) {
  const { data } = await api.get('/api/admin/store-setup', { signal });
  return data;
}

export async function saveStoreSetup(currentStep, revision) {
  const { data } = await api.put('/api/admin/store-setup', { currentStep, revision });
  return data;
}

export async function openStoreSetup(revision) {
  const { data } = await api.post('/api/admin/store-setup/open', { confirmOpen: true, revision });
  return data;
}
