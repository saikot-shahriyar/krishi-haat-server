import test from 'node:test';
import assert from 'node:assert/strict';
import { validateUpdateMe } from '../modules/user/user.validation.js';

function run(body, role = 'user') {
  return validateUpdateMe({ body, user: { role } });
}

test('profile validation allows clearing optional fields with null or empty string', () => {
  const r1 = run({ phone: '', district: '  ', address: null, image: '' }, 'user');
  assert.deepEqual(r1.body, { phone: null, district: null, address: null, image: null });

  const r2 = run({ farmName: '' }, 'operator');
  assert.deepEqual(r2.body, { farmName: null });
});

test('profile validation keeps omitted fields unchanged (not in updates)', () => {
  const r = run({ phone: '01700000000' }, 'user');
  assert.deepEqual(r.body, { phone: '01700000000' });
  assert.equal(Object.prototype.hasOwnProperty.call(r.body, 'district'), false);
});

test('profile validation rejects protected fields and non-operator farmName updates', () => {
  assert.throws(
    () => run({ role: 'admin' }, 'user'),
    (err) => err.statusCode === 400 && typeof err.details?.role === 'string'
  );
  assert.throws(
    () => run({ isVerified: true }, 'operator'),
    (err) => err.statusCode === 400 && typeof err.details?.isVerified === 'string'
  );
  assert.throws(
    () => run({ farmName: 'My Farm' }, 'user'),
    (err) => err.statusCode === 400 && typeof err.details?.farmName === 'string'
  );
});

test('profile validation still requires non-empty name and valid image URL when provided', () => {
  assert.throws(
    () => run({ name: '   ' }, 'user'),
    (err) => err.statusCode === 400 && typeof err.details?.name === 'string'
  );
  assert.throws(
    () => run({ image: 'not-a-url' }, 'user'),
    (err) => err.statusCode === 400 && typeof err.details?.image === 'string'
  );
});
