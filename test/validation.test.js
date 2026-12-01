// Unit tests for the server-side validators. Run with: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  validateEnrollment, validateMockRecord, validateRedemption, parsePositiveId
} = require('../validation');

const valid = { upgrade_type: 'smart-thermostat', service_zip: '32801' };

test('enrollment: valid input is returned with the ZIP trimmed', () => {
  assert.deepEqual(validateEnrollment({ upgrade_type: 'duct-sealing', service_zip: ' 32803 ' }),
    { value: { upgrade_type: 'duct-sealing', service_zip: '32803' } });
});

test('enrollment: an empty or unknown upgrade type is rejected', () => {
  for (const upgradeType of [undefined, null, '', '   ', 'solar-roof', 5, true]) {
    const result = validateEnrollment({ ...valid, upgrade_type: upgradeType });
    assert.equal(result.field, 'upgrade_type', String(upgradeType));
    assert.ok(result.error);
  }
});

test('enrollment: an empty or malformed ZIP code is rejected', () => {
  for (const zip of [undefined, null, '', '   ', '3280', '328011', '3280A', '32 01', 32801, '-2801', '32801.0']) {
    const result = validateEnrollment({ ...valid, service_zip: zip });
    assert.equal(result.field, 'service_zip', String(zip));
    assert.ok(result.error);
  }
});

test('enrollment: ZIP limits 32801 and 32899 are accepted; 32800 and 32900 are rejected', () => {
  assert.ok(validateEnrollment({ ...valid, service_zip: '32801' }).value);
  assert.ok(validateEnrollment({ ...valid, service_zip: '32899' }).value);
  assert.equal(validateEnrollment({ ...valid, service_zip: '32800' }).field, 'service_zip');
  assert.equal(validateEnrollment({ ...valid, service_zip: '32900' }).field, 'service_zip');
});

test('enrollment: the body must be a JSON object and is not modified', () => {
  for (const body of [undefined, null, [], [valid], 'text', 5]) assert.ok(validateEnrollment(body).error);
  const body = { ...valid, service_zip: ' 32801 ', resident_id: 'demo-999' };
  const copy = { ...body };
  assert.deepEqual(Object.keys(validateEnrollment(body).value).sort(), ['service_zip', 'upgrade_type']);
  assert.deepEqual(body, copy);
});

test('mock record: accepts one or both Boolean checks and nothing else', () => {
  assert.deepEqual(validateMockRecord({ installation_confirmed: true }), { value: { installation_confirmed: true } });
  assert.deepEqual(validateMockRecord({ application_approved: false, installation_confirmed: true }),
    { value: { application_approved: false, installation_confirmed: true } });
  assert.ok(validateMockRecord({}).error);
  assert.ok(validateMockRecord({ other: true }).error);
  for (const bad of ['yes', 1, 0, null, 'true']) {
    assert.equal(validateMockRecord({ installation_confirmed: bad }).field, 'installation_confirmed');
  }
  for (const body of [undefined, null, [], 'text']) assert.ok(validateMockRecord(body).error);
});

test('redemption: offer_id is required text', () => {
  assert.deepEqual(validateRedemption({ offer_id: ' coffee-300 ' }), { value: { offer_id: 'coffee-300' } });
  for (const offerId of [undefined, null, '', '   ', 300, true]) {
    assert.equal(validateRedemption({ offer_id: offerId }).field, 'offer_id');
  }
  for (const body of [undefined, null, [], 'text']) assert.ok(validateRedemption(body).error);
});

test('route IDs must be positive integers', () => {
  assert.equal(parsePositiveId('1'), 1);
  assert.equal(parsePositiveId('42'), 42);
  for (const text of ['0', '-1', '1.5', 'abc', '1e3', '', '007', ' 1', '99999999999999999999']) {
    assert.equal(parsePositiveId(text), null, text);
  }
});
