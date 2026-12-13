import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSupplement } from './fixtures/legacy/supplement.mjs';

const context = {today: '2026-10-26', quantity: 1, unit: '份', openedAt: null};
const parse = (text, overrides = {}) => parseSupplement(text, {...context, ...overrides});
const patches = result => result.suggestions.map(suggestion => suggestion.patch);

test('P02/P03: exact storage clauses produce one explicit location suggestion', () => {
  assert.deepEqual(patches(parse('冷冻')), [{location: 'freezer'}]);
  assert.deepEqual(patches(parse('常温')), [{location: 'pantry'}]);
});

test('P12/P13/P30: supported inventory integers retain original evidence and atomic units', () => {
  for (const [text, quantity, unit] of [
    ['两盒', 2, '盒'], ['三袋', 3, '袋'], ['一瓶', 1, '瓶'], ['12包', 12, '包'],
    ['二十一盒', 21, '盒'], ['买了两盒', 2, '盒'], ['一共两盒', 2, '盒'], ['还有两盒', 2, '盒'],
    ['２盒', 2, '盒'], ['十万份', 100000, '份'], ['一百零一份', 101, '份'], ['两千零二十个', 2020, '个'],
    ['一万零一十包', 10010, '包'], ['100000份', 100000, '份']
  ]) {
    const result = parse(text);
    assert.deepEqual(patches(result), [{quantity, unit}], text);
    assert.equal(result.suggestions[0].evidence, text);
  }
});

test('P22: zero, oversize, decimal, fractional and malformed integers stay manual', () => {
  for (const text of ['0盒', '100001盒', '2.5盒', '半盒', '一百百盒', '两十盒', '二〇一盒', '一百零两盒']) {
    const result = parse(text);
    assert.deepEqual(patches(result), [], text);
    assert.ok(result.questions.length || result.ignored.length, text);
  }
});

test('P01/P27: opening suggestions use injected today and separately ask for multi-item scope', () => {
  const result = parse('冷藏，两盒，今天已开封');
  assert.deepEqual(patches(result), [{location: 'fridge'}, {quantity: 2, unit: '盒'}, {openedAt: '2026-10-26'}]);
  assert.equal(result.multipleItems, true);
  const question = result.questions.find(value => value.kind === 'openingScope');
  assert.match(question.text, /整条记录|这条记录/);
  assert.deepEqual(question.options.map(option => option.patch), [{openedAt: '2026-10-26'}]);
  assert.ok(!Object.hasOwn(question, 'selected'));
  assert.ok(parse('今天已开封', {quantity: 2}).questions.some(value => value.kind === 'openingScope'));
  assert.equal(parse('今天开封').questions.length, 0);
  assert.deepEqual(patches(parse('今天已经开封')), [{openedAt: '2026-10-26'}]);
});

test('P25/P26/P33: missing server date or existing opening prevents date suggestions', () => {
  for (const today of ['', null, undefined, '2026-02-31', '2026-1-1']) {
    const result = parse('冷藏，今天开封', {today});
    assert.deepEqual(patches(result), [{location: 'fridge'}]);
    assert.ok(result.notes.some(note => note.code === 'TODAY_UNAVAILABLE'));
  }
  const existing = parse('今天已开封', {openedAt: '2026-10-20'});
  assert.deepEqual(patches(existing), []);
  assert.ok(existing.notes.some(note => note.code === 'ALREADY_OPENED'));
});

test('P04: ambiguous fridge placement asks without choosing and preserves independent quantity', () => {
  const result = parse('放冰箱，两盒');
  assert.deepEqual(patches(result), [{quantity: 2, unit: '盒'}]);
  assert.deepEqual(result.questions[0].options.map(option => option.patch), [{location: 'fridge'}, {location: 'freezer'}]);
  assert.ok(!Object.hasOwn(result.questions[0], 'selected'));
});

test('P05-P08/P14: negation, label conditions and consumption are never actual inventory facts', () => {
  for (const text of [
    '不放冰箱', '不用冷藏', '不用 冷藏', '开封后冷藏', '开封后 冷藏',
    '建议冷藏', '建议 冷藏', '需冷藏', '未开封请冷藏', '没开封', '未拆封', '还没开',
    '喝了两盒', '每天两盒', '两盒装', '送了一盒'
  ]) {
    const result = parse(text, {openedAt: '2026-10-20'});
    assert.deepEqual(patches(result), [], text);
    assert.ok(result.questions.length || result.notes.length || result.ignored.length, text);
  }
  assert.ok(parse('不放冰箱').questions.some(question => question.kind === 'location'));
});

