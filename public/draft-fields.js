import {draftGroups as groups} from '../shared/item-fields.mjs';

const own=(value,key)=>Object.hasOwn(value,key);

export function result(state, extra = {}) {
  return {state, changedFields:[], invalidatedGroups:[], suggestions:[], issues:[], changeSet:null, ...extra};
}
export function issue(state, code, text) { return result(state, {issues:[{code, text}]}); }
export function update(state, writes) {
  const dependencyChanged = ['productionDate','productionRaw','shelfLifeValue','shelfLifeUnit','shelfLifeRaw'].some(field => own(writes,field) && own(writes[field],'value') && !Object.is(state.fields[field].value,writes[field].value));
  if (dependencyChanged && state.fields.expirySource.value === 'computed' && !own(writes,'expiryDate')) {
    writes = {...writes, expiryDate:{value:null,origin:'default'}, expirySource:{value:null,origin:'default'}};
  }
  const changedFields = Object.keys(writes).filter(field => own(writes[field],'value') && !Object.is(state.fields[field].value,writes[field].value));
  const invalidatedGroups = Object.keys(groups).filter(group => groups[group].some(field => changedFields.includes(field)));
  const fields = {...state.fields};
  for (const field of Object.keys(state.fields)) {
    const before = state.fields[field];
    const after = {...before, ...writes[field]};
    if (invalidatedGroups.some(group => groups[group].includes(field))) after.confirmed = false;
    if (['value','origin','touched','confirmed'].some(key => !Object.is(before[key], after[key]))) fields[field] = {...after, revision:before.revision + 1};
  }
  if (!Object.keys(fields).some(field => fields[field] !== state.fields[field])) return result(state);
  return result({...state, fields, groups:{...state.groups, ...Object.fromEntries(invalidatedGroups.map(group => [group, false]))}, draftRevision:state.draftRevision + (changedFields.length ? 1 : 0), finalConfirmedRevision:changedFields.length ? null : state.finalConfirmedRevision}, {changedFields, invalidatedGroups});
}
