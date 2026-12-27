import assert from 'node:assert/strict';
import test from 'node:test';
import { inspect } from 'node:util';
import { databaseUrls } from '../src/config.js';

const marker = 'syntheticCredential';
const direct =
  'postgresql://sample:' +
  marker +
  '%40%22@ep-example.region.neon.tech/db?channel_binding=require&sslmode=require';
const pooled = direct.replace('ep-example.', 'ep-example-pooler.');

test('pasted dotenv quotes and whitespace work for both Render database fields', () => {
  const expected = databaseUrls(pooled, direct);
  for (const quote of ['"', "'"]) {
    assert.deepEqual(
      databaseUrls('  ' + quote + pooled + quote + '\r\n', quote + direct + quote),
      expected,
    );
  }
  for (const value of [expected.url, expected.directUrl]) {
    const endpoint = new URL(value);
    assert.equal(endpoint.password, marker + '%40%22');
    assert.equal(endpoint.searchParams.get('sslmode'), 'verify-full');
    assert.equal(endpoint.searchParams.get('channel_binding'), 'require');
  }
  assert.deepEqual(databaseUrls(' "postgres://localhost/db" '), databaseUrls('postgres://localhost/db'));
});

test('invalid connection strings identify the field without exposing credentials in logs', () => {
  for (const value of [
    '"' + direct,
    direct + '"',
    'DATABASE_URL=' + direct,
    direct + '\nNEON_BRANCH=production',
    direct.replace('postgresql:', 'https:'),
    direct.replace('ep-example.region.neon.tech', 'bad host'),
  ]) {
    for (const field of ['DATABASE_URL', 'DATABASE_URL_UNPOOLED']) {
      assert.throws(
        () => (field === 'DATABASE_URL' ? databaseUrls(value, direct) : databaseUrls(pooled, value)),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.ok(err.message.startsWith(field + ' '));
          assert.doesNotMatch(
            inspect(err, { showHidden: true }),
            /syntheticCredential|postgresql:|ep-example/,
          );
          return true;
        },
      );
    }
  }
});
