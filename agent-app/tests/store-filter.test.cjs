const test = require('node:test');
const assert = require('node:assert/strict');
const { component } = require('./helpers/component.cjs');
test('wrapped store-type chips remain directly selectable and horizontal controls have trailing content space', () => {
  let selected;
  const h = component('../src/components/ui/SegmentedControl.tsx');
  const segments = ['All', 'Retailer', 'Wholesaler', 'Distributor', 'HoReCa'].map(label => ({ value: label, label, count: 100 }));
  const props = { segments, value: 'All', onChange: value => { selected = value; }, wrap: true };
  const root = h.render(props);
  assert.equal(root.type, 'View'); assert(root.props.className.includes('flex-wrap'));
  assert.equal(h.nodes().filter(node => node.type === 'Pressable').length, 5);
  h.nodes().filter(node => node.type === 'Pressable').at(-1).props.onPress();
  assert.equal(selected, 'HoReCa');
  const scroll = h.render({ ...props, wrap: false });
  assert.equal(scroll.type, 'ScrollView'); assert.equal(scroll.props.contentContainerStyle.paddingHorizontal, 20);
});
test('road selection combines with store type and search, and clearing it restores other areas', () => {
  const shop = (id, street, type = 'RETAILER') => ({ _id: id, consumerId: id, storeName: 'Store ' + id, storeType: type, address: { street, city: 'Kolkata', state: 'WEST BENGAL' } });
  const stores = [shop('1', 'Main Road'), shop('2', 'MAIN ROAD', 'HORECA'), shop('3', 'Other road')];
  const h = component('../app/(tabs)/stores/index.tsx', {
    'expo-router': { useRouter: () => ({}) },
    '@/hooks/useStores': { useMyStores: () => ({ data: stores }) },
    '@/hooks/usePullToRefresh': { usePullToRefresh: () => ({}) },
    '@/utils/storeRoads': require('../src/utils/storeRoads.ts'),
    '@/utils/maps': { openInMaps() {} }, '@/utils/image': { sizedImage: uri => uri },
    '@/utils/storeCorrection': { validStoreLocation: () => false },
  });
  const find = type => h.nodes().find(n => n.type === type);
  const ids = () => find('FlatList').props.data.map(row => row._id);
  h.render(); assert.deepEqual(ids(), ['1', '2', '3']);
  assert.equal(find('SegmentedControl').props.wrap, true);
  const choices = find('ChoiceField').props;
  choices.onChange(choices.options.find(value => value.startsWith('Main Road'))); h.render();
  assert.deepEqual(ids(), ['1', '2']);
  find('SegmentedControl').props.onChange('HORECA'); h.render(); assert.deepEqual(ids(), ['2']);
  find('Input').props.onChangeText('Other road'); h.render(); assert.deepEqual(ids(), []);
  find('ChoiceField').props.onChange('All roads'); find('SegmentedControl').props.onChange('ALL'); h.render();
  assert.deepEqual(ids(), ['3']);
});

test('Street choices support a new manually entered road and close after choosing it', () => {
  let selected;
  const h = component('../src/components/forms/ChoiceField.tsx');
  const props = { label: 'Street', value: '', options: ['Main Road'], allowCustom: true, onChange: value => { selected = value; } };
  h.render(props);
  h.nodes().find(n => n.props?.accessibilityLabel === 'Select Street').props.onPress(); h.render(props);
  h.nodes().find(n => n.type === 'Input').props.onChangeText('New road'); h.render(props);
  h.nodes().find(n => n.props?.label === 'Use this street').props.onPress(); h.render(props);
  assert.equal(selected, 'New road');
  assert.equal(h.nodes().find(n => n.type === 'Modal').props.visible, false);
});