test('P09-P11: purchase and date phrases never create dates and explain manual date checks', () => {
  assert.deepEqual(patches(parse('今天买的')), []);
  for (const text of ['今天到期', '下周到期', '月底到期', '上周开封']) {
    const result = parse(text);
    assert.deepEqual(patches(result), [], text);
    assert.ok(result.notes.some(note => note.code === 'DATE_NOT_APPLIED'), text);
  }
});

test('P15: a complete isolated quantity correction uses only the replacement', () => {
  assert.deepEqual(patches(parse('不是两盒，是三盒')), [{quantity: 3, unit: '盒'}]);
  assert.deepEqual(patches(parse('冷藏，不是两盒，是三盒')), [{location: 'fridge'}, {quantity: 3, unit: '盒'}]);
});

test('P16/P17/P28: uncertain quantities ask and cannot hide behind a correction', () => {
  for (const text of ['两盒或三盒', '大概两盒', '2-3盒', '不是两盒，是三盒，或者四盒', '两盒，三盒']) {
    const result = parse(text);
    assert.deepEqual(patches(result), [], text);
    assert.ok(result.questions.some(question => question.kind === 'quantity'), text);
  }
  const independent = parse('冷藏，两盒或三盒');
  assert.deepEqual(patches(independent), [{location: 'fridge'}]);
  assert.deepEqual(independent.questions[0].options.map(option => option.patch), [{quantity: 2, unit: '盒'}, {quantity: 3, unit: '盒'}]);
  const opening = parse('一盒或两盒，今天开封');
  assert.equal(opening.multipleItems, true);
  assert.ok(opening.questions.some(question => question.kind === 'openingScope'));
  assert.ok(parse('大概两盒，今天开封').questions.some(question => question.kind === 'openingScope'));
});

test('conflicting storage clauses ask for one location while identical facts stay one item', () => {
  const result = parse('冷藏，冷冻，两盒');
  assert.deepEqual(patches(result), [{quantity: 2, unit: '盒'}]);
  assert.deepEqual(result.questions[0].options.map(option => option.patch), [{location: 'fridge'}, {location: 'freezer'}]);
  assert.deepEqual(patches(parse('冷藏，放冷藏，两盒，两盒')), [{location: 'fridge'}, {quantity: 2, unit: '盒'}]);
});

test('P23/P24: blank text is inert and the length guard counts Unicode code points', () => {
  assert.deepEqual(parse(' \n　 '), {suggestions: [], questions: [], notes: [], ignored: []});
  const boundary = `${'😀'.repeat(197)}，冷藏`;
  assert.equal([...boundary].length, 200);
  assert.deepEqual(patches(parse(boundary)), [{location: 'fridge'}]);
  const tooLong = `冷藏，${'😀'.repeat(198)}`;
  const result = parse(tooLong);
  assert.deepEqual(patches(result), []);
  assert.deepEqual(result.questions, []);
  assert.ok(result.notes.some(note => note.code === 'TEXT_TOO_LONG'));
  assert.equal(result.ignored[0].text, tooLong);
});

test('P18: two explicit object clauses block every applicable field in the whole text', () => {
  for (const text of ['牛奶两盒，面包三袋', '冷藏，牛奶两盒，面包三袋，今天开封', '牛奶冷藏，面包常温，两盒']) {
    const result = parse(text);
    assert.deepEqual(patches(result), [], text);
    assert.deepEqual(result.questions, [], text);
    assert.ok(result.notes.some(note => note.code === 'MULTIPLE_FOODS'), text);
    assert.equal(result.ignored[0].text, text);
  }
});

test('P32: unsupported object-bearing phrases cannot be mined for numbers or location', () => {
  for (const text of ['牛奶两盒', '给妈妈的牛奶两盒', '那两盒牛奶放冷藏', '这两个和那个放冰箱', '冷藏，牛奶两盒', '牛奶两盒，今天开封', '牛奶冷藏，两盒']) {
    const result = parse(text);
    assert.deepEqual(patches(result), [], text);
    assert.ok(result.questions.length || result.ignored.length, text);
  }
});

test('P19/P21: unsupported units and homophones stay visible for manual entry', () => {
  for (const text of ['一箱', '一提', '一支', '一罐', '两和', '三带']) {
    const result = parse(text);
    assert.deepEqual(patches(result), [], text);
    assert.equal(result.ignored[0].text, text);
    assert.ok(result.questions.some(question => question.kind === 'quantity' && question.options.length === 0), text);
  }
});

test('P20/P31: net content is explained separately and never converted into inventory', () => {
  for (const text of ['200克', '250毫升']) {
    const result = parse(text);
    assert.deepEqual(patches(result), []);
    assert.match(result.ignored[0].reason, /净含量/);
  }
  const result = parse('每盒250毫升，一共两盒');
  assert.deepEqual(patches(result), [{quantity: 2, unit: '盒'}]);
  assert.deepEqual(result.ignored, [{text: '每盒250毫升', reason: '包装净含量，不是库存数量；未换算为库存件数。'}]);
});

