import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogueCategories, filterCatalogue, filterCatalogueIndex, indexCatalogue } from '../src/utils/catalogueFilters.ts';

test('Agent catalogue combines category and SKU or variant search, preserving legacy products under All', () => {
  const products = [
    { name: 'Turmeric', title: '250 g pouch', sku: 'BS-TUR', category: ' whole  spices ' },
    { name: 'Almonds', title: '250 g pouch', sku: 'BS-ALM', category: 'Dry Fruits' },
    { name: 'Herbs', category: 'Herbs' },
    { name: 'Unsorted', sku: 'OLD-1' },
  ];
  assert.deepEqual(catalogueCategories(products).map(item => item.label), ['All Products', 'Blended Spices', 'Whole Spices', 'Dry Fruits', 'Herbs']);
  assert.deepEqual(filterCatalogue(products, '', ''), products);
  assert.deepEqual(filterCatalogue(products, 'whole spices', '250 G'), [products[0]]);
  assert.deepEqual(filterCatalogue(products, 'whole spices', 'BS-ALM'), []);
  assert.deepEqual(filterCatalogue(products, '', 'old-1'), [products[3]]);
});

test('ordering search reuses a product index across SKU, name, size and category changes', () => {
  const large = { name: 'Jeera Powder', title: '250 g pouch', sku: 'JEERA-250', category: 'Blended Spices' };
  const small = { name: 'Jeera Powder', title: '50g pouch', sku: 'JEERA-50', category: 'Blended Spices', packetsPerChain: 12 };
  const index = indexCatalogue([large, small]);
  assert.deepEqual(filterCatalogueIndex(index, '', 'jeerA'), [large, small]);
  assert.deepEqual(filterCatalogueIndex(index, '', ' 250G  '), [large]);
  assert.deepEqual(filterCatalogueIndex(index, 'blended spices', 'JEERA-50'), [small]);
  assert.deepEqual(filterCatalogueIndex(index, 'blended spices', 'Jeera 250 g'), [large]);
  assert.deepEqual(filterCatalogueIndex(index, 'blended spices', '12 packets'), [small]);
  assert.deepEqual(filterCatalogueIndex(index, 'whole spices', 'JEERA-50'), []);
  assert.deepEqual(filterCatalogueIndex(index, 'blended spices', ''), [large, small]);
});
