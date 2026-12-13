export function readPhotoMetadata(store,itemId,hasLegacy){const photos=store.all('SELECT id FROM item_photos WHERE itemId=? ORDER BY position',itemId);if(photos.length)return photos;return (hasLegacy??store.one('SELECT photo IS NOT NULL AS hasPhoto FROM items WHERE id=?',itemId)?.hasPhoto)?[{id:itemId}]:[];}
export function readPhotoCollection(store,itemId){const photos=store.all('SELECT id,bytes,mime FROM item_photos WHERE itemId=? ORDER BY position',itemId);if(photos.length)return photos;const legacy=store.one('SELECT photo,mime FROM items WHERE id=?',itemId);return legacy?.photo?[{id:itemId,bytes:legacy.photo,mime:legacy.mime}]:[];}
export function readPhoto(store,userId,itemId,photoId){
  const query='SELECT p.id,p.bytes,p.mime FROM item_photos AS p JOIN items AS i ON i.id=p.itemId WHERE i.userId=? AND i.id=?';
  const photo=photoId===undefined
   ?store.one(query+' AND p.rowid=(SELECT rowid FROM item_photos WHERE itemId=i.id ORDER BY position LIMIT 1)',userId,itemId)
   :store.one(query+' AND p.id=?',userId,itemId,photoId);
  if(photo||photoId!==undefined&&photoId!==itemId)return photo;
  return store.one('SELECT id,photo AS bytes,mime FROM items WHERE userId=? AND id=? AND photo IS NOT NULL AND NOT EXISTS (SELECT 1 FROM item_photos WHERE itemId=items.id)',userId,itemId);
 }
