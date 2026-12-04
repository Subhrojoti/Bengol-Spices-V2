const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadModule(file, imports = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src/api', file), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  vm.runInNewContext(outputText, { exports, require: name => imports[name] });
  return exports;
}

function loadApi(get) {
  const { productApi } = loadModule('product.api.ts', {
    axios: { isAxiosError: error => error?.isAxiosError === true },
    './client': { api: { get } },
    './unwrap': loadModule('unwrap.ts'),
  });
  return productApi;
}

test('Agent catalogue uses the protected endpoint and distinguishes empty and incomplete responses', async () => {
  const signal = new AbortController().signal;
  let products = [{ _id: 'sample', name: 'Turmeric', uom: 'packet', retailerPrice: 8 }];
  const { getAgentCatalogue: getCatalogue } = loadApi(async (url, options) => {
    assert.equal(url, '/products/agent/catalogue');
    assert.equal(options.signal, signal);
    return { data: { success: true, products } };
  });
  assert.equal(await getCatalogue(signal), products);
  products = [];
  assert.equal((await getCatalogue(signal)).length, 0);
  products = undefined;
  await assert.rejects(getCatalogue(signal), /incomplete catalogue/);
});

test('A missing catalogue route gives actionable feedback without trying another endpoint', async () => {
  let calls = 0;
  const { getAgentCatalogue: getCatalogue } = loadApi(async () => {
    calls++;
    throw { isAxiosError: true, response: { status: 404, data: { message: 'Route not found' } } };
  });
  await assert.rejects(getCatalogue(), /catalogue is unavailable.*Try again.*contact the office/);
  assert.equal(calls, 1);
});

test('Store catalogue rejects incomplete data and uses the store-scoped response', async () => {
  let products = [{ _id: 'sample', name: 'Turmeric', uom: 'packet', effectivePrice: 6, minOrderQty: 10 }];
  const { getStoreCatalog } = loadApi(async url => {
    assert.equal(url, '/agent/store/CS-1/products');
    return { data: { success: true, products } };
  });
  assert.equal((await getStoreCatalog('CS-1'))[0].effectivePrice, 6);
  products = [null];
  await assert.rejects(getStoreCatalog('CS-1'), /incomplete catalogue/);
  products = [];
  assert.equal((await getStoreCatalog('CS-1')).length, 0);
});
