import React, { type Dispatch, type SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronDown,
  Copy,
  Trash2,
  SquareDashed,
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignHorizontalSpaceAround,
  AlignVerticalSpaceAround,
  Group,
  Ungroup,
  Lock,
  Unlock,
  BringToFront,
  SendToBack,
  Download,
  Bold,
  Italic,
  Strikethrough,
  AlignLeft,
  AlignCenter,
  AlignRight,
  List,
  Type,
  Tag,
} from "lucide-react";
import Tooltip from "../ui/Tooltip";
import {
  WB_COLORS,
  WB_PEN_COLORS,
  WB_SHAPES,
  WB_CONNECTORS,
  WB_TEXT_SIZES,
  WB_TEXT_WEIGHTS,
  resolveWbTextSize,
  createWbId,
} from "./whiteboardConstants";
import { renderShapeIcon, renderConnectorIcon } from "./whiteboardGeometry";
import { cn } from "../../lib/cn";
import type { WbElement } from "./WhiteboardElement";
import type { CSSProperties } from "react";

export interface WbCommonProps {
  count: number;
  hasGroup?: boolean;
  allShapes?: boolean;
  allConnectors?: boolean;
  allStrokes?: boolean;
  allColorable?: boolean;
  allTextCapable?: boolean;
  alignableCount: number;
  hasLayerable?: boolean;
  allLocked?: boolean;
  anyLocked?: boolean;
  hasDuplicatable?: boolean;
  [key: string]: unknown;
}

export interface WbInlineFormats {
  hasSelection?: boolean;
  inlineSizeToken?: string | null;
  inlineWeight?: number | null;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  bullet?: boolean;
  [key: string]: unknown;
}

export interface WhiteboardContextBarProps {
  contextBarPos: { x: number; y: number } | null;
  canvasWidth: number;
  canEdit?: boolean;
  commonProps: WbCommonProps | null;
  selectedElements: WbElement[];
  selectedElement?: WbElement | null;
  contextShapeOpen: boolean;
  setContextShapeOpen: Dispatch<SetStateAction<boolean>>;
  contextColorOpen: boolean;
  setContextColorOpen: Dispatch<SetStateAction<boolean>>;
  contextAlignOpen: boolean;
  setContextAlignOpen: Dispatch<SetStateAction<boolean>>;
  contextSizeOpen?: boolean;
  setContextSizeOpen?: Dispatch<SetStateAction<boolean>>;
  contextWeightOpen?: boolean;
  setContextWeightOpen?: Dispatch<SetStateAction<boolean>>;
  contextTextAlignOpen?: boolean;
  setContextTextAlignOpen?: Dispatch<SetStateAction<boolean>>;
  isEditing?: boolean;
  activeInlineFormats?: WbInlineFormats | null;
  onApplyTextFormat?: (format: string, value?: unknown) => void;
  upsertBatch: (elements: WbElement[]) => void;
  onModifyTable: (el: WbElement, action: string) => void;
  onBringToFront: () => void;
  onSendToBack: () => void;
  onToggleLock: () => void;
  onGroup: () => void;
  onUngroup: () => void;
  onAlign: (dir: string) => void;
  onDistribute: (axis: string) => void;
  onDeleteSelected: () => void;
  onEditConnectorLabel?: (id: string) => void;
  onExportSection: (el: WbElement) => void;
  onExportSelection: () => void;
  setSelectedIds: (ids: string[]) => void;
}

