import React, { createContext, useContext } from "react";

export interface WidgetLayoutValue {
  cols: number;
  rows: number;
  area: number;
  widthPx: number;
  heightPx: number;
  aspectRatio: number;
  fontWdth: number;
  sizeMode: string;
  surface: string;
  isDarkSurface: boolean;
  isCustomizing: boolean;
  customizeButtons: React.ReactNode;
}

const WidgetLayoutContext = createContext<WidgetLayoutValue>({
  cols: 2,
  rows: 2,
  area: 4,
  widthPx: 260,
  heightPx: 240,
  aspectRatio: 1,
  fontWdth: 92,
  sizeMode: "compact",
  surface: "dark",
  isDarkSurface: true,
  isCustomizing: false,
  customizeButtons: null,
});

export interface WidgetLayoutProviderProps {
  value: WidgetLayoutValue;
  children: React.ReactNode;
}

export function WidgetLayoutProvider({ value, children }: WidgetLayoutProviderProps) {
  return (
    <WidgetLayoutContext.Provider value={value}>
      {children}
    </WidgetLayoutContext.Provider>
  );
}

export function useWidgetLayout(): WidgetLayoutValue {
  return useContext(WidgetLayoutContext);
}