test('preclassification spans whitespace and contradictory opening clauses', () => {
  for (const text of ['大概 两盒', '2 - 3盒', '冷藏是给另一件的 两盒', '喝了 两盒']) {
    assert.deepEqual(patches(parse(text)), [], text);
  }
  const multiple = parse('冷藏，牛奶 两盒，面包 三袋，今天开封');
  assert.deepEqual(patches(multiple), []);
  assert.ok(multiple.notes.some(note => note.code === 'MULTIPLE_FOODS'));
  for (const text of ['没开封，今天开封', '今天已开封 还没开', '不 开封，今天开封']) {
    const result = parse(text);
    assert.deepEqual(patches(result), [], text);
    assert.ok(result.notes.length || result.questions.length, text);
  }
  assert.deepEqual(patches(parse('冷藏 两盒 今天已经开封')), [{location: 'fridge'}, {quantity: 2, unit: '盒'}, {openedAt: '2026-10-26'}]);
});

test('P29: HTML and script fragments remain inert original text', () => {
  const fragment = '<script>globalThis.supplementExecuted=true</script>';
  const text = `${fragment}，冷藏`;
  const result = parse(text);
  assert.equal(globalThis.supplementExecuted, undefined);
  assert.deepEqual(patches(result), [{location: 'fridge'}]);
  assert.equal(result.ignored[0].text, fragment);
  for (const malicious of ['<img src=x onerror=alert(1)>', '{"name":"替换名称","expiryRaw":"明天"}', 'constructor', '__proto__', 'toString']) {
    assert.deepEqual(patches(parse(malicious)), [], malicious);
  }
});

test('all suggestions and question options obey the four-field application contract', () => {
  const corpus = [
    '冷藏，两盒，今天开封', '放冰箱，两盒', '冷藏，两盒或三盒', '大概两盒',
    '不是两盒，是三盒，或者四盒', '冷藏，冷冻', '不放冰箱', '一箱',
    '牛奶两盒，面包三袋，今天开封', '每盒250毫升，一共两盒', '２盒，今天已经开封'
  ];
  for (const text of corpus) {
    const result = parse(text);
    const ids = [...result.suggestions, ...result.questions].map(value => value.id);
    assert.equal(new Set(ids).size, ids.length);
    const all = [...result.suggestions.map(value => value.patch), ...result.questions.flatMap(value => value.options.map(option => option.patch))];
    for (const patch of all) {
      assert.ok(Object.keys(patch).every(key => ['location', 'quantity', 'unit', 'openedAt'].includes(key)), text);
      if (Object.hasOwn(patch, 'quantity') || Object.hasOwn(patch, 'unit')) {
        assert.deepEqual(Object.keys(patch).sort(), ['quantity', 'unit']);
        assert.ok(Number.isInteger(patch.quantity) && patch.quantity >= 1 && patch.quantity <= 100000);
        assert.ok(['份', '盒', '瓶', '袋', '个', '包'].includes(patch.unit));
      }
      if (Object.hasOwn(patch, 'location')) assert.ok(['fridge', 'freezer', 'pantry'].includes(patch.location));
      if (Object.hasOwn(patch, 'openedAt')) assert.equal(patch.openedAt, '2026-10-26');
    }
    for (const suggestion of result.suggestions) assert.ok(text.includes(suggestion.evidence));
    for (const question of result.questions) {
      assert.ok(['location', 'quantity', 'openingScope'].includes(question.kind));
      assert.ok(!Object.hasOwn(question, 'selected'));
      assert.ok(question.options.every(option => !Object.hasOwn(option, 'selected')));
    }
  }
});

test('the public parser is deterministic without ambient clock, network, DOM or storage', () => {
  const saved = new Map(['Date', 'fetch', 'document', 'localStorage'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const NativeDate = globalThis.Date;
  const denied = () => { throw new Error('unexpected ambient dependency'); };
  try {
    globalThis.Date = new Proxy(NativeDate, {
      construct(target, args) {
        assert.ok(args.length, 'must never construct the current device date');
        return Reflect.construct(target, args);
      },
      apply: denied,
      get(target, key) { return key === 'now' ? denied : Reflect.get(target, key); }
    });
    for (const name of ['fetch', 'document', 'localStorage']) Object.defineProperty(globalThis, name, {configurable: true, get: denied});
    const frozen = Object.freeze({...context});
    const first = parseSupplement('冷藏，两盒，今天开封', frozen);
    assert.deepEqual(parseSupplement('冷藏，两盒，今天开封', frozen), first);
    assert.deepEqual(frozen, context);
    assert.deepEqual(patches(parseSupplement('今天开封', {...frozen, today: undefined})), []);
  } finally {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
});
