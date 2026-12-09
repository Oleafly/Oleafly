const TAB_MIN_REM = 8;
const GAP_REM = 0.25;
const CONTROL_REM = 1.75;

export function tabsReserveRem(sidebarToggle: boolean): number {
  const toggle = sidebarToggle ? CONTROL_REM + GAP_REM : 0;
  return TAB_MIN_REM + toggle + CONTROL_REM + 2 * GAP_REM;
}
