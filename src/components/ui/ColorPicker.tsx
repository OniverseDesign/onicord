import React from "react";
import { useTranslation } from "react-i18next";
import { APP_COLORS } from "../../lib/colors";
import MaterialIcon from "../icons/MaterialIcon";
import Tooltip from "./Tooltip";
import ColorPickerPopout, { isLightHex } from "./ColorPickerPopout";
import { cn } from "../../lib/cn";

// Static style block to prevent re-processing styles on render iterations
const RainbowStyles = () => (
  <style>{`
    @keyframes color-picker-rainbow {
      0% { filter: hue-rotate(0deg); }
      100% { filter: hue-rotate(360deg); }
    }
    .color-picker-cycle {
      animation: color-picker-rainbow 8s linear infinite;
    }
  `}</style>
);

interface ColorOptionInfo {
  key: string;
  name: string;
  colorVar: string;
  rgbVar: string;
  rawRgb?: string;
  isLight?: boolean;
  isStructure?: boolean;
}

export interface ColorPickerProps {
  selectedColor?: string | null;
  onSelectColor: (key: string, info: ColorOptionInfo) => void;
  showStructures?: boolean;
}

export default function ColorPicker({
  selectedColor,
  onSelectColor,
  showStructures = false,
}: ColorPickerProps) {
  const { t } = useTranslation();

  // Helper to normalize strings for robust comparison (e.g. ignoring space differences in rgb values)
  const cleanStr = (str: string | null | undefined) => str?.replace(/\s+/g, "") || "";

  // Check if selected color is one of our predefined colors
  const isPredefined = Object.values(APP_COLORS).some(
    (info) =>
      selectedColor === info.key ||
      selectedColor === info.colorVar ||
      selectedColor === info.rgbVar ||
      cleanStr(selectedColor) === cleanStr(info.colorVar) ||
      cleanStr(selectedColor) === cleanStr(`rgb(${info.rawRgb})`)
  );

  const isCustomColor = Boolean(selectedColor && !isPredefined);

  const handleCustomColorChange = (hex: string) => {
    onSelectColor("custom", {
      key: "custom",
      name: t("settings.theme.customColor", "Personalizado"),
      colorVar: hex,
      rgbVar: hex,
      isLight: isLightHex(hex),
    });
  };

  return (
    <div className="flex flex-wrap gap-2.5">
      <RainbowStyles />

      {Object.entries(APP_COLORS).map(([key, info]) => {
        // Skip structural theme layers if requested
        if (info.isStructure && !showStructures) {
          return null;
        }

        // Determine if this swatch is selected
        const isSelected =
          !isCustomColor &&
          (selectedColor === key ||
            selectedColor === info.colorVar ||
            selectedColor === info.rgbVar ||
            cleanStr(selectedColor) === cleanStr(info.colorVar) ||
            cleanStr(selectedColor) === cleanStr(`rgb(${info.rawRgb})`));

        // Determine background display style (only "default" tracks dynamic theme; structure swatches stay fixed)
        const bgStyle =
          key === "default" ? info.colorVar : `rgb(${info.rawRgb})`;

        return (
          <Tooltip key={key} content={info.name} side="top">
            <button
              type="button"
              onClick={() => onSelectColor(key, info)}
              className={cn(
                "w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-all border duration-instant hover:scale-105 active:scale-95",
                isSelected
                  ? "border-onicord-text scale-105 ring-2 ring-onicord-tint/15"
                  : "border-onicord-tint/15 hover:border-onicord-tint/30"
              )}
              style={{ backgroundColor: bgStyle }}
              aria-label={info.name}
              aria-pressed={isSelected}
            >
              {isSelected && (
                <MaterialIcon
                  name="check"
                  size={14}
                  className={
                    key === "default"
                      ? "text-onicord-text"
                      : info.isLight
                        ? "text-onicord-dark"
                        : "text-onicord-on-scrim"
                  }
                />
              )}
            </button>
          </Tooltip>
        );
      })}

      {/* Custom color popout swatch for custom hex */}
      <ColorPickerPopout
        value={isCustomColor && selectedColor ? selectedColor : "#7f849c"}
        onChange={handleCustomColorChange}
        side="bottom"
        align="center"
      >
        <Tooltip
          content={t("settings.theme.customColor", "Color personalizado")}
          side="top"
        >
          <button
            type="button"
            className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-all border duration-instant hover:scale-105 active:scale-95 relative overflow-hidden ${
              isCustomColor
                ? "border-onicord-text scale-105 ring-2 ring-onicord-tint/15"
                : "border-onicord-tint/15 hover:border-onicord-tint/30 color-picker-cycle"
            }`}
            style={{
              backgroundColor: isCustomColor && selectedColor ? selectedColor : "#ff0055",
            }}
            aria-label={t("settings.theme.customColor", "Color personalizado")}
            aria-pressed={isCustomColor}
          >
            <MaterialIcon
              name={isCustomColor ? "check" : "palette"}
              size={14}
              className={
                isCustomColor && selectedColor
                  ? isLightHex(selectedColor)
                    ? "text-onicord-dark"
                    : "text-onicord-on-scrim"
                  : "text-onicord-on-scrim drop-shadow-sm"
              }
            />
          </button>
        </Tooltip>
      </ColorPickerPopout>
    </div>
  );
}
