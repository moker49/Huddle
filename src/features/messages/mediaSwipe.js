// Velocity is in CSS pixels/ms, positive toward the next page.
export function releasePage(start,offset,width,velocity,count) {
  const distance = offset - start*width;
  const flick = Math.abs(distance) >= Math.min(32,width*.1) && Math.abs(velocity) >= .45;
  const target = flick
    ? start + (Math.sign(distance) === Math.sign(velocity) ? Math.sign(distance) : 0)
    : Math.round(offset/width);
  return Math.max(0,Math.min(count-1,target));
}
