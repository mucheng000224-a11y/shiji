import {parseSpokenInteger as integer} from '../../../shared/spoken-integer.mjs';
import { validDate } from '../../../shared/date-facts.mjs';

const locations = {冷藏: 'fridge', 冷冻: 'freezer', 常温: 'pantry'};
function inventoryQuantity(value) {
  const match = /^(?:买了|一共|还有)?([\d零一二三四五六七八九十百千万两]+)([份盒瓶袋个包])$/.exec(value);
  const quantity = match ? integer(match[1]) : null;
  return quantity ? {quantity, unit: match[2]} : null;
}

const normalize = value => value.normalize('NFKC').replace(/\s+/gu, '');
const opening = value => /^今天(?:已|已经)?开封$/.test(value);
const protectedClause = value => /^(?:不是|不|没|未|还没|别|建议|需|开封后|如果|若|喝了|吃了|每天|每日|送了|送给)/.test(value) || /装$/.test(value);
const simpleClause = value => inventoryQuantity(value) || opening(value) || /^(?:放)?(?:冷藏|冷冻|常温)$/.test(value) || value === '放冰箱';

function clauses(original) {
  return [...original.matchAll(/[^,，、。]+/gu)].flatMap(match => {
    const evidence = match[0].trim();
    const value = normalize(evidence);
    if (!value) return [];
    const start = match.index + match[0].indexOf(evidence);
    const whole = {evidence, value, start, end: start + evidence.length};
    if (protectedClause(value) || simpleClause(value)) return [whole];
    const tokens = [...evidence.matchAll(/\S+/gu)].map(token => ({evidence: token[0], value: normalize(token[0]), start: start + token.index, end: start + token.index + token[0].length}));
    // Whitespace joins supported independent clauses, never an unknown modifier
    // to a number mined from the rest of the sentence.
    return tokens.every(token => simpleClause(token.value)) ? tokens : [whole];
  });
}

const unique = candidates => candidates.filter((candidate, index) => candidates.findIndex(other => JSON.stringify(other.patch) === JSON.stringify(candidate.patch)) === index);

function explicitObject(value) {
  if (protectedClause(value) || inventoryQuantity(value) || opening(value) || /或/.test(value) || /^(?:放)?(?:冷藏|冷冻|常温|冰箱)$/.test(value)) return null;
  const quantity = /^(.+?)([\d零一二三四五六七八九十百千万两]+[份盒瓶袋个包])$/.exec(value);
  if (quantity && inventoryQuantity(quantity[2]) && /^[\p{L}]+$/u.test(quantity[1]) && !/^[零〇一二三四五六七八九十百千万两]+$/.test(quantity[1]) && !/^(?:是|大概|大约|约|至少|最多|将近|接近)$/.test(quantity[1])) return quantity[1];
  const storage = /^(.+?)(?:放)?(?:冷藏|冷冻|常温|冰箱)$/.exec(value);
  return storage ? storage[1] : null;
}

