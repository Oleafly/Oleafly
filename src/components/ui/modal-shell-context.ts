import { createContext, useContext } from "react";

export const InsideModalShell = createContext(false);
export const InsideModal = createContext(false);

export function useInsideModalShell(): boolean {
  return useContext(InsideModalShell);
}

export function useInsideModal(): boolean {
  return useContext(InsideModal);
}
