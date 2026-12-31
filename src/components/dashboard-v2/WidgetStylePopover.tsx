import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  DUOTONE_SURFACE_OPTIONS,
  SOLID_SURFACE_OPTIONS,
} from "../../lib/bento-v2/bentoTypes";
import Tooltip from "../ui/Tooltip";
import { cn } from "../../lib/cn";

const DUOTONE_TOKENS = new Set(DUOTONE_SURFACE_OPTIONS.map((opt) => opt.accentToken));

export interface WidgetStylePopoverProps {
  currentSurface?: string;
  onSelect?: (surfaceId: string) => void;
  onClose?: () => void;
}

export default function WidgetStylePopover({
  currentSurface = "dark",
  onSelect,
  onClose,
}: WidgetStylePopoverProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);

  const isDuotone = typeof currentSurface === "string" && currentSurface.startsWith("duo-");
  const activeBaseToken = isDuotone ? currentSurface.slice(4) : currentSurface;

  useEffect(() => {
    const handleOutside = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node | null)) {
        onClose?.();
      }
    };
    window.addEventListener("pointerdown", handleOutside);
    return () => window.removeEventListener("pointerdown", handleOutside);
  }, [onClose]);

  const handleToggleDuotone = () => {
    if (isDuotone) {
      const target = DUOTONE_TOKENS.has(activeBaseToken) ? activeBaseToken : "accent";
      onSelect?.(target);
      return;
    }
    const targetToken = DUOTONE_TOKENS.has(activeBaseToken) ? activeBaseToken : "accent";
    onSelect?.(`duo-${targetToken}`);
  };

  const options = isDuotone ? DUOTONE_SURFACE_OPTIONS : SOLID_SURFACE_OPTIONS;

  return (
    <div
      ref={ref}
      data-no-drag="true"
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute right-0 top-9 z-popover p-3 rounded-onicord-inner bg-onicord-surface border border-onicord-border-strong shadow-onicord-elevated backdrop-blur-onicord-popover w-56 space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="bento-v2-label-micro text-onicord-muted">
          {t("dashboard.v2.surface", "Superficie")}
        </span>

        <button
          type="button"
          role="switch"
          aria-checked={isDuotone}
          onClick={handleToggleDuotone}
          className="inline-flex items-center gap-1.5 cursor-pointer group"
        >
          <span
            className={cn(
              "text-2xs font-bold transition-colors",
              isDuotone ? "text-onicord-accent" : "text-onicord-muted group-hover:text-onicord-text"
            )}
          >
            {t("dashboard.v2.surfaceDuotone", "Duotono")}
          </span>
          <span
            className={cn(
              "relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors duration-fast",
              isDuotone
                ? "bg-onicord-accent border-onicord-accent"
                : "bg-onicord-overlay border-onicord-border-strong"
            )}
          >
            <span
              className={cn(
                "inline-block h-2.5 w-2.5 rounded-full transition-transform duration-fast",
                isDuotone
                  ? "translate-x-3.5 bg-onicord-on-accent"
                  : "translate-x-0.5 bg-onicord-muted"
              )}
            />
          </span>
        </button>
      </div>

      <div className="grid grid-cols-7 gap-2.5">
        {options.map((opt) => {
          const isSelected = currentSurface === opt.id;
          const accentColor = opt.isDuotone ? `rgb(var(${opt.cssVar}))` : undefined;
          const duoStyle = opt.isDuotone
            ? {
                backgroundColor: "var(--onicord-text-dark)",
                borderColor: accentColor,
              }
            : undefined;

          return (
            <Tooltip key={opt.id} content={opt.label} side="top">
              <button
                type="button"
                onClick={() => onSelect?.(opt.id)}
                style={duoStyle}
                className={cn(
                  "relative w-5 h-5 rounded-full overflow-hidden transition-transform duration-fast hover:scale-110 cursor-pointer",
                  opt.isDuotone
                    ? "border-2"
                    : cn(
                        "border",
                        opt.swatchClass,
                        !isSelected && "border-onicord-border"
                      ),
                  isSelected &&
                    "ring-2 ring-onicord-accent ring-offset-2 ring-offset-onicord-surface scale-110"
                )}
              >
                {opt.isDuotone && (
                  <svg
                    viewBox="0 0 20 20"
                    className="block w-full h-full pointer-events-none"
                    aria-hidden="true"
                  >
                    <polygon points="20,0 20,20 0,20" fill={accentColor} />
                  </svg>
                )}
              </button>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}
