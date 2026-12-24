import test from 'node:test';
import assert from 'node:assert/strict';

import { buildPublicRegistrationUser } from '../config/auth.js';

test('operator registration accepts a valid farmName and forces unverified status', () => {
  const data = buildPublicRegistrationUser(
    { name: 'Demo Operator', email: 'op@example.com', role: 'operator', isVerified: true },
    { role: 'operator', farmName: '  Green Horizon Farm  ', isVerified: true }
  );

  assert.equal(data.role, 'operator');
  assert.equal(data.farmName, 'Green Horizon Farm');
  assert.equal(data.isVerified, false);
});

for (const farmName of [undefined, null, '', '   ', 123, { name: 'Farm' }, ['Farm']]) {
  test(`operator registration rejects invalid farmName: ${JSON.stringify(farmName)}`, () => {
    assert.throws(
      () => buildPublicRegistrationUser(
        { name: 'Demo Operator', email: 'op@example.com' },
        { role: 'operator', farmName }
      ),
      (err) => err.statusCode === 400
        && err.status === 'BAD_REQUEST'
        && /farm name is required/i.test(err.body?.message ?? err.message)
    );
  });
}

test('invalid or admin role falls back to user without requiring farmName', () => {
  for (const role of ['admin', 'superadmin', 123, null]) {
    const data = buildPublicRegistrationUser(
      { name: 'Demo User', email: 'user@example.com' },
      { role, isVerified: true }
    );

    assert.equal(data.role, 'user');
    assert.equal(data.isVerified, false);
    assert.equal(data.farmName, undefined);
  }
});

test('user registration remains unchanged without farmName', () => {
  const data = buildPublicRegistrationUser(
    { name: 'Demo Buyer', email: 'buyer@example.com' },
    { role: 'user', phone: ' 01700000000 ', district: ' Dhaka ' }
  );

  assert.equal(data.role, 'user');
  assert.equal(data.isVerified, false);
  assert.equal(data.phone, '01700000000');
  assert.equal(data.district, 'Dhaka');
  assert.equal(data.farmName, undefined);
});