/** Local, finite draft suggestions. Evidence always comes from the original input. */
export function parseSupplement(text, context = {}) {
  const result = {suggestions: [], questions: [], notes: [], ignored: []};
  const original = typeof text === 'string' ? text : '';
  if ([...original].length > 200) {
    result.notes.push({code: 'TEXT_TOO_LONG', text: '补充文本最多200个字，请编辑原文后重新生成建议。'});
    result.ignored.push({text: original, reason: '文本超长，未截断或解析。'});
    return result;
  }
  let openingEvidence = null;
  let openingNegated = false;
  let quantityUncertain = false;
  let locationUncertain = false;
  let locationManual = false;
  let quantityManual = false;
  let multipleQuantityMention = false;
  const quantities = [];
  const storage = [];
  const pieces = clauses(original);
  // Two independently named objects are sufficient to reject the entire input.
  // Unknown single clauses remain unsupported; this is not food-name recognition.
  const objects = new Set(pieces.map(piece => explicitObject(piece.value)).filter(Boolean));
  if (objects.size > 1) {
    result.notes.push({code: 'MULTIPLE_FOODS', text: '这段文字涉及多件食品，请一次只补充当前一件，或分开记录。'});
    result.ignored.push({text: original, reason: '无法把多件食品的信息归给当前记录，整段未生成可应用建议。'});
    return result;
  }
  if (objects.size) {
    result.notes.push({code: 'OBJECT_UNCLEAR', text: '这句话超出当前支持的短句范围，无法确定信息归属，请只补充当前一件的存放、数量或今天开封信息。'});
    result.ignored.push({text: original, reason: '对象归属不明确，整段保留供修改，未部分猜填。'});
    return result;
  }
  const question = (kind, text, options = []) => result.questions.push({id: `q${result.questions.length + 1}`, kind, text, options});
  const suggest = (kind, candidate) => result.suggestions.push({id: `s${result.suggestions.length + 1}`, kind, patch: candidate.patch, evidence: candidate.evidence});
  for (let index = 0; index < pieces.length; index++) {
    const {evidence, value} = pieces[index];
    const beforeCorrection = value.startsWith('不是') ? inventoryQuantity(value.slice(2)) : null;
    const afterCorrection = pieces[index + 1]?.value.startsWith('是') ? inventoryQuantity(pieces[index + 1].value.slice(1)) : null;
    if (beforeCorrection && afterCorrection) {
      quantities.push({patch: afterCorrection, evidence: original.slice(pieces[index].start, pieces[index + 1].end), correction: true});
      index++;
    }
    else if (protectedClause(value)) {
      result.ignored.push({text: evidence, reason: '否定、标签条件或消耗描述不作为实际存放、数量或开封记录。'});
      if (/^(?:不|没|未|还没|别)/.test(value) && /冷藏|冷冻|常温|冰箱/.test(value)) {
        locationUncertain = true;
        locationManual = true;
      }
      if (value.startsWith('不是') && /[份盒瓶袋个包]/.test(value)) {
        quantityUncertain = true;
        quantityManual = true;
      }
      if (/^(?:不|没|未|还没|别)/.test(value) && /开封|拆封|还没开/.test(value)) openingNegated = true;
    }
    else if (/^(?:放)?(?:冷藏|冷冻|常温)$/.test(value)) storage.push({patch: {location: locations[value.replace(/^放/, '')]}, evidence});
    else if (value === '放冰箱') {
      locationUncertain = true;
      storage.push({patch: {location: 'fridge'}, evidence}, {patch: {location: 'freezer'}, evidence});
    }
    else if (inventoryQuantity(value)) quantities.push({patch: inventoryQuantity(value), evidence});
    else if (/(?:或者|或)/.test(value) && /[份盒瓶袋个包]/.test(value)) {
      quantityUncertain = true;
      const alternatives = value.split(/或者|或/).filter(Boolean).map(inventoryQuantity);
      if (alternatives.length && alternatives.every(Boolean)) quantities.push(...alternatives.map(patch => ({patch, evidence})));
      else quantityManual = true;
    }
    else if (/^(?:是)/.test(value) && inventoryQuantity(value.slice(1))) {
      quantityUncertain = true;
      quantities.push({patch: inventoryQuantity(value.slice(1)), evidence});
    }
    else if (/^(?:每[份盒瓶袋个包])?(?:净含量)?[\d零一二三四五六七八九十百千万两.]+(?:千克|公斤|毫升|克|升|kg|g|ml|mL|L)$/u.test(value)) {
      result.ignored.push({text: evidence, reason: '包装净含量，不是库存数量；未换算为库存件数。'});
    }
    else if (/^[\d零一二三四五六七八九十百千万两]+(?:箱|提|支|罐|和|带)$/.test(value)) {
      quantityUncertain = true;
      quantityManual = true;
      result.ignored.push({text: evidence, reason: '单位不受支持或可能是同音词，请手动选择库存数量与单位；未猜测或换算。'});
    }
    else if (/[\d零一二三四五六七八九十百千万两半].*[份盒瓶袋个包]/.test(value)) {
      quantityUncertain = true;
      quantityManual = true;
      // A conservative scope hint never becomes a quantity patch. Even an
      // uncertain multi-item phrase must not bypass whole-record confirmation.
      if ([...value.matchAll(/([\d零一二三四五六七八九十百千万两]+)[份盒瓶袋个包]/gu)].some(match => integer(match[1]) > 1)) multipleQuantityMention = true;
      result.ignored.push({text: evidence, reason: '数量不明确或不在支持的整数范围，请手动填写库存数量与单位。'});
    }
    else if (opening(value)) openingEvidence = evidence;
    else if (/到期|生产日期|保质期|开封/.test(value)) {
      result.notes.push({code: 'DATE_NOT_APPLIED', text: '日期或非今天开封的信息请到日期、开封字段对照核对；补充文本不计算日期。'});
      result.ignored.push({text: evidence, reason: '不从这句话生成日期。'});
    }
    else result.ignored.push({text: evidence, reason: '不在支持的明确短句内，请在相应字段手动核对。'});
  }
  const storageChoices = unique(storage);
  if (locationUncertain || storageChoices.length > 1) question('location', locationManual ? '这句话没有确定实际存放位置，请在存放字段手动选择。' : '请明确选择实际存放位置。', locationManual ? [] : storageChoices.map(({patch}) => ({label: {fridge: '冷藏', freezer: '冷冻', pantry: '常温'}[patch.location], patch})));
  else if (storageChoices.length === 1) suggest('location', storageChoices[0]);
  const quantityChoices = unique(quantities);
  if (quantityUncertain || quantityChoices.length > 1 || quantities.some(candidate => candidate.correction) && quantities.length > 1) question('quantity', '库存数量不明确，请选择确定的数量与单位，或在数量字段手动填写。', quantityManual ? [] : quantityChoices.map(({patch}) => ({label: `${patch.quantity}${patch.unit}`, patch})));
  else if (quantityChoices.length === 1) suggest('quantity', quantityChoices[0]);
  if (context.quantity > 1 || multipleQuantityMention || quantities.some(candidate => candidate.patch.quantity > 1)) result.multipleItems = true;
  if (openingEvidence) {
    if (openingNegated) result.notes.push({code: 'OPENING_UNCERTAIN', text: '开封描述存在否定或冲突，请在开封字段手动核对。'});
    else if (context.openedAt) result.notes.push({code: 'ALREADY_OPENED', text: '已有开封记录，保留原开封日期；如需更改请在开封字段核对。'});
    else if (!validDate(context.today)) result.notes.push({code: 'TODAY_UNAVAILABLE', text: '未取得有效的服务器今天日期，请刷新后重新生成开封建议。'});
    else {
      result.suggestions.push({id: `s${result.suggestions.length + 1}`, kind: 'openedAt', patch: {openedAt: context.today}, evidence: openingEvidence});
      if (result.multipleItems) question('openingScope', '这条记录会标记为已开封，不记录具体开封了几盒。是否继续？', [{label: '确认对整条记录记录开封事件', patch: {openedAt: context.today}}]);
    }
  }
  return result;
}
