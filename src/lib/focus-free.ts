export function focusIsFree(): boolean {
  const active = document.activeElement;
  return !active || active === document.body;
}
