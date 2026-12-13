// Archived experiment retained for its original conflict and undo regression tests.
import {result,issue,update} from '../../../public/draft-fields.js';
import {draftGroups as groups,locationNames,units,MAX_QUANTITY} from '../../../shared/item-fields.mjs';
import {validDate} from '../../../shared/date-facts.mjs';

const own=(value,key)=>Object.hasOwn(value,key);
const locations=Object.keys(locationNames);
const contextKeys=['identity','editorVersion','photoVersion'];
const previewKeys=[...contextKeys,'textVersion','today'];
const matchingContext=(a,b,keys=contextKeys)=>!!a&&!!b&&keys.every(key=>Object.is(a[key],b[key]));

export function confirmGroup(state, group, checked) {
  if (!own(groups, group)) return issue(state, 'GROUP_INVALID', '不能核对此分组。');
  checked = !!checked;
  if (state.groups[group] === checked) return result(state);
  const fields = {...state.fields};
  for (const field of groups[group]) fields[field] = {...fields[field], confirmed:checked, revision:fields[field].revision + 1};
  return result({...state, fields, groups:{...state.groups, [group]:checked}, finalConfirmedRevision:checked ? state.finalConfirmedRevision : null});
}

export function confirmFinal(state, checked) {
  const revision = checked && Object.values(state.groups).every(Boolean) ? state.draftRevision : null;
  return result(revision === state.finalConfirmedRevision ? state : {...state, finalConfirmedRevision:revision});
}

export function draftBasis(state) { return {...state.context, draftRevision:state.draftRevision, revisions:Object.fromEntries(Object.entries(state.fields).map(([field, cell]) => [field, cell.revision]))}; }

export function applySupplement(state, patch, {basis, today, openingScopeAccepted = false} = {}) {
  const allowed = ['location','quantity','unit','openedAt'];
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(field => !allowed.includes(field)) ||
      (own(patch,'quantity') !== own(patch,'unit')) ||
      (own(patch,'quantity') && (!Number.isInteger(patch.quantity) || patch.quantity < 1 || patch.quantity > MAX_QUANTITY || !units.includes(patch.unit))) ||
      (own(patch,'location') && !locations.includes(patch.location))) return issue(state, 'SUPPLEMENT_INVALID', '补充内容不符合允许的字段或格式。');
  const selected = Object.keys(patch);
  if (!matchingContext(state.context, basis, previewKeys) || basis.draftRevision !== state.draftRevision || !Object.is(today, basis.today) || selected.some(field => basis.revisions?.[field] !== state.fields[field].revision)) return issue(state, 'PREVIEW_STALE', '当前内容已经更新，请重新查看补充建议。');
  if (own(patch,'openedAt') && (!validDate(today) || patch.openedAt !== today)) return issue(state, 'SUPPLEMENT_INVALID', '开封日期只能使用当前服务器日期。');
  const writes = Object.fromEntries(selected.map(field => [field,{value:patch[field], origin:'supplement', touched:true}]));
  const issues = [];
  if (own(patch,'openedAt')) {
    if (state.fields.openedAt.value != null) {
      delete writes.openedAt;
      if (state.fields.openedAt.value !== patch.openedAt) issues.push({code:'ALREADY_OPENED', text:'已有首次开封记录，未覆盖原日期。'});
    } else if ((Number(state.fields.quantity.value) > 1 || Number(patch.quantity) > 1) && openingScopeAccepted !== true) {
      delete writes.openedAt;
      issues.push({code:'OPENING_SCOPE_REQUIRED', text:'这条记录会标记为已开封，不记录具体开封了几盒。请先确认是否继续。'});
    }
  }
  const applied = update(state, writes);
  applied.issues = issues;
  if (applied.changedFields.length) {
    applied.changeSet = {
      fields:Object.fromEntries(applied.changedFields.map(field => [field,{before:{...state.fields[field]},after:{...applied.state.fields[field]}}])),
      afterVersions:Object.fromEntries(Object.keys(writes).map(field => [field,applied.state.fields[field].revision])),
      context:{...state.context},
    };
  }
  return applied;
}

export function undoSupplement(state, changeSet, context) {
  if (!changeSet || !changeSet.fields || !changeSet.afterVersions || !matchingContext(state.context, context) || !matchingContext(state.context, changeSet.context) ||
      Object.entries(changeSet.afterVersions).some(([field, revision]) => state.fields[field]?.revision !== revision)) return issue(state, 'UNDO_STALE', '字段已更新，请手动修改。');
  const targets = Object.keys(changeSet.fields);
  if (!targets.length || targets.some(field => !['location','quantity','unit','openedAt'].includes(field))) return issue(state, 'UNDO_STALE', '字段已更新，请手动修改。');
  const writes = Object.fromEntries(targets.map(field => {
    const before = changeSet.fields[field].before;
    return [field,{value:before.value,origin:before.origin,touched:before.touched,confirmed:false}];
  }));
  return update(state, writes);
}
