const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript');
const { component } = require('./helpers/component.cjs');

function load(relative, imports = {}) {
  const module = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync(require.resolve(relative), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(source, { module, exports: module.exports, require: name => {
    if (name in imports) return imports[name];
    throw Error('Unexpected import: ' + name);
  }});
  return module.exports;
}
const pricing = load('../src/utils/pricing.ts', { './currency': { formatCurrency: n => `INR ${n}` } });
const units = load('../src/utils/uom.ts');
const product = {
  _id: 'p1', name: 'Spice', category: 'Spices', uom: 'packet', minOrderQty: 20,
  price: 12, discountPrice: 11, retailerPrice: 10, wholesalerPrice: 8,
  distributorPrice: 7, horecaPrice: null, gstPercentage: 5,
  minimumOrderQuantities: { RETAILER: 10, WHOLESALER: 20, DISTRIBUTOR: 30, HORECA: 10 },
  locationPricing: { wholesalerPrice: true },
};

function harness(modal = false) {
  return component(modal ? '../src/components/products/ProductDetailModal.tsx' : '../src/components/products/CatalogueCard.tsx', {
    '@/utils/pricing': pricing, '@/utils/uom': units,
    '@/utils/htmlToText': { htmlToText: text => text || '' },
    '@/utils/image': { sizedImage: uri => uri },
  });
}
test('reference catalogue displays every category, image, minimum and restriction', () => {
  const h = harness();
  h.render({ product: { ...product, blockedStoreTypes: ['HORECA'], stock: 15 } });
  const text = h.text().replace(/\s+/g, ' ');
  for (const label of ['Retailer', 'Wholesaler', 'Distributor', 'HoReCa', 'Minimum: 10 packets', 'Minimum: 20 packets', 'Minimum: 30 packets', 'Not available for this store type', 'Stock below this minimum']) assert(text.includes(label), label);
  for (const price of [10, 8, 7, 11]) assert(text.includes('INR ' + price + ' / packet'));
  assert(!h.nodes().some(node => node.props?.label === 'Add Product'));
});
test('missing category minimums are unavailable rather than guessed; zero stock is visible', () => {
  const h = harness(); h.render({ product: { ...product, stock: 0, minimumOrderQuantities: undefined } });
  assert.equal(h.text().split('Minimum quantity unavailable').length - 1, 4);
  assert(h.text().includes('Out of stock'));
});
test('Chain reference shows packet quotes and minimums in chains, and falls back from an unset zero tier', () => {
  const h = harness();
  h.render({ product: { ...product, uom: 'chain', packetsPerChain: 12, pricingUnit: 'packet', retailerPrice: 0, wholesalerPrice: 48 } });
  for (const label of ['INR 4 / packet', 'INR 48 / chain', 'INR 11 / chain', 'Minimum: 20 chains']) assert(h.text().includes(label), label);
  assert(!h.text().includes('INR 0 / packet'));
});

test('reference price prefers the server quote and the thumbnail tries the second photo on error', () => {
  assert.equal(pricing.resolveReferencePrice({ ...product, defaultOrderPrices: { RETAILER: 13 } }, "RETAILER"), 13);
  assert.equal(pricing.resolveReferencePrice({ ...product, defaultOrderPrices: { RETAILER: null } }, "RETAILER"), null);
  const thumbnail = component('../src/components/products/ProductThumbnail.tsx', {
    __route: true, '@/utils/image': { sizedImage: uri => uri },
  });
  const props = { name: 'Spice', size: 80, images: { front: { url: 'front' }, back: { url: 'back' } } };
  const first = thumbnail.render(props);
  assert.equal(first.props.source.uri, 'front');
  first.props.onError();
  const second = thumbnail.render(props);
  assert.equal(second.props.source.uri, 'back');
  second.props.onError();
  assert.equal(thumbnail.render(props).props.accessibilityLabel, 'Spice image unavailable');
});
test('ordering modal shows only selected-store price and preserves its minimum on Add Product', () => {
  const h = harness(true), additions = [];
  h.render({ visible: true, product, storeType: 'WHOLESALER', onClose() {}, onAdd: (...args) => additions.push(args) });
  assert(h.text().includes('INR 8 / packet')); assert(!h.text().includes('HoReCa')); assert(!h.text().includes('Prices & minimum quantities'));
  assert(h.text().includes('GST')); assert(h.text().includes('Category'));
  h.nodes().find(node => node.props?.label === 'Add Product').props.onPress();
  assert.equal(additions[0][1], 20);
});

test('pack groups keep same-name products separate and retain legacy size selection', () => {
  const { groupPacks } = load('../src/components/products/PackSizeGroup.tsx', {
    'react/jsx-runtime': {}, 'react-native': {}, react: {},
  });
  const sizes = [
    { ...product, _id: 'small', packSize: '50 g', variantGroupId: 'family1' },
    { ...product, _id: 'large', packSize: '250 g', variantGroupId: 'family1' },
    { ...product, _id: 'unrelated', packSize: '500 g', variantGroupId: 'family2' },
    { ...product, _id: 'old-small', packSize: '100 g' },
    { ...product, _id: 'old-large', packSize: '1 kg' },
  ];
  const ids = groups => Array.from(groups, group => Array.from(group.sizes, size => size._id));
  assert.deepEqual(ids(groupPacks(sizes)), [['small', 'large'], ['unrelated'], ['old-small', 'old-large']]);
  assert.deepEqual(ids(groupPacks(sizes, new Map([['small', 2]]))), [['large'], ['unrelated'], ['old-small', 'old-large']]);
});
