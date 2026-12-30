"use client";
import { createContext, useContext, type ReactNode } from "react";
const Brand = createContext("toko ini");
export const useAuthBrand = () => useContext(Brand);
export function AuthBrandProvider({ name, children }: { name: string; children: ReactNode }) {
  return <Brand.Provider value={name}>{children}</Brand.Provider>;
}
