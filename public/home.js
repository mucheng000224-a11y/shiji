import {inventoryPresentation} from './model.js';
import {parseFoodSpeech} from '../shared/voice-food.mjs';

// Server statuses and ordering are authoritative; no client calendar arithmetic.
export function inventoryOverview(items,{query='',location='all',filter='all'}={}){
 const scope=inventoryPresentation(items,{query,location,filter,previewLimit:Infinity});
 const {counts,upcoming}=filter==='all'?scope:inventoryPresentation(scope.visible,{previewLimit:Infinity});
 const {total,upcoming:count,expired,opened}=counts;
 return {counts:{total,upcoming:count,expired,opened},upcoming};
}

export {parseFoodSpeech,localToday,daysUntil} from '../shared/voice-food.mjs';
export function voiceEntryDraft(input,options={}){return parseFoodSpeech(input,{...options,requireName:true});}
