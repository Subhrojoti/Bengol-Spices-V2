import test from 'node:test';
import assert from 'node:assert/strict';
import { roadChoices, storeRoadKey, suggestedRoads } from '../src/utils/storeRoads.ts';
const shop = (street, city = 'Kolkata', state = 'WEST BENGAL') => ({ address: { street, city, state } });
test('roads combine whitespace/case variants but never merge different cities or guess road abbreviations', () => {
  const stores = [shop('  Main   Road '), shop('MAIN ROAD'), shop('Main Road', 'Howrah'), shop('Main Rd'), shop(''), {}];
  assert.equal(roadChoices(stores).length, 3);
  assert.equal(storeRoadKey(stores[0]), storeRoadKey(stores[1]));
  assert.notEqual(storeRoadKey(stores[0]), storeRoadKey(stores[2]));
  assert.notEqual(storeRoadKey(stores[0]), storeRoadKey(stores[3]));
});
test('registration offers only known roads in the selected city/state, without requiring a suggestion', () => {
  const stores = [shop('Main Road'), shop('MAIN ROAD'), shop('Other road', 'Howrah'), shop('Different', 'Kolkata', 'OTHER STATE')];
  assert.deepEqual(suggestedRoads(stores, 'west bengal', '  Kolkata '), ['Main Road']);
  assert.deepEqual(suggestedRoads(stores, '', ''), []);
  assert.deepEqual(suggestedRoads(stores, 'WEST BENGAL', 'New city'), []);
});