export default function WhiteboardContextBar({
  contextBarPos,
  canvasWidth,
  canEdit,
  commonProps,
  selectedElements,
  selectedElement,
  contextShapeOpen,
  setContextShapeOpen,
  contextColorOpen,
  setContextColorOpen,
  contextAlignOpen,
  setContextAlignOpen,
  contextSizeOpen,
  setContextSizeOpen,
  contextWeightOpen,
  setContextWeightOpen,
  contextTextAlignOpen,
  setContextTextAlignOpen,
  isEditing,
  activeInlineFormats,
  onApplyTextFormat,
  upsertBatch,
  onModifyTable,
  onBringToFront,
  onSendToBack,
  onToggleLock,
  onGroup,
  onUngroup,
  onAlign,
  onDistribute,
  onDeleteSelected,
  onEditConnectorLabel,
  onExportSection,
  onExportSelection,
  setSelectedIds,
}: WhiteboardContextBarProps) {
  const { t } = useTranslation();
  if (!contextBarPos || !canEdit || !commonProps) return null;

  const isSectionSelected = selectedElement?.type === "section";
  const isGroupOrMulti = commonProps.count >= 2 || commonProps.hasGroup;
  const firstTextEl = selectedElements[0];
  const hasSelection = Boolean(isEditing && activeInlineFormats?.hasSelection);
  const currentSizeToken =
    hasSelection && activeInlineFormats?.inlineSizeToken
      ? WB_TEXT_SIZES.find((s) => s.id === activeInlineFormats.inlineSizeToken) ||
        resolveWbTextSize(firstTextEl?.style, firstTextEl?.type === "text" ? "lg" : "sm")
      : resolveWbTextSize(
          firstTextEl?.style,
          firstTextEl?.type === "text" ? "lg" : "sm"
        );
  const currentWeight =
    hasSelection && activeInlineFormats?.inlineWeight
      ? activeInlineFormats.inlineWeight
      : (firstTextEl?.style?.fontWeight ?? (firstTextEl?.type === "sticky" ? 400 : 600));
  const currentAlign =
    firstTextEl?.style?.textAlign || (firstTextEl?.type === "shape" ? "center" : "left");

  const isBoldActive = hasSelection
    ? activeInlineFormats?.bold
    : currentWeight >= 700;
  const isItalicActive = hasSelection
    ? activeInlineFormats?.italic
    : firstTextEl?.style?.fontStyle === "italic";
  const isStrikeActive = hasSelection
    ? activeInlineFormats?.strike
    : firstTextEl?.style?.textDecoration === "line-through";
  const isBulletActive = isEditing
    ? activeInlineFormats?.bullet
    : Boolean(typeof firstTextEl?.richText === "string" && firstTextEl.richText.includes("<ul>"));

  const closeAllMenus = () => {
    setContextShapeOpen(false);
    setContextColorOpen(false);
    setContextAlignOpen(false);
    setContextSizeOpen?.(false);
    setContextWeightOpen?.(false);
    setContextTextAlignOpen?.(false);
  };

  return (
    <div
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        left: Math.max(120, Math.min(canvasWidth - 120, contextBarPos.x)),
        top: Math.max(56, contextBarPos.y - 16),
      }}
      className="absolute -translate-x-1/2 -translate-y-full z-40 flex items-center gap-1 px-2 py-1.5 rounded-2xl bg-onicord-surface/95 backdrop-blur-onicord-island border border-onicord-island shadow-2xl text-onicord-text"
    >
      {commonProps.count > 1 && (
        <span className="px-1.5 py-0.5 rounded-lg bg-onicord-accent/20 text-onicord-accent text-xs font-bold mr-0.5">
          {commonProps.count}
        </span>
      )}

      {/* Shape switcher */}
      {commonProps.allShapes && (
        <div className="relative">
          <Tooltip content="Cambiar figura" side="top">
            <button
              type="button"
              onClick={() => {
                setContextShapeOpen((v) => !v);
                setContextColorOpen(false);
                setContextAlignOpen(false);
              }}
              className="flex items-center gap-1 px-2 py-1 rounded-xl hover:bg-onicord-hover text-xs transition-colors cursor-pointer"
            >
              {renderShapeIcon(selectedElements[0]?.style?.shapeKind || "rect", 16)}
              <ChevronDown size={14} />
            </button>
          </Tooltip>
          {contextShapeOpen && (
            <div className="absolute bottom-full left-0 mb-2 p-1.5 rounded-xl bg-onicord-surface/95 backdrop-blur-onicord-island border border-onicord-island shadow-xl flex gap-1">
              {WB_SHAPES.map((sh) => (
                <Tooltip key={sh.kind} content={t(`whiteboard.shapes.${sh.kind}`, sh.label)} side="top">
                  <button
                    type="button"
                    onClick={() => {
                      upsertBatch(
                        selectedElements.map((el) => ({
                          ...el,
                          style: { ...el.style, shapeKind: sh.kind },
                        }))
                      );
                      setContextShapeOpen(false);
                    }}
                    className={cn(
                      "p-1.5 rounded-lg hover:bg-onicord-hover cursor-pointer",
                      selectedElements[0]?.style?.shapeKind === sh.kind &&
                        "bg-onicord-tint/15 text-onicord-accent"
                    )}
                  >
                    {renderShapeIcon(sh.kind, 16)}
                  </button>
                </Tooltip>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Connector switcher */}
      {commonProps.allConnectors && (
        <div className="relative">
          <Tooltip content="Cambiar tipo de conector" side="top">
            <button
              type="button"
              onClick={() => {
                setContextShapeOpen((v) => !v);
                setContextColorOpen(false);
                setContextAlignOpen(false);
              }}
              className="flex items-center gap-1 px-2 py-1 rounded-xl hover:bg-onicord-hover text-xs transition-colors cursor-pointer"
            >
              {renderConnectorIcon(String(selectedElements[0]?.style?.connectorKind || "arrow"), 16)}
              <ChevronDown size={14} />
            </button>
          </Tooltip>
          {contextShapeOpen && (
            <div className="absolute bottom-full left-0 mb-2 p-1.5 rounded-xl bg-onicord-surface/95 backdrop-blur-onicord-island border border-onicord-island shadow-xl flex gap-1">
              {WB_CONNECTORS.map((cnItem) => (
                <Tooltip key={cnItem.kind} content={t(`whiteboard.connectors.${cnItem.kind}`, cnItem.label)} side="top">
                  <button
                    type="button"
                    onClick={() => {
                      upsertBatch(
                        selectedElements.map((el) => ({
                          ...el,
                          style: { ...el.style, connectorKind: cnItem.kind },
                        }))
                      );
                      setContextShapeOpen(false);
                    }}
                    className={cn(
                      "p-1.5 rounded-lg hover:bg-onicord-hover cursor-pointer",
                      (selectedElements[0]?.style?.connectorKind || "arrow") ===
                        cnItem.kind && "bg-onicord-tint/15 text-onicord-accent"
                    )}
                  >
                    {renderConnectorIcon(cnItem.kind, 16)}
                  </button>
                </Tooltip>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Connector label button */}
      {selectedElements.length === 1 &&
        selectedElements[0]?.type === "connector" &&
        !selectedElements[0]?.locked &&
        onEditConnectorLabel && (
          <Tooltip
            content={
              selectedElements[0]?.text?.trim()
                ? t("whiteboard.editLabel", "Editar etiqueta")
                : t("whiteboard.addLabel", "Añadir etiqueta")
            }
            side="top"
          >
            <button
              type="button"
              onClick={() => {
                closeAllMenus();
                onEditConnectorLabel(selectedElements[0].id);
              }}
              className={cn(
                "p-1.5 rounded-xl hover:bg-onicord-hover transition-colors cursor-pointer",
                selectedElements[0]?.text?.trim() && "text-onicord-accent"
              )}
              aria-label={
                selectedElements[0]?.text?.trim()
                  ? t("whiteboard.editLabel", "Editar etiqueta")
                  : t("whiteboard.addLabel", "Añadir etiqueta")
              }
            >
              <Tag size={16} />
            </button>
          </Tooltip>
        )}

      {/* Color swatch */}
      {commonProps.allColorable && (
        <div className="relative">
          <Tooltip content="Cambiar color" side="top">
            <button
              type="button"
              onClick={() => {
                setContextColorOpen((v) => !v);
                setContextShapeOpen(false);
                setContextAlignOpen(false);
              }}
              className="p-1 rounded-xl hover:bg-onicord-hover transition-colors cursor-pointer flex items-center"
            >
              <span
                style={{
                  backgroundColor:
                    selectedElements[0]?.type === "connector" ||
                    selectedElements[0]?.type === "stroke"
                      ? selectedElements[0]?.style?.stroke || "#A1A1AA"
                      : selectedElements[0]?.type === "text"
                        ? selectedElements[0]?.style?.color || "#F4F4F5"
                        : selectedElements[0]?.style?.fill || "#D8B4FE",
                }}
                className="w-4 h-4 rounded-full border border-onicord-border"
              />
            </button>
          </Tooltip>
          {contextColorOpen && (
            <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 p-1.5 rounded-xl bg-onicord-surface/95 backdrop-blur-onicord-island border border-onicord-island shadow-xl flex gap-1.5">
              {commonProps.allConnectors || commonProps.allStrokes
                ? WB_PEN_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        upsertBatch(
                          selectedElements.map((el) => ({
                            ...el,
                            style: { ...el.style, stroke: c },
                          }))
                        );
                        setContextColorOpen(false);
                      }}
                      style={{ backgroundColor: c }}
                      className="w-5 h-5 rounded-full border border-onicord-border hover:scale-110 transition-transform cursor-pointer"
                    />
                  ))
                : WB_COLORS.map((c) => (
                    <Tooltip key={c.id} content={c.label} side="top">
                      <button
                        type="button"
                        onClick={() => {
                          upsertBatch(
                            selectedElements.map((el) => {
                              if (el.type === "connector" || el.type === "stroke") {
                                return { ...el, style: { ...el.style, stroke: c.fill } };
                              }
                              if (el.type === "text") {
                                return { ...el, style: { ...el.style, color: c.fill } };
                              }
                              return {
                                ...el,
                                style: { ...el.style, fill: c.fill, stroke: c.stroke },
                              };
                            })
                          );
                          setContextColorOpen(false);
                        }}
                        style={{ backgroundColor: c.fill }}
                        className="w-5 h-5 rounded-full border border-onicord-border hover:scale-110 transition-transform cursor-pointer"
                      />
                    </Tooltip>
                  ))}
            </div>
          )}
        </div>
      )}

      {/* Dashed border toggle */}
      {commonProps.allShapes && (
        <Tooltip content="Borde sólido / punteado" side="top">
          <button
            type="button"
            onClick={() => {
              const isDashed = selectedElements[0]?.style?.strokeStyle === "dashed";
              const nextStyle = isDashed ? "solid" : "dashed";
              upsertBatch(
                selectedElements.map((el) => ({
                  ...el,
                  style: { ...el.style, strokeStyle: nextStyle },
                }))
              );
            }}
            className="p-1.5 rounded-xl hover:bg-onicord-hover transition-colors cursor-pointer"
          >
            <SquareDashed size={16} />
          </button>
        </Tooltip>
      )}

      {/* Rich Text Formatting Controls (text, sticky, shape) */}
      {commonProps.allTextCapable && (
        <>
          <div className="w-px h-4 bg-onicord-tint/15 mx-0.5" />

          {/* Text Size Token */}
          <div className="relative">
            <Tooltip content="Tamaño de texto" side="top">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const next = !contextSizeOpen;
                  closeAllMenus();
                  setContextSizeOpen?.(next);
                }}
                className="flex items-center gap-1 px-2 py-1 rounded-xl hover:bg-onicord-hover text-xs font-semibold transition-colors cursor-pointer"
              >
                <Type size={14} />
                <span>{currentSizeToken.short}</span>
                <ChevronDown size={13} />
              </button>
            </Tooltip>
            {contextSizeOpen && (
              <div className="absolute bottom-full left-0 mb-2 p-1 rounded-xl bg-onicord-surface/95 backdrop-blur-onicord-island border border-onicord-island shadow-xl flex flex-col gap-0.5 min-w-[140px]">
                {WB_TEXT_SIZES.map((sz) => (
                  <button
                    key={sz.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onApplyTextFormat?.("size", sz);
                      setContextSizeOpen?.(false);
                    }}
                    className={cn(
                      "flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs hover:bg-onicord-hover cursor-pointer",
                      currentSizeToken.id === sz.id && "bg-onicord-tint/15 text-onicord-accent font-semibold"
                    )}
                  >
                    <span>{t(`whiteboard.textSizes.${sz.id}`, sz.label)}</span>
                    <span className="text-onicord-muted font-mono text-2xs">{sz.fontSize}px</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Font Weight (Light / Regular / Bold) */}
          <div className="relative">
            <Tooltip content="Grosor de fuente" side="top">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const next = !contextWeightOpen;
                  closeAllMenus();
                  setContextWeightOpen?.(next);
                }}
                className="flex items-center gap-1 px-2 py-1 rounded-xl hover:bg-onicord-hover text-xs transition-colors cursor-pointer"
              >
                <span className="font-medium">
                  {WB_TEXT_WEIGHTS.find((w) => w.value === currentWeight)?.label || "Semi"}
                </span>
                <ChevronDown size={13} />
              </button>
            </Tooltip>
            {contextWeightOpen && (
              <div className="absolute bottom-full left-0 mb-2 p-1 rounded-xl bg-onicord-surface/95 backdrop-blur-onicord-island border border-onicord-island shadow-xl flex flex-col gap-0.5 min-w-[110px]">
                {WB_TEXT_WEIGHTS.map((w) => (
                  <button
                    key={w.value}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onApplyTextFormat?.("weight", w.value);
                      setContextWeightOpen?.(false);
                    }}
                    style={{ fontWeight: w.value }}
                    className={cn(
                      "text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-onicord-hover cursor-pointer",
                      currentWeight === w.value && "bg-onicord-tint/15 text-onicord-accent"
                    )}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Bold, Italic, Strikethrough */}
          <Tooltip content="Negrita (Ctrl+B)" side="top">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onApplyTextFormat?.("bold")}
              className={cn(
                "p-1.5 rounded-xl transition-colors cursor-pointer",
                isBoldActive ? "bg-onicord-accent/20 text-onicord-accent" : "hover:bg-onicord-hover"
              )}
            >
              <Bold size={15} />
            </button>
          </Tooltip>
          <Tooltip content="Itálica (Ctrl+I)" side="top">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onApplyTextFormat?.("italic")}
              className={cn(
                "p-1.5 rounded-xl transition-colors cursor-pointer",
                isItalicActive ? "bg-onicord-accent/20 text-onicord-accent" : "hover:bg-onicord-hover"
              )}
            >
              <Italic size={15} />
            </button>
          </Tooltip>
          <Tooltip content="Tachado (Ctrl+Shift+X)" side="top">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onApplyTextFormat?.("strike")}
              className={cn(
                "p-1.5 rounded-xl transition-colors cursor-pointer",
                isStrikeActive ? "bg-onicord-accent/20 text-onicord-accent" : "hover:bg-onicord-hover"
              )}
            >
              <Strikethrough size={15} />
            </button>
          </Tooltip>

          {/* Text Alignment */}
          <div className="relative">
            <Tooltip content="Alineación de texto" side="top">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const next = !contextTextAlignOpen;
                  closeAllMenus();
                  setContextTextAlignOpen?.(next);
                }}
                className="flex items-center gap-0.5 p-1.5 rounded-xl hover:bg-onicord-hover transition-colors cursor-pointer"
              >
                {currentAlign === "center" ? (
                  <AlignCenter size={15} />
                ) : currentAlign === "right" ? (
                  <AlignRight size={15} />
                ) : (
                  <AlignLeft size={15} />
                )}
                <ChevronDown size={12} />
              </button>
            </Tooltip>
            {contextTextAlignOpen && (
              <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 p-1 rounded-xl bg-onicord-surface/95 backdrop-blur-onicord-island border border-onicord-island shadow-xl flex gap-0.5">
                <Tooltip content="Alinear a la izquierda" side="top">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onApplyTextFormat?.("align", "left");
                      setContextTextAlignOpen?.(false);
                    }}
                    className={cn(
                      "p-1.5 rounded-lg hover:bg-onicord-hover cursor-pointer",
                      currentAlign === "left" && "bg-onicord-tint/15 text-onicord-accent"
                    )}
                  >
                    <AlignLeft size={15} />
                  </button>
                </Tooltip>
                <Tooltip content="Centrar texto" side="top">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onApplyTextFormat?.("align", "center");
                      setContextTextAlignOpen?.(false);
                    }}
                    className={cn(
                      "p-1.5 rounded-lg hover:bg-onicord-hover cursor-pointer",
                      currentAlign === "center" && "bg-onicord-tint/15 text-onicord-accent"
                    )}
                  >
                    <AlignCenter size={15} />
                  </button>
                </Tooltip>
                <Tooltip content="Alinear a la derecha" side="top">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onApplyTextFormat?.("align", "right");
                      setContextTextAlignOpen?.(false);
                    }}
                    className={cn(
                      "p-1.5 rounded-lg hover:bg-onicord-hover cursor-pointer",
                      currentAlign === "right" && "bg-onicord-tint/15 text-onicord-accent"
                    )}
                  >
                    <AlignRight size={15} />
                  </button>
                </Tooltip>
              </div>
            )}
          </div>

          {/* Bullets */}
          <Tooltip content="Lista con bullets" side="top">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onApplyTextFormat?.("bullet")}
              className={cn(
                "p-1.5 rounded-xl transition-colors cursor-pointer",
                isBulletActive ? "bg-onicord-accent/20 text-onicord-accent" : "hover:bg-onicord-hover"
              )}
            >
              <List size={15} />
            </button>
          </Tooltip>
        </>
      )}

      {/* Align & Distribute */}
      {commonProps.alignableCount >= 2 && (
        <div className="relative">
          <Tooltip content="Alinear y distribuir" side="top">
            <button
              type="button"
              onClick={() => {
                setContextAlignOpen((v) => !v);
                setContextColorOpen(false);
                setContextShapeOpen(false);
              }}
              className="flex items-center gap-0.5 p-1.5 rounded-xl hover:bg-onicord-hover transition-colors cursor-pointer"
            >
              <AlignCenterVertical size={16} />
              <ChevronDown size={13} />
            </button>
          </Tooltip>
          {contextAlignOpen && (
            <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 p-1.5 rounded-xl bg-onicord-surface/95 backdrop-blur-onicord-island border border-onicord-island shadow-xl flex items-center gap-0.5 w-max">
              <Tooltip content="Alinear a la izquierda" side="top">
                <button type="button" onClick={() => onAlign("left")} className="p-1.5 rounded-lg hover:bg-onicord-hover cursor-pointer">
                  <AlignStartVertical size={15} />
                </button>
              </Tooltip>
              <Tooltip content="Centrar horizontalmente" side="top">
                <button type="button" onClick={() => onAlign("centerH")} className="p-1.5 rounded-lg hover:bg-onicord-hover cursor-pointer">
                  <AlignCenterVertical size={15} />
                </button>
              </Tooltip>
              <Tooltip content="Alinear a la derecha" side="top">
                <button type="button" onClick={() => onAlign("right")} className="p-1.5 rounded-lg hover:bg-onicord-hover cursor-pointer">
                  <AlignEndVertical size={15} />
                </button>
              </Tooltip>
              <div className="w-px h-4 bg-onicord-tint/15 mx-0.5" />
              <Tooltip content="Alinear arriba" side="top">
                <button type="button" onClick={() => onAlign("top")} className="p-1.5 rounded-lg hover:bg-onicord-hover cursor-pointer">
                  <AlignStartHorizontal size={15} />
                </button>
              </Tooltip>
              <Tooltip content="Centrar verticalmente" side="top">
                <button type="button" onClick={() => onAlign("centerV")} className="p-1.5 rounded-lg hover:bg-onicord-hover cursor-pointer">
                  <AlignCenterHorizontal size={15} />
                </button>
              </Tooltip>
              <Tooltip content="Alinear abajo" side="top">
                <button type="button" onClick={() => onAlign("bottom")} className="p-1.5 rounded-lg hover:bg-onicord-hover cursor-pointer">
                  <AlignEndHorizontal size={15} />
                </button>
              </Tooltip>
              {commonProps.alignableCount >= 3 && (
                <>
                  <div className="w-px h-4 bg-onicord-tint/15 mx-0.5" />
                  <Tooltip content="Distribuir horizontalmente" side="top">
                    <button type="button" onClick={() => onDistribute("horizontal")} className="p-1.5 rounded-lg hover:bg-onicord-hover cursor-pointer">
                      <AlignHorizontalSpaceAround size={15} />
                    </button>
                  </Tooltip>
                  <Tooltip content="Distribuir verticalmente" side="top">
                    <button type="button" onClick={() => onDistribute("vertical")} className="p-1.5 rounded-lg hover:bg-onicord-hover cursor-pointer">
                      <AlignVerticalSpaceAround size={15} />
                    </button>
                  </Tooltip>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Table controls */}
      {selectedElement?.type === "table" && !selectedElement.locked && (
        <>
          <Tooltip content="Añadir fila" side="top">
            <button type="button" onClick={() => onModifyTable(selectedElement, "addRow")} className="px-1.5 py-1 rounded-lg hover:bg-onicord-hover text-xs font-semibold cursor-pointer">
              +Fila
            </button>
          </Tooltip>
          <Tooltip content="Quitar última fila" side="top">
            <button type="button" onClick={() => onModifyTable(selectedElement, "removeRow")} className="px-1.5 py-1 rounded-lg hover:bg-onicord-hover text-xs font-semibold cursor-pointer">
              -Fila
            </button>
          </Tooltip>
          <Tooltip content="Añadir columna" side="top">
            <button type="button" onClick={() => onModifyTable(selectedElement, "addCol")} className="px-1.5 py-1 rounded-lg hover:bg-onicord-hover text-xs font-semibold cursor-pointer">
              +Col
            </button>
          </Tooltip>
          <Tooltip content="Quitar última columna" side="top">
            <button type="button" onClick={() => onModifyTable(selectedElement, "removeCol")} className="px-1.5 py-1 rounded-lg hover:bg-onicord-hover text-xs font-semibold cursor-pointer">
              -Col
            </button>
          </Tooltip>
          <div className="w-px h-4 bg-onicord-tint/15 mx-0.5" />
        </>
      )}

      {/* Layer order & Lock */}
      {commonProps.hasLayerable && (
        <>
          <Tooltip content="Traer al frente (])" side="top">
            <button type="button" onClick={onBringToFront} className="p-1.5 rounded-xl hover:bg-onicord-hover transition-colors cursor-pointer">
              <BringToFront size={15} />
            </button>
          </Tooltip>
          <Tooltip content="Enviar atrás ([)" side="top">
            <button type="button" onClick={onSendToBack} className="p-1.5 rounded-xl hover:bg-onicord-hover transition-colors cursor-pointer">
              <SendToBack size={15} />
            </button>
          </Tooltip>
          <Tooltip
            content={commonProps.allLocked ? "Desbloquear (Ctrl+Shift+L)" : "Bloquear (Ctrl+Shift+L)"}
            side="top"
          >
            <button
              type="button"
              onClick={onToggleLock}
              className={cn(
                "p-1.5 rounded-xl transition-colors cursor-pointer",
                commonProps.anyLocked
                  ? "bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                  : "hover:bg-onicord-hover"
              )}
            >
              {commonProps.allLocked ? <Unlock size={15} /> : <Lock size={15} />}
            </button>
          </Tooltip>
        </>
      )}

      <div className="w-px h-4 bg-onicord-tint/15 mx-0.5" />

      {/* Group / Ungroup */}
      {commonProps.count >= 2 && (
        <Tooltip content="Agrupar (Ctrl+G)" side="top">
          <button type="button" onClick={onGroup} className="p-1.5 rounded-xl hover:bg-onicord-hover transition-colors cursor-pointer">
            <Group size={15} />
          </button>
        </Tooltip>
      )}
      {commonProps.hasGroup && (
        <Tooltip content="Desagrupar (Ctrl+Shift+G)" side="top">
          <button type="button" onClick={onUngroup} className="p-1.5 rounded-xl hover:bg-onicord-hover transition-colors cursor-pointer">
            <Ungroup size={15} />
          </button>
        </Tooltip>
      )}

      {/* Export Section or Group/Selection PNG */}
      {isSectionSelected && selectedElement && (
        <Tooltip content="Exportar sección a PNG" side="top">
          <button
            type="button"
            onClick={() => onExportSection(selectedElement)}
            className="p-1.5 rounded-xl hover:bg-onicord-hover text-onicord-accent transition-colors cursor-pointer"
          >
            <Download size={15} />
          </button>
        </Tooltip>
      )}
      {!isSectionSelected && isGroupOrMulti && (
        <Tooltip content="Exportar grupo / selección a PNG" side="top">
          <button
            type="button"
            onClick={onExportSelection}
            className="p-1.5 rounded-xl hover:bg-onicord-hover text-onicord-accent transition-colors cursor-pointer"
          >
            <Download size={15} />
          </button>
        </Tooltip>
      )}

      {/* Duplicate */}
      {commonProps.hasDuplicatable && (
        <Tooltip content="Duplicar (Ctrl+D)" side="top">
          <button
            type="button"
            onClick={() => {
              const dups = selectedElements
                .filter((el) => el.type !== "connector")
                .map((el) => ({
                  ...el,
                  id: createWbId(),
                  x: (el.x || 0) + 24,
                  y: (el.y || 0) + 24,
                }));
              if (dups.length > 0) {
                upsertBatch(dups);
                setSelectedIds(dups.map((d) => d.id));
              }
            }}
            className="p-1.5 rounded-xl hover:bg-onicord-hover transition-colors cursor-pointer"
          >
            <Copy size={15} />
          </button>
        </Tooltip>
      )}

      {/* Delete */}
      <Tooltip content="Eliminar (Supr)" side="top">
        <button
          type="button"
          onClick={onDeleteSelected}
          className="p-1.5 rounded-xl hover:bg-red-500/20 text-red-400 transition-colors cursor-pointer"
        >
          <Trash2 size={16} />
        </button>
      </Tooltip>
    </div>
  );
}
