// Media and remix uploads share the same protected warm file and inline preview.
function attach(record, instant, warm, detail) {
  if (!instant || instant.length > 2755 || !/^data:image\/(webp;base64,UklGR|png;base64,iVBORw0KGgo)[A-Za-z0-9+/]+=*$/.test(instant))
    throw new BadRequestError("Invalid instant preview.");
  record.set("instant",instant);
  let bytes = instant.length;
  for (const [field,file,max] of [["preview",warm,20*1024],["detail",detail,180*1024]]) {
    if (!file) continue;
    if (file.size > max || !/\.(webp|png)$/.test(file.name)) throw new BadRequestError("Invalid preview.");
    file.name = field+"_"+$security.randomString(12)+(file.name.endsWith(".png") ? ".png" : ".webp");
    record.set(field,file);
    bytes += file.size;
  }
  return bytes;
}

function fields(file) {
  const instant = file.getString("instant");
  const original = file.getString("original");
  const warm = file.getString("preview");
  if (!instant) return {preview:file.getString("kind")==="remix" ? original : warm};
  const detail = file.getString("detail") || (file.getString("kind")==="remix" ||
    Math.max(file.getInt("width"),file.getInt("height")) > 360 ? original : warm || original);
  return {instant,preview:warm || original,detail};
}

module.exports = {attach,fields};
