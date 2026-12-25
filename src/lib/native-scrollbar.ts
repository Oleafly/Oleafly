export function onNativeScrollbar(target: Element, event: MouseEvent): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const { clientWidth, clientHeight } = target;
  if (clientWidth === 0 || clientHeight === 0) return false;
  return (
    (target.scrollHeight > clientHeight && event.offsetX >= clientWidth) ||
    (target.scrollWidth > clientWidth && event.offsetY >= clientHeight)
  );
}
