'use strict';

const { buildDefaultSettings } = require('../siteSettingsDocumentService');

const SECTION_NAMES = {
  tendencia: 'En tendencia', look: 'Looks', complementos: 'Complementos',
  categorias: 'Categorías', instagram: 'Instagram', tiktok: 'TikTok', informacion: 'Información',
};

// This factory is used only by the installer. Existing settings and legacy
// defaults are never migrated or overwritten when this code is deployed.
function buildFreshStoreSettings() {
  const settings = buildDefaultSettings();
  settings.theme.contentProfile = 'clean';
  settings.theme.sections = Object.entries(SECTION_NAMES).map(([id, name]) => ({
    id, type: id, name, label: name, enabled: false,
    config: { products: [], slides: [], posts: [], cards: [], titleImage: '', imageSrc: '', mobileImageSrc: '', useDefaultMedia: false },
    style: {},
  }));
  settings.theme.banner.imageButton.enabled = false;
  settings.theme.banner.videoButton.enabled = false;
  settings.theme.footer = {
    enabled: false, layout: 'editorial', logoUrl: '', copyright: '',
    column1Links: [], column2Links: [], column3Links: [],
    editorial: { newsletterEnabled: false, backgroundMode: 'inherit', material: 'css', watermarkEnabled: false },
  };
  settings.theme.global = {
    payments: { active: false, provider: '', mode: 'sandbox', currency: 'COP', credentials: {} },
    whatsapp: { enabled: false, phone: '', message: '' },
  };
  return settings;
}

function buildMainBranch() {
  return {
    name: 'Sede Principal', code: 'PRINCIPAL', type: 'store', status: 'active', active: true,
    isMain: true, isDefaultForOnlineOrders: true,
    contact: { phone: '', whatsapp: '', email: '' },
    address: { country: 'Colombia', department: '', city: '', addressLine: '' },
    settings: {
      allowPosSales: true, allowManualOrders: true, allowInventoryMovements: true,
      allowElectronicInvoice: false, requireCashSessionForPos: true,
      allowNegativeStock: false, defaultPaymentMethod: 'cash', defaultCustomerName: 'Consumidor final',
    },
  };
}

function buildTechnicalGeography() {
  const CountriesISO = require('i18n-iso-countries');
  const { Country } = require('country-state-city');
  CountriesISO.registerLocale(require('i18n-iso-countries/langs/es.json'));
  const countries = Country.getAllCountries().map(country => ({
    code: country.isoCode, name: CountriesISO.getName(country.isoCode, 'es') || country.name,
  }));
  const source = require('../../scripts/data/factusMunicipalities.json').municipalities;
  const regions = new Map(), cities = new Map();
  for (const municipality of source) {
    const code = String(municipality.code || '').trim();
    const regionCode = String(municipality.department?.code || '').trim();
    const department = String(municipality.department?.name || '').trim();
    const name = String(municipality.name || '').trim();
    if (!code || !regionCode || !department || !name) continue;
    regions.set(regionCode, { countryCode: 'CO', code: regionCode, name: department });
    cities.set(`${regionCode}|${code}`, { countryCode: 'CO', regionCode, code, name, departmentCode: regionCode, department });
  }
  if (!countries.length || !regions.size || !cities.size) throw new Error('El catálogo geográfico técnico está incompleto.');
  return { countries, regions: [...regions.values()], cities: [...cities.values()] };
}

module.exports = { buildFreshStoreSettings, buildMainBranch, buildTechnicalGeography };
