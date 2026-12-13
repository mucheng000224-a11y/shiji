export const categoryNames = Object.freeze({dairy:'乳品',bread:'烘焙',snack:'零食',drink:'饮品',other:'其他'});
export const locationNames = Object.freeze({fridge:'冷藏',freezer:'冷冻',pantry:'常温'});
export const units = Object.freeze(['份','盒','瓶','袋','个','包']);
export const shelfLifeUnits = Object.freeze(['days','months','years']);
export const MAX_NAME_LENGTH = 100;
export const MAX_QUANTITY = 100000;
export function validQuantity(n) {
  return Number.isFinite(n) && n > 0 && n <= MAX_QUANTITY && Math.round(n*100)/100 === n;
}
export const MAX_SHELF_LIFE = 36500;
export const draftGroups = {
  name:['name','brand','category'],
  dates:['expiryDate','expirySource','expiryPending','productionDate','shelfLifeValue','shelfLifeUnit','expiryRaw','productionRaw','shelfLifeRaw'],
  quantity:['quantity','unit','quantityRaw'],
  storage:['location','storageHint','openedAdvice','openedAt']
};

export function isActiveItem(item) {
  return !item.consumedAt && !item.removedAt && !item.deletedAt && !item.isRemoved && !item.deleted
    && item.status !== 'consumed' && item.status !== 'removed';
}
