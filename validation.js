// Server-side input validation. The browser repeats some of these checks for quick feedback,
// but only the checks in this file decide what is saved.
// Each validator returns {value} when the input is valid, or {error, field} when it is not.

const UPGRADE_TYPES = {
  'smart-thermostat': 'Smart thermostat',
  'attic-insulation': 'Attic insulation',
  'heat-pump-water-heater': 'Heat pump water heater',
  'duct-sealing': 'Duct sealing'
};
// The fictional program serves ZIP codes 32801 to 32899, including both limits.
const ZIP_MIN = 32801;
const ZIP_MAX = 32899;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateEnrollment(body) {
  if (!isPlainObject(body)) return { error: 'Request body must be a JSON object' };

  const upgradeType = body.upgrade_type;
  if (typeof upgradeType !== 'string' || upgradeType.trim() === '') {
    return { error: 'Choose an upgrade type', field: 'upgrade_type' };
  }
  if (!Object.hasOwn(UPGRADE_TYPES, upgradeType)) {
    return { error: 'Choose one of the listed upgrade types', field: 'upgrade_type' };
  }

  if (typeof body.service_zip !== 'string' || body.service_zip.trim() === '') {
    return { error: 'Enter the service ZIP code', field: 'service_zip' };
  }
  const zip = body.service_zip.trim();
  if (!/^[0-9]{5}$/.test(zip)) {
    return { error: 'Service ZIP code must be exactly 5 digits', field: 'service_zip' };
  }
  if (Number(zip) < ZIP_MIN || Number(zip) > ZIP_MAX) {
    return { error: `Service ZIP code must be in the program area, ${ZIP_MIN} to ${ZIP_MAX}`, field: 'service_zip' };
  }
  return { value: { upgrade_type: upgradeType, service_zip: zip } };
}

// A coordinator may set one check or both. Each value must be a real Boolean.
function validateMockRecord(body) {
  if (!isPlainObject(body)) return { error: 'Request body must be a JSON object' };
  const value = {};
  for (const field of ['application_approved', 'installation_confirmed']) {
    if (!Object.hasOwn(body, field)) continue;
    if (typeof body[field] !== 'boolean') return { error: `${field} must be true or false`, field };
    value[field] = body[field];
  }
  if (Object.keys(value).length === 0) {
    return { error: 'Provide application_approved, installation_confirmed, or both' };
  }
  return { value };
}

function validateRedemption(body) {
  if (!isPlainObject(body)) return { error: 'Request body must be a JSON object' };
  if (typeof body.offer_id !== 'string' || body.offer_id.trim() === '') {
    return { error: 'offer_id is required', field: 'offer_id' };
  }
  return { value: { offer_id: body.offer_id.trim() } };
}

// Route IDs such as /enrollments/12. Rejects 0, -1, 1.5, abc, and unsafe values.
function parsePositiveId(text) {
  if (!/^[1-9][0-9]*$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) ? id : null;
}

module.exports = {
  UPGRADE_TYPES, ZIP_MIN, ZIP_MAX,
  validateEnrollment, validateMockRecord, validateRedemption, parsePositiveId
};
