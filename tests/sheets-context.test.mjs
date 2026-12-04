import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readFileSync(new URL('../scripts/catalog-sheets.gs', import.meta.url), 'utf8');
function fixture({ override = '', missing = false, openError = false } = {}) {
  const properties = new Map(override ? [['SPREADSHEET_ID', override]] : []);
  const opened = [], logs = [];
  const sheet = (headers, rows, gid) => ({
    getSheetId: () => gid, getLastColumn: () => headers.length, getLastRow: () => rows.length + 1,
    getRange: row => ({ getDisplayValues: () => [headers], getValues: () => row === 1 ? [headers] : rows }),
  });
  const products = sheet(['sku', 'category'], [['test-sku', 'Раздел']], 10);
  const categories = sheet(['id', 'name', 'image_url', 'active', 'sort_order'], [['section', 'Раздел', '', true, 1]], 20);
  const book = { getId: () => 'test-book', getSheetByName: name => missing ? null : name === 'Товары' ? products : categories };
  const context = createContext({
    SpreadsheetApp: {
      openById: id => { opened.push(id); if (openError) throw new Error('Access denied'); return book; },
      getActiveSpreadsheet: () => { throw new Error('Must not depend on active spreadsheet'); },
      getUi: () => { throw new Error('No spreadsheet UI'); },
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => properties.get(key), setProperty: (key, value) => properties.set(key, value) }) },
    Utilities: { getUuid: () => 'private-test-token' },
    console: { log: message => logs.push(message) },
    LockService: { getScriptLock: () => ({ waitLock() {}, hasLock: () => true, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'application/json' }, createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }) },
  });
  runInContext(source, context);
  return { context, properties, opened, logs };
}
test('validation runs without an active spreadsheet or spreadsheet UI', () => {
  const f = fixture();
  assert.equal(f.context.validateShopCatalog().categories, 1);
  assert.equal(f.opened[0], '1jNoG5NTnJZbNCx7iAq3S1CcuS0J1EDc8BWeW-nzKNtk');
  assert.match(f.logs[0], /Проверено: 1/);
});
test('explicit store ID is used by a standalone authenticated web app', () => {
  const f = fixture({ override: 'independent-store' });
  f.properties.set('CATALOG_API_TOKEN', 'test-auth');
  const result = f.context.doPost({ postData: { contents: JSON.stringify({ action: 'inspect', token: 'test-auth' }) } });
  assert.equal(result.ok, true);
  assert.equal(result.productGid, '10');
  assert.equal(result.categoryGid, '20');
  assert.deepEqual(f.opened, ['independent-store']);
});
test('standalone token creation saves the secret without writing it to logs', () => {
  const f = fixture();
  f.context.createCatalogApiToken();
  assert.ok(f.properties.get('CATALOG_API_TOKEN'));
  assert.ok(!f.logs.join('\n').includes('private-test-token'));
  assert.match(f.logs[0], /Свойства скрипта/);
});
test('wrong access never falls back to another spreadsheet', () => {
  const f = fixture({ override: 'inaccessible-store', openError: true });
  assert.throws(() => f.context.validateShopCatalog(), /Access denied/);
  assert.deepEqual(f.opened, ['inaccessible-store']);
});
test('missing tabs produce an actionable error instead of a null dereference', () => {
  assert.throws(() => fixture({ missing: true }).context.validateShopCatalog(), /Нужны вкладки/);
});
