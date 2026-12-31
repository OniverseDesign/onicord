import React, {
  useEffect,
  useRef,
  useState,
  useCallback,
  useMemo,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { Lock } from "lucide-react";
import WhiteboardElement, { ShapeSvg } from "./WhiteboardElement";
import WhiteboardToolbar from "./WhiteboardToolbar";
import WhiteboardContextBar from "./WhiteboardContextBar";
import {
  WB_PEN_COLORS,
  WB_STAMPS,
  createWbId,
  screenToWorld,
  worldToScreen,
  distToSegment,
  getUserColorTheme,
} from "./whiteboardConstants";
import { ANCHOR_SIDES, getAnchorPos } from "./whiteboardGeometry";
import { buildSmartConnectorPath, buildSmartConnectorGeometry } from "./connectorRouting";
import {
  sanitizeWhiteboardHtml,
  toggleRichTextBullets,
  applyInlineSpanFormat,
  toggleSelectionBulletsInEditor,
} from "./whiteboardRichText";
import { useWhiteboardSync } from "./useWhiteboardSync";
import { useWhiteboardShortcuts } from "./useWhiteboardShortcuts";
import { renderStrokesCanvas, renderCursorsCanvas } from "./whiteboardStageHelpers";
import { normalizeKeybindings } from "../../lib/defaultKeybindings";
import { cn } from "../../lib/cn";

type WbPoint = { x?: number; y?: number; rx?: number; ry?: number };

interface WbElementStyle {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  strokeStyle?: string;
  isHighlighter?: boolean;
  shapeKind?: string;
  connectorKind?: string;
  borderRadius?: number;
  fontSize?: number;
  fontSizeToken?: string;
  fontWeight?: number;
  fontStyle?: string;
  textDecoration?: string;
  textAlign?: string;
  [key: string]: unknown;
}

interface WbElement {
  id: string;
  type?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  fromId?: string;
  fromSide?: string;
  toId?: string;
  toSide?: string;
  points?: WbPoint[];
  text?: string;
  richText?: string;
  cells?: string[][];
  rows?: number;
  cols?: number;
  style?: WbElementStyle;
  zIndex?: number;
  locked?: boolean;
  deleted?: boolean;
  groupId?: string | null;
  rotation?: number;
  updatedAt?: number;
  updatedBy?: string | null;
  [key: string]: unknown;
}

interface WbDragOrigItem {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface WbInteraction {
  mode: string;
  startX?: number;
  startY?: number;
  origPan?: { x: number; y: number };
  startWorld?: { x: number; y: number };
  additive?: boolean;
  initialIds?: string[];
  origItems?: WbDragOrigItem[];
  id?: string;
  dir?: string;
  origX?: number;
  origY?: number;
  origW?: number;
  origH?: number;
  origRadius?: number;
  cx?: number;
  cy?: number;
  startAngle?: number;
  origRotation?: number;
  kind?: string;
  fromId?: string | null;
  fromSide?: string | null;
}

interface WhiteboardStageProps {
  server?: { id?: string; roomCode?: string; [key: string]: unknown } | null;
  channel?: { id?: string; name?: string; [key: string]: unknown } | null;
  profile?: {
    id?: string;
    nickname?: string;
    username?: string;
    keybindings?: unknown[];
    general?: { autoDownloadFiles?: boolean; [key: string]: unknown };
    [key: string]: unknown;
  } | null;
  canEdit?: boolean;
  onFlameInteraction?: () => void;
}

type WbStickerSelection = { id?: string; name?: unknown; ext?: string } | null;
type WbDraftConnector = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: string;
  toId?: string | null;
  toSide?: string | null;
} | null;
type WbDraftShape = {
  x: number;
  y: number;
  w: number;
  h: number;
  isSection: boolean;
  isText: boolean;
} | null;

type ActiveEditorElement =
  | HTMLDivElement
  | HTMLTextAreaElement
  | null;

export default function WhiteboardStage({
  server,
  channel,
  profile,
  canEdit = true,
  onFlameInteraction,
}: WhiteboardStageProps) {
  const { t } = useTranslation();
  const roomCode = server?.roomCode || server?.id || "local";
  const channelId = channel?.id || "default-board";
  const myId = profile?.id || "self";
  const myName = profile?.nickname || profile?.username || "User";
  const userTheme = useMemo(() => getUserColorTheme(myId), [myId]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const strokesCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cursorsCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  // Camera
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState<number>(1);
  const panRef = useRef(pan);
  const zoomRef = useRef(zoom);
  panRef.current = pan;
  zoomRef.current = zoom;

  // Tool state
  const [activeTool, setActiveTool] = useState<string>(canEdit ? "select" : "hand");
  const [penColor, setPenColor] = useState<string>(userTheme.fill || WB_PEN_COLORS[1]);
  const [penWidth, setPenWidth] = useState<number>(4);
  const [isHighlighter, setIsHighlighter] = useState<boolean>(false);
  const [activeColor, setActiveColor] = useState(userTheme);
  const [activeShapeKind, setActiveShapeKind] = useState<string>("rect");
  const [activeConnectorKind, setActiveConnectorKind] = useState<string>("arrow");
  const [activeStamp, setActiveStamp] = useState<string>(WB_STAMPS[0]);
  const [activeSticker, setActiveSticker] = useState<WbStickerSelection>(null);
  const [openMenu, setOpenMenu] = useState<string | null>(null);

  // Selection & inline editing
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [snapGuides, setSnapGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const [contextColorOpen, setContextColorOpen] = useState<boolean>(false);
  const [contextShapeOpen, setContextShapeOpen] = useState<boolean>(false);
  const [contextAlignOpen, setContextAlignOpen] = useState<boolean>(false);
  const [contextSizeOpen, setContextSizeOpen] = useState<boolean>(false);
  const [contextWeightOpen, setContextWeightOpen] = useState<boolean>(false);
  const [contextTextAlignOpen, setContextTextAlignOpen] = useState<boolean>(false);
  const activeEditorRef = useRef<HTMLDivElement | null>(null);
  const connectorLabelInputRef = useRef<HTMLInputElement | null>(null);
  const [connectorLabelDraft, setConnectorLabelDraft] = useState<string>("");
  const savedRangeRef = useRef<Range | null>(null);
  const [activeInlineFormats, setActiveInlineFormats] = useState<{
    bold: boolean;
    italic: boolean;
    strike: boolean;
    bullet: boolean;
    hasSelection: boolean;
    inlineSizeToken: string | null;
    inlineWeight: number | null;
  }>({
    bold: false,
    italic: false,
    strike: false,
    bullet: false,
    hasSelection: false,
    inlineSizeToken: null,
    inlineWeight: null,
  });

  // Interaction refs
  const spacePressed = useRef<boolean>(false);
  const interactionRef = useRef<WbInteraction | null>(null);
  const currentStrokeRef = useRef<WbElement | null>(null);
  const [draftConnector, setDraftConnector] = useState<WbDraftConnector>(null);
  const [draftShape, setDraftShape] = useState<WbDraftShape>(null);
  const lastCursorSentAt = useRef<number>(0);
  const lastElementSyncAt = useRef<number>(0);

  const resetBoardUi = useCallback(() => {
    setSelectedIds([]);
    setEditingId(null);
    setPan({ x: 0, y: 0 });
    setZoom(1);
  }, []);

  const {
    elementsMap,
    setElementsMap,
    elementsMapRef,
    undoStack,
    redoStack,
    remoteCursors,
    remoteEditing,
    remoteInProgressStrokes,
    emitWbEvent,
    saveToStorage,
    upsertElement,
    upsertBatch,
    deleteElementsByIds,
    handleUndo,
    handleRedo,
    clearBoard,
  } = useWhiteboardSync({
    roomCode,
    channelId,
    myId,
    myName,
    onBoardResetUi: resetBoardUi,
    onFlameInteraction,
  });

  // Broadcast active editing indicator so peers avoid editing the same box
  useEffect(() => {
    emitWbEvent({ type: "editing-element", elementId: editingId || null });
  }, [editingId, emitWbEvent]);

  const startEditConnectorLabel = useCallback(
    (connectorId: string) => {
      if (!canEdit || !connectorId) return;
      const conn = elementsMapRef.current.get(connectorId) as WbElement | undefined;
      if (!conn || conn.deleted || conn.type !== "connector" || conn.locked) return;
      setSelectedIds([connectorId]);
      setConnectorLabelDraft(conn.text || "");
      setEditingId(connectorId);
      requestAnimationFrame(() => {
        connectorLabelInputRef.current?.focus();
        connectorLabelInputRef.current?.select?.();
      });
    },
    [canEdit, elementsMapRef]
  );

  const commitConnectorLabel = useCallback(
    (connectorId: string, rawValue: string) => {
      const conn = elementsMapRef.current.get(connectorId) as WbElement | undefined;
      setEditingId((curr) => (curr === connectorId ? null : curr));
      if (!conn || conn.deleted || conn.type !== "connector" || conn.locked) return;
      const cleaned = String(rawValue || "").trim().slice(0, 120);
      if (cleaned === String(conn.text || "")) return;
      upsertElement({ ...conn, text: cleaned } as never, { recordUndo: true, broadcast: true });
    },
    [elementsMapRef, upsertElement]
  );

  const refreshInlineFormats = useCallback(() => {
    const editor = activeEditorRef.current;
    if (!editingId || !editor) {
      savedRangeRef.current = null;
      setActiveInlineFormats({
        bold: false,
        italic: false,
        strike: false,
        bullet: false,
        hasSelection: false,
        inlineSizeToken: null,
        inlineWeight: null,
      });
      return;
    }
    const sel = window.getSelection();
    const inside =
      sel &&
      sel.rangeCount > 0 &&
      editor.contains(sel.anchorNode) &&
      editor.contains(sel.focusNode);
    if (!inside) return;

    const range = sel.getRangeAt(0);
    savedRangeRef.current = range.cloneRange();
    const anchorEl =
      sel.anchorNode?.nodeType === 1
        ? (sel.anchorNode as Element)
        : sel.anchorNode?.parentElement;
    const inlineSizeToken = anchorEl?.closest?.("span[data-fs]")?.getAttribute("data-fs") || null;
    const inlineWeightRaw = anchorEl?.closest?.("span[data-fw]")?.getAttribute("data-fw") || null;

    setActiveInlineFormats({
      bold: Boolean(document.queryCommandState?.("bold")),
      italic: Boolean(document.queryCommandState?.("italic")),
      strike: Boolean(document.queryCommandState?.("strikeThrough")),
      bullet: Boolean(document.queryCommandState?.("insertUnorderedList")),
      hasSelection: !sel.isCollapsed,
      inlineSizeToken,
      inlineWeight: inlineWeightRaw ? Number(inlineWeightRaw) : null,
    });
  }, [editingId]);

  useEffect(() => {
    if (!editingId) {
      refreshInlineFormats();
      return;
    }
    document.addEventListener("selectionchange", refreshInlineFormats);
    return () => document.removeEventListener("selectionchange", refreshInlineFormats);
  }, [editingId, refreshInlineFormats]);

  // Observe container size
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        setCanvasSize({ w: Math.floor(width), h: Math.floor(height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedElements = useMemo(
    () =>
      selectedIds
        .map((id) => elementsMap.get(id) as WbElement | undefined)
        .filter((el): el is WbElement => Boolean(el && !el.deleted)),
    [selectedIds, elementsMap]
  );
  const selectedElement = selectedElements.length === 1 ? selectedElements[0] : null;

  const deleteSelectedElements = useCallback(() => {
    if (!canEdit || selectedIds.length === 0) return;
    const remainingLocked = selectedIds.filter((id) => elementsMapRef.current.get(id)?.locked);
    deleteElementsByIds(selectedIds);
    setSelectedIds(remainingLocked);
  }, [canEdit, selectedIds, deleteElementsByIds, elementsMapRef]);

  const groupSelectedElements = useCallback(() => {
    if (!canEdit || selectedIds.length < 2) return;
    const gid = createWbId();
    const batch: WbElement[] = [];
    selectedIds.forEach((id) => {
      const el = elementsMapRef.current.get(id) as WbElement | undefined;
      if (el && !el.deleted) batch.push({ ...el, groupId: gid });
    });
    upsertBatch(batch as never);
  }, [canEdit, selectedIds, upsertBatch, elementsMapRef]);

  const ungroupSelectedElements = useCallback(() => {
    if (!canEdit || selectedIds.length === 0) return;
    const gids = new Set<string>();
    selectedIds.forEach((id) => {
      const el = elementsMapRef.current.get(id) as WbElement | undefined;
      if (el?.groupId) gids.add(el.groupId);
    });
    if (gids.size === 0) return;
    const batch: WbElement[] = [];
    elementsMapRef.current.forEach((rawEl) => {
      const el = rawEl as WbElement;
      if (el && !el.deleted && el.groupId && gids.has(el.groupId)) {
        batch.push({ ...el, groupId: null });
      }
    });
    upsertBatch(batch as never);
  }, [canEdit, selectedIds, upsertBatch, elementsMapRef]);

  const bringToFrontSelected = useCallback(() => {
    if (!canEdit || selectedIds.length === 0) return;
    let maxZ = 10;
    elementsMapRef.current.forEach((rawEl) => {
      const el = rawEl as WbElement;
      if (el && !el.deleted && el.type !== "stroke" && el.type !== "connector") {
        maxZ = Math.max(maxZ, el.zIndex ?? (el.type === "section" ? 1 : 10));
      }
    });
    const batch: WbElement[] = [];
    selectedIds.forEach((id, idx) => {
      const el = elementsMapRef.current.get(id) as WbElement | undefined;
      if (el && !el.deleted && el.type !== "connector") {
        batch.push({ ...el, zIndex: maxZ + 1 + idx });
      }
    });
    upsertBatch(batch as never);
  }, [canEdit, selectedIds, upsertBatch, elementsMapRef]);

  const sendToBackSelected = useCallback(() => {
    if (!canEdit || selectedIds.length === 0) return;
    let minZ = 10;
    elementsMapRef.current.forEach((rawEl) => {
      const el = rawEl as WbElement;
      if (el && !el.deleted && el.type !== "stroke" && el.type !== "connector") {
        minZ = Math.min(minZ, el.zIndex ?? (el.type === "section" ? 1 : 10));
      }
    });
    const targetZ = Math.max(1, minZ - 1);
    const batch: WbElement[] = [];
    selectedIds.forEach((id) => {
      const el = elementsMapRef.current.get(id) as WbElement | undefined;
      if (el && !el.deleted && el.type !== "connector") {
        batch.push({ ...el, zIndex: targetZ });
      }
    });
    upsertBatch(batch as never);
  }, [canEdit, selectedIds, upsertBatch, elementsMapRef]);

  const toggleLockSelected = useCallback(() => {
    if (!canEdit || selectedIds.length === 0) return;
    const anyUnlocked = selectedIds.some((id) => {
      const el = elementsMapRef.current.get(id) as WbElement | undefined;
      return el && !el.deleted && !el.locked;
    });
    const batch: WbElement[] = [];
    selectedIds.forEach((id) => {
      const el = elementsMapRef.current.get(id) as WbElement | undefined;
      if (el && !el.deleted && el.type !== "connector") {
        batch.push({ ...el, locked: anyUnlocked });
      }
    });
    upsertBatch(batch as never);
  }, [canEdit, selectedIds, upsertBatch, elementsMapRef]);

  const wbKeybindings = useMemo(
    () => normalizeKeybindings(profile?.keybindings as never),
    [profile?.keybindings]
  );

  const getShortcutLabel = useCallback(
    (action: string, fallback: string) => {
      const found = wbKeybindings.find((kb) => kb.action === action);
      return found?.shortcut || fallback;
    },
    [wbKeybindings]
  );

  useWhiteboardShortcuts({
    canEdit,
    editingId,
    setEditingId,
    selectedIds,
    setSelectedIds,
    elementsMapRef,
    wbKeybindings,
    spacePressed,
    setActiveTool,
    setOpenMenu,
    setContextColorOpen,
    setContextShapeOpen,
    setContextAlignOpen,
    handleUndo,
    handleRedo,
    deleteSelectedElements,
    groupSelectedElements,
    ungroupSelectedElements,
    bringToFrontSelected,
    sendToBackSelected,
    toggleLockSelected,
    upsertBatch,
  });

  const visibleElements = useMemo(() => {
    const list: WbElement[] = [];
    elementsMap.forEach((rawEl) => {
      const el = rawEl as WbElement;
      if (!el.deleted) list.push(el);
    });
    return list;
  }, [elementsMap]);

  const strokes = useMemo(
    () => visibleElements.filter((el) => el.type === "stroke"),
    [visibleElements]
  );
  const connectors = useMemo(
    () => visibleElements.filter((el) => el.type === "connector"),
    [visibleElements]
  );

  // Canvas 1: Vector strokes only (never redrawn on remote cursor movement)
  const drawStrokesCanvas = useCallback(() => {
    renderStrokesCanvas({
      canvas: strokesCanvasRef.current,
      canvasSize,
      pan,
      zoom,
      strokes,
      currentStroke: currentStrokeRef.current,
      remoteStrokes: Array.from(remoteInProgressStrokes.current.values()),
    });
  }, [canvasSize, pan, zoom, strokes, remoteInProgressStrokes]);

  useEffect(() => {
    drawStrokesCanvas();
  }, [drawStrokesCanvas]);

  // Canvas 2: Remote cursors only (lightweight 30fps updates)
  const drawCursorsCanvas = useCallback(() => {
    renderCursorsCanvas({
      canvas: cursorsCanvasRef.current,
      canvasSize,
      pan,
      zoom,
      remoteCursors,
    });
  }, [canvasSize, pan, zoom, remoteCursors]);

  useEffect(() => {
    drawCursorsCanvas();
  }, [drawCursorsCanvas]);

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    if (e.ctrlKey || e.metaKey || !e.shiftKey) {
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      const nextZoom = Math.min(4, Math.max(0.2, zoom * factor));
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const wx = (mx - pan.x) / zoom;
      const wy = (my - pan.y) / zoom;
      setZoom(nextZoom);
      setPan({ x: mx - wx * nextZoom, y: my - wy * nextZoom });
    } else {
      setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
    }
  };

  const eraseAtPoint = (wx: number, wy: number) => {
    const threshold = 14 / zoom;
    for (const st of strokes) {
      const w = st.w || 1;
      const h = st.h || 1;
      const pts = (st.points || []).map((p) => ({
        x: p.rx !== undefined ? (st.x || 0) + p.rx * w : (p.x ?? 0),
        y: p.ry !== undefined ? (st.y || 0) + p.ry * h : (p.y ?? 0),
      }));
      for (let i = 0; i < pts.length - 1; i++) {
        if (distToSegment(wx, wy, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y) <= threshold) {
          deleteElementsByIds([st.id]);
          return;
        }
      }
      if (pts.length === 1 && Math.hypot(wx - pts[0].x, wy - pts[0].y) <= threshold) {
        deleteElementsByIds([st.id]);
        return;
      }
    }
  };

  const handleStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    setOpenMenu(null);
    setContextColorOpen(false);
    setContextShapeOpen(false);
    setContextAlignOpen(false);
    setContextSizeOpen(false);
    setContextWeightOpen(false);
    setContextTextAlignOpen(false);
    if (editingId) handleFinishEdit();

    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;

    if (e.button === 1 || spacePressed.current || activeTool === "hand" || !canEdit) {
      interactionRef.current = {
        mode: "pan",
        startX: e.clientX,
        startY: e.clientY,
        origPan: { ...pan },
      };
      return;
    }

    if (e.button !== 0) return;
    const world = screenToWorld(e.clientX, e.clientY, rect, pan, zoom);

    if (activeTool === "select") {
      if (!e.shiftKey) setSelectedIds([]);
      interactionRef.current = {
        mode: "marquee",
        startWorld: world,
        additive: e.shiftKey,
        initialIds: e.shiftKey ? [...selectedIds] : [],
      };
      setMarqueeBox({ x: world.x, y: world.y, w: 0, h: 0 });
      return;
    }

    if (activeTool === "pen") {
      const newStroke = {
        id: createWbId(),
        type: "stroke",
        points: [world],
        style: { stroke: penColor, strokeWidth: penWidth, isHighlighter },
      };
      currentStrokeRef.current = newStroke;
      interactionRef.current = { mode: "draw" };
      drawStrokesCanvas();
      return;
    }

    if (activeTool === "eraser") {
      interactionRef.current = { mode: "erase" };
      eraseAtPoint(world.x, world.y);
      return;
    }

    if (activeTool === "sticky") {
      e.preventDefault();
      const sticky = upsertElement({
        id: createWbId(),
        type: "sticky",
        x: world.x - 90,
        y: world.y - 90,
        w: 180,
        h: 180,
        text: "",
        authorName: myName,
        style: { fill: activeColor.fill, stroke: activeColor.stroke },
      });
      setSelectedIds([sticky.id]);
      setEditingId(sticky.id);
      return;
    }

    if (activeTool === "text" || activeTool === "shape" || activeTool === "section") {
      e.preventDefault();
      interactionRef.current = {
        mode: "create-shape",
        startWorld: world,
        kind:
          activeTool === "section"
            ? "section"
            : activeTool === "text"
              ? "text"
              : activeShapeKind,
      };
      setDraftShape({
        x: world.x,
        y: world.y,
        w: 2,
        h: 2,
        isSection: activeTool === "section",
        isText: activeTool === "text",
      });
      return;
    }

    if (activeTool === "stamp") {
      const stamp = upsertElement({
        id: createWbId(),
        type: "stamp",
        x: world.x - 24,
        y: world.y - 24,
        w: 48,
        h: 48,
        text: activeStamp,
      });
      setSelectedIds([stamp.id]);
      return;
    }

    if (activeTool === "sticker" && activeSticker) {
      const stkEl = upsertElement({
        id: createWbId(),
        type: "sticker",
        x: world.x - 60,
        y: world.y - 60,
        w: 120,
        h: 120,
        stickerId: activeSticker.id,
        stickerName: activeSticker.name,
        ext: activeSticker.ext,
      });
      setSelectedIds([stkEl.id]);
      return;
    }

    if (activeTool === "table") {
      const table = upsertElement({
        id: createWbId(),
        type: "table",
        x: world.x - 180,
        y: world.y - 75,
        w: 360,
        h: 150,
        rows: 3,
        cols: 3,
        cells: [
          ["Columna 1", "Columna 2", "Columna 3"],
          ["", "", ""],
          ["", "", ""],
        ],
      });
      setSelectedIds([table.id]);
      setActiveTool("select");
      return;
    }

    if (activeTool === "connector") {
      interactionRef.current = { mode: "create-connector", startWorld: world };
      setDraftConnector({
        x1: world.x,
        y1: world.y,
        x2: world.x,
        y2: world.y,
        kind: activeConnectorKind,
      });
    }
  };

  const handleStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const world = screenToWorld(e.clientX, e.clientY, rect, pan, zoom);

    const now = Date.now();
    if (now - lastCursorSentAt.current > 35) {
      lastCursorSentAt.current = now;
      emitWbEvent({ type: "cursor", x: world.x, y: world.y, color: userTheme.fill });
    }

    const emitLiveBatchSync = (items: WbElement[]) => {
      if (!items || items.length === 0) return;
      const t = Date.now();
      if (t - lastElementSyncAt.current > 35) {
        lastElementSyncAt.current = t;
        const payloadItems = items.map((it) => ({
          ...it,
          updatedAt: t,
          updatedBy: myId,
        }));
        if (payloadItems.length === 1) {
          emitWbEvent({ type: "op:upsert", element: payloadItems[0] });
        } else {
          emitWbEvent({ type: "op:batch-upsert", elements: payloadItems });
        }
      }
    };

    const inter = interactionRef.current;
    if (!inter) return;

    if (inter.mode === "pan") {
      setPan({
        x: (inter.origPan?.x ?? 0) + (e.clientX - (inter.startX ?? 0)),
        y: (inter.origPan?.y ?? 0) + (e.clientY - (inter.startY ?? 0)),
      });
    } else if (inter.mode === "draw" && currentStrokeRef.current) {
      currentStrokeRef.current.points?.push(world);
      drawStrokesCanvas();
      emitWbEvent({ type: "stroke-progress", stroke: currentStrokeRef.current });
    } else if (inter.mode === "erase") {
      eraseAtPoint(world.x, world.y);
    } else if (inter.mode === "marquee") {
      const sw = inter.startWorld ?? world;
      setMarqueeBox({
        x: Math.min(sw.x, world.x),
        y: Math.min(sw.y, world.y),
        w: Math.abs(world.x - sw.x),
        h: Math.abs(world.y - sw.y),
      });
    } else if (inter.mode === "drag") {
      let dx = (e.clientX - (inter.startX ?? 0)) / zoom;
      let dy = (e.clientY - (inter.startY ?? 0)) / zoom;

      let guideX = null;
      let guideY = null;
      const movableOrig = (inter.origItems || []).filter((it) => it.w > 0 || it.h > 0);
      if (!e.altKey && movableOrig.length > 0) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const it of movableOrig) {
          minX = Math.min(minX, it.x + dx);
          maxX = Math.max(maxX, it.x + dx + it.w);
          minY = Math.min(minY, it.y + dy);
          maxY = Math.max(maxY, it.y + dy + it.h);
        }
        const dragXs = [minX, (minX + maxX) / 2, maxX];
        const dragYs = [minY, (minY + maxY) / 2, maxY];
        const draggedIds = new Set((inter.origItems || []).map((it) => it.id));
        const snapThresh = 6 / zoom;
        let bestDx = Infinity;
        let bestDy = Infinity;

        elementsMapRef.current.forEach((other) => {
          if (
            !other ||
            other.deleted ||
            draggedIds.has(other.id) ||
            other.type === "connector" ||
            other.type === "stroke"
          ) {
            return;
          }
          const ox1 = other.x || 0;
          const ox2 = ox1 + (other.w || 0);
          const oxC = (ox1 + ox2) / 2;
          const oy1 = other.y || 0;
          const oy2 = oy1 + (other.h || 0);
          const oyC = (oy1 + oy2) / 2;

          for (const tx of [ox1, oxC, ox2]) {
            for (const sx of dragXs) {
              const diff = tx - sx;
              if (Math.abs(diff) < snapThresh && Math.abs(diff) < Math.abs(bestDx)) {
                bestDx = diff;
                guideX = tx;
              }
            }
          }
          for (const ty of [oy1, oyC, oy2]) {
            for (const sy of dragYs) {
              const diff = ty - sy;
              if (Math.abs(diff) < snapThresh && Math.abs(diff) < Math.abs(bestDy)) {
                bestDy = diff;
                guideY = ty;
              }
            }
          }
        });

        if (guideX !== null) dx += bestDx;
        else {
          const snappedMinX = Math.round(minX / 24) * 24;
          if (Math.abs(snappedMinX - minX) < 8 / zoom) dx += snappedMinX - minX;
        }
        if (guideY !== null) dy += bestDy;
        else {
          const snappedMinY = Math.round(minY / 24) * 24;
          if (Math.abs(snappedMinY - minY) < 8 / zoom) dy += snappedMinY - minY;
        }
      }
      setSnapGuides({ x: guideX, y: guideY });

      const updatedItems: WbElement[] = [];
      setElementsMap((prev) => {
        const next = new Map(prev);
        for (const item of inter.origItems || []) {
          const cur = next.get(item.id) as WbElement | undefined;
          if (!cur) continue;
          const updatedEl: WbElement =
            cur.type === "connector" && !cur.fromId && !cur.toId
              ? {
                  ...cur,
                  x1: item.x1 + dx,
                  y1: item.y1 + dy,
                  x2: item.x2 + dx,
                  y2: item.y2 + dy,
                }
              : { ...cur, x: item.x + dx, y: item.y + dy };
          next.set(item.id, updatedEl as never);
          updatedItems.push(updatedEl);
        }
        return next;
      });
      emitLiveBatchSync(updatedItems);
    } else if (inter.mode === "resize") {
      const dx = (e.clientX - (inter.startX ?? 0)) / zoom;
      const dy = (e.clientY - (inter.startY ?? 0)) / zoom;
      const cur = inter.id ? (elementsMapRef.current.get(inter.id) as WbElement | undefined) : undefined;
      if (cur && inter.id) {
        let x = inter.origX ?? 0;
        let y = inter.origY ?? 0;
        let w = inter.origW ?? 0;
        let h = inter.origH ?? 0;
        const dir = inter.dir ?? "";
        if (dir.includes("e")) w = Math.max(40, w + dx);
        if (dir.includes("s")) h = Math.max(40, h + dy);
        if (dir.includes("w")) {
          const nw = Math.max(40, w - dx);
          x += w - nw;
          w = nw;
        }
        if (dir.includes("n")) {
          const nh = Math.max(40, h - dy);
          y += h - nh;
          h = nh;
        }
        if (e.shiftKey && (inter.origW ?? 0) > 0 && (inter.origH ?? 0) > 0) {
          const ratio = (inter.origW ?? 1) / (inter.origH ?? 1);
          if (Math.abs(dx) >= Math.abs(dy * ratio)) {
            h = Math.max(40, w / ratio);
            if (dir.includes("n")) y = (inter.origY ?? 0) + (inter.origH ?? 0) - h;
          } else {
            w = Math.max(40, h * ratio);
            if (dir.includes("w")) x = (inter.origX ?? 0) + (inter.origW ?? 0) - w;
          }
        }
        const updatedEl = { ...cur, x, y, w, h };
        setElementsMap((prev) => {
          const next = new Map(prev);
          next.set(inter.id!, updatedEl as never);
          return next;
        });
        emitLiveBatchSync([updatedEl]);
      }
    } else if (inter.mode === "radius") {
      const dx = (e.clientX - (inter.startX ?? 0)) / zoom;
      const dy = (e.clientY - (inter.startY ?? 0)) / zoom;
      const delta = (dx + dy) * 0.6;
      const targetId = inter.id;
      const cur = targetId ? (elementsMapRef.current.get(targetId) as WbElement | undefined) : undefined;
      if (cur && targetId) {
        const maxR = Math.min(cur.w || 0, cur.h || 0) / 2;
        const nextRadius = Math.max(0, Math.min(maxR, Math.round((inter.origRadius ?? 0) + delta)));
        const updatedEl: WbElement = { ...cur, style: { ...cur.style, borderRadius: nextRadius } };
        setElementsMap((prev) => {
          const next = new Map(prev);
          next.set(targetId, updatedEl as never);
          return next;
        });
        emitLiveBatchSync([updatedEl]);
      }
    } else if (inter.mode === "rotate") {
      const angle = (Math.atan2(world.y - (inter.cy ?? 0), world.x - (inter.cx ?? 0)) * 180) / Math.PI;
      let nextRot = (inter.origRotation ?? 0) + (angle - (inter.startAngle ?? 0));
      if (e.shiftKey) nextRot = Math.round(nextRot / 45) * 45;
      const targetId = inter.id;
      const cur = targetId ? (elementsMapRef.current.get(targetId) as WbElement | undefined) : undefined;
      if (cur && targetId) {
        const updatedEl: WbElement = { ...cur, rotation: Math.round(nextRot) };
        setElementsMap((prev) => {
          const next = new Map(prev);
          next.set(targetId, updatedEl as never);
          return next;
        });
        emitLiveBatchSync([updatedEl]);
      }
    } else if (inter.mode === "create-shape") {
      const sw = inter.startWorld ?? world;
      const rawDx = world.x - sw.x;
      const rawDy = world.y - sw.y;
      let w = Math.abs(rawDx);
      let h = Math.abs(rawDy);
      if (e.shiftKey) {
        const side = Math.max(w, h);
        w = side;
        h = side;
      }
      setDraftShape({
        x: rawDx < 0 ? sw.x - w : sw.x,
        y: rawDy < 0 ? sw.y - h : sw.y,
        w,
        h,
        isSection: inter.kind === "section",
        isText: inter.kind === "text",
      });
    } else if (inter.mode === "create-connector") {
      const snapThreshold = 22 / zoom;
      let snapped: { toId: string; toSide: string; x: number; y: number } | null = null;
      let bestDist = snapThreshold;
      elementsMapRef.current.forEach((cand) => {
        if (
          !cand ||
          cand.deleted ||
          cand.id === inter.fromId ||
          (cand.type !== "shape" &&
            cand.type !== "sticky" &&
            cand.type !== "section" &&
            cand.type !== "image" &&
            cand.type !== "table")
        ) {
          return;
        }
        for (const side of ANCHOR_SIDES) {
          const pos = getAnchorPos(cand, side);
          const d = Math.hypot(world.x - pos.x, world.y - pos.y);
          if (d < bestDist) {
            bestDist = d;
            snapped = { toId: cand.id, toSide: side, x: pos.x, y: pos.y };
          }
        }
      });
      setDraftConnector((prev) =>
        prev
          ? {
              ...prev,
              x2: snapped ? snapped.x : world.x,
              y2: snapped ? snapped.y : world.y,
              toId: snapped ? snapped.toId : null,
              toSide: snapped ? snapped.toSide : null,
            }
          : null
      );
    }
  };

  const handleStagePointerUp = () => {
    setSnapGuides({ x: null, y: null });
    const inter = interactionRef.current;
    interactionRef.current = null;
    if (!inter) return;

    if (inter.mode === "marquee") {
      const mb = marqueeBox;
      setMarqueeBox(null);
      if (mb && (mb.w >= 4 || mb.h >= 4)) {
        const hitIds = new Set(inter.initialIds || []);
        elementsMapRef.current.forEach((rawEl) => {
          const el = rawEl as WbElement;
          if (!el || el.deleted) return;
          if (el.type === "stroke" && el.w === undefined) return;
          let ex1: number, ey1: number, ex2: number, ey2: number;
          if (el.type === "connector") {
            const fromEl = el.fromId ? elementsMapRef.current.get(el.fromId) : null;
            const toEl = el.toId ? elementsMapRef.current.get(el.toId) : null;
            const p1 = fromEl && !fromEl.deleted && el.fromSide ? getAnchorPos(fromEl, el.fromSide) : { x: el.x1 ?? 0, y: el.y1 ?? 0 };
            const p2 = toEl && !toEl.deleted && el.toSide ? getAnchorPos(toEl, el.toSide) : { x: el.x2 ?? 0, y: el.y2 ?? 0 };
            ex1 = Math.min(p1.x, p2.x);
            ey1 = Math.min(p1.y, p2.y);
            ex2 = Math.max(p1.x, p2.x);
            ey2 = Math.max(p1.y, p2.y);
          } else {
            ex1 = el.x || 0;
            ey1 = el.y || 0;
            ex2 = ex1 + (el.w || 0);
            ey2 = ey1 + (el.h || 0);
          }
          if (ex1 <= mb.x + mb.w && ex2 >= mb.x && ey1 <= mb.y + mb.h && ey2 >= mb.y) {
            hitIds.add(el.id);
          }
        });
        setSelectedIds(Array.from(hitIds));
      } else if (!inter.additive) {
        setSelectedIds([]);
      }
      return;
    }

    if (inter.mode === "draw" && currentStrokeRef.current) {
      const finished = currentStrokeRef.current;
      currentStrokeRef.current = null;
      const pts = finished.points || [];
      if (pts.length > 0) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of pts) {
          const px = p.x ?? 0;
          const py = p.y ?? 0;
          minX = Math.min(minX, px);
          minY = Math.min(minY, py);
          maxX = Math.max(maxX, px);
          maxY = Math.max(maxY, py);
        }
        const w = Math.max(16, maxX - minX);
        const h = Math.max(16, maxY - minY);
        const normPts = pts.map((p) => ({
          rx: ((p.x ?? 0) - minX) / w,
          ry: ((p.y ?? 0) - minY) / h,
        }));
        upsertElement({
          ...finished,
          x: minX,
          y: minY,
          w,
          h,
          points: normPts,
        } as never);
      }
    } else if (inter.mode === "drag") {
      const finalItems = (inter.origItems || [])
        .map((it) => elementsMapRef.current.get(it.id))
        .filter((el): el is NonNullable<typeof el> => Boolean(el));
      upsertBatch(finalItems, { recordUndo: true, broadcast: true });
    } else if (inter.mode === "resize" || inter.mode === "radius" || inter.mode === "rotate") {
      const el = inter.id ? elementsMapRef.current.get(inter.id) : undefined;
      if (el) upsertElement(el, { recordUndo: true, broadcast: true });
    } else if (inter.mode === "create-shape") {
      const ds = draftShape;
      setDraftShape(null);
      const isTooSmall = !ds || (ds.w < 12 && ds.h < 12);
      const isText = inter.kind === "text";
      const isSection = inter.kind === "section";
      const sw = inter.startWorld ?? { x: 0, y: 0 };
      const finalEl = upsertElement({
        id: createWbId(),
        type: isSection ? "section" : isText ? "text" : "shape",
        x: isTooSmall ? (isText ? sw.x - 10 : sw.x - 75) : ds.x,
        y: isTooSmall ? (isText ? sw.y - 16 : sw.y - 75) : ds.y,
        w: isTooSmall ? (isSection ? 360 : isText ? 220 : 150) : Math.max(40, ds.w),
        h: isTooSmall ? (isSection ? 240 : isText ? 48 : 150) : Math.max(36, ds.h),
        text: isSection ? "Sección" : "",
        style: isText
          ? { fontSize: 18 }
          : {
              fill: activeColor.fill,
              stroke: activeColor.stroke,
              strokeWidth: 2,
              strokeStyle: "solid",
              shapeKind: inter.kind,
              borderRadius: 0,
            },
      });
      setSelectedIds([finalEl.id]);
      if (isText) setEditingId(finalEl.id);
    } else if (inter.mode === "create-connector") {
      const dc = draftConnector;
      setDraftConnector(null);
      if (dc && Math.hypot(dc.x2 - dc.x1, dc.y2 - dc.y1) > 10) {
        const conn = upsertElement({
          id: createWbId(),
          type: "connector",
          x1: dc.x1,
          y1: dc.y1,
          x2: dc.x2,
          y2: dc.y2,
          fromId: inter.fromId || undefined,
          fromSide: inter.fromSide || undefined,
          toId: dc.toId || undefined,
          toSide: dc.toSide || undefined,
          style: { stroke: "#A1A1AA", strokeWidth: 2.5, connectorKind: dc.kind },
        });
        setSelectedIds([conn.id]);
      }
      if (inter.fromId) setActiveTool("select");
    }
  };

  const handleElementPointerDown = (e: ReactPointerEvent<HTMLElement>, el: WbElement) => {
    e.stopPropagation();
    if (activeTool === "eraser" && canEdit) {
      deleteElementsByIds([el.id]);
      return;
    }
    if (
      activeTool !== "select" &&
      activeTool !== "sticky" &&
      activeTool !== "text" &&
      activeTool !== "stamp" &&
      activeTool !== "sticker" &&
      canEdit
    ) {
      return;
    }
    if (editingId && editingId !== el.id) handleFinishEdit();
    if (
      activeTool === "text" &&
      canEdit &&
      !el.locked &&
      (el.type === "shape" || el.type === "sticky" || el.type === "text" || el.type === "section")
    ) {
      e.preventDefault();
      setSelectedIds([el.id]);
      setEditingId(el.id);
      return;
    }

    const getGroupMembers = (targetEl: WbElement): string[] => {
      if (!targetEl.groupId) return [targetEl.id];
      const members: string[] = [];
      elementsMapRef.current.forEach((cand) => {
        if (cand && !cand.deleted && cand.groupId === targetEl.groupId) members.push(cand.id);
      });
      return members.length > 0 ? members : [targetEl.id];
    };

    let nextSelectedIds;
    if (e.shiftKey) {
      const groupMembers = getGroupMembers(el);
      const allIn = groupMembers.every((id) => selectedSet.has(id));
      nextSelectedIds = allIn
        ? selectedIds.filter((id) => !groupMembers.includes(id))
        : Array.from(new Set([...selectedIds, ...groupMembers]));
      setSelectedIds(nextSelectedIds);
    } else if (selectedSet.has(el.id)) {
      nextSelectedIds = selectedIds;
    } else {
      nextSelectedIds = getGroupMembers(el);
      setSelectedIds(nextSelectedIds);
    }

    if (!canEdit) return;
    const origItems: WbDragOrigItem[] = nextSelectedIds
      .map((id) => elementsMapRef.current.get(id) as WbElement | undefined)
      .filter((item): item is WbElement => Boolean(item && !item.deleted && !item.locked))
      .map((item) => ({
        id: item.id,
        x: item.x || 0,
        y: item.y || 0,
        w: item.w || 0,
        h: item.h || 0,
        x1: item.x1 || 0,
        y1: item.y1 || 0,
        x2: item.x2 || 0,
        y2: item.y2 || 0,
      }));
    interactionRef.current = {
      mode: "drag",
      origItems,
      startX: e.clientX,
      startY: e.clientY,
    };
  };

  const handleElementDoubleClick = (e: React.MouseEvent<HTMLElement>, el: WbElement) => {
    e.stopPropagation();
    if (!canEdit || el.locked) return;
    if (el.type === "sticky" || el.type === "shape" || el.type === "text" || el.type === "section") {
      setSelectedIds([el.id]);
      setEditingId(el.id);
    }
  };

  const handleResizeStart = (e: ReactPointerEvent<HTMLElement>, el: WbElement, dir: string) => {
    if (!canEdit || el.locked) return;
    interactionRef.current = {
      mode: "resize",
      id: el.id,
      dir,
      startX: e.clientX,
      startY: e.clientY,
      origX: el.x,
      origY: el.y,
      origW: el.w,
      origH: el.h,
    };
  };

  const handleRadiusStart = (e: ReactPointerEvent<HTMLElement>, el: WbElement) => {
    if (!canEdit || el.locked) return;
    interactionRef.current = {
      mode: "radius",
      id: el.id,
      startX: e.clientX,
      startY: e.clientY,
      origRadius: el.style?.borderRadius ?? 0,
    };
  };

  const handleRotateStart = (e: ReactPointerEvent<HTMLElement>, el: WbElement) => {
    if (!canEdit || el.locked) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const world = screenToWorld(e.clientX, e.clientY, rect, pan, zoom);
    const cx = (el.x || 0) + (el.w || 0) / 2;
    const cy = (el.y || 0) + (el.h || 0) / 2;
    interactionRef.current = {
      mode: "rotate",
      id: el.id,
      cx,
      cy,
      startAngle: (Math.atan2(world.y - cy, world.x - cx) * 180) / Math.PI,
      origRotation: el.rotation || 0,
    };
  };

  const handleConnectStart = (_e: ReactPointerEvent<HTMLElement>, el: WbElement, side: string) => {
    if (!canEdit || el.locked) return;
    const anchor = getAnchorPos(el, side);
    interactionRef.current = {
      mode: "create-connector",
      fromId: el.id,
      fromSide: side,
      startWorld: anchor,
    };
    setDraftConnector({
      x1: anchor.x,
      y1: anchor.y,
      x2: anchor.x,
      y2: anchor.y,
      kind: activeConnectorKind || "arrow",
    });
  };

  const handleElementTextChange = (id: string, newText: string) => {
    const current = elementsMapRef.current.get(id) as WbElement | undefined;
    if (!current || current.locked) return;
    const updatedEl = { ...current, text: newText, updatedAt: Date.now(), updatedBy: myId };
    setElementsMap((prev) => {
      const next = new Map(prev);
      next.set(id, updatedEl as never);
      saveToStorage(next);
      return next;
    });
    emitWbEvent({ type: "op:upsert", element: updatedEl });
  };

  const handleRichTextChange = (id: string, newText: string, newRichText: string) => {
    const current = elementsMapRef.current.get(id) as WbElement | undefined;
    if (!current || current.locked) return;
    const updatedEl = {
      ...current,
      text: newText,
      richText: newRichText,
      updatedAt: Date.now(),
      updatedBy: myId,
    };
    setElementsMap((prev) => {
      const next = new Map(prev);
      next.set(id, updatedEl as never);
      saveToStorage(next);
      return next;
    });
    emitWbEvent({ type: "op:upsert", element: updatedEl });
  };

  const syncActiveEditorHtml = useCallback(() => {
    const editor = activeEditorRef.current;
    if (!editingId || !editor) return;
    const cleanHtml = sanitizeWhiteboardHtml(editor.innerHTML);
    const plain = (editor.innerText || "").replace(/\r\n/g, "\n").replace(/\n$/, "");
    handleRichTextChange(editingId, plain, cleanHtml);
    refreshInlineFormats();
  }, [editingId, refreshInlineFormats]);

  const restoreSavedRangeIfNeeded = useCallback(() => {
    const editor = activeEditorRef.current;
    if (!editingId || !editor) return { hasInlineEditor: false, hasInlineRange: false };
    const sel = window.getSelection();
    const currentlyInside =
      sel &&
      sel.rangeCount > 0 &&
      editor.contains(sel.anchorNode) &&
      editor.contains(sel.focusNode);

    if (!currentlyInside && savedRangeRef.current) {
      const sr = savedRangeRef.current;
      if (editor.contains(sr.startContainer) && editor.contains(sr.endContainer)) {
        editor.focus();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(sr);
        }
      }
    }

    const activeSel = window.getSelection();
    const hasInlineEditor = Boolean(
      activeSel &&
        activeSel.rangeCount > 0 &&
        editor.contains(activeSel.anchorNode)
    );
    return {
      hasInlineEditor,
      hasInlineRange: hasInlineEditor && Boolean(activeSel && !activeSel.isCollapsed),
    };
  }, [editingId]);

  const handleApplyTextFormat = useCallback(
    (cmd: string, value?: unknown) => {
      const sizeVal = value as { id?: string; fontSize?: number } | undefined;
      const textItems = selectedElements.filter(
        (el) => !el.locked && (el.type === "text" || el.type === "sticky" || el.type === "shape")
      );
      if (textItems.length === 0) return;

      const { hasInlineEditor, hasInlineRange } = restoreSavedRangeIfNeeded();
      const editor = activeEditorRef.current;

      if (cmd === "size" && sizeVal && sizeVal.id) {
        if (hasInlineRange && applyInlineSpanFormat(editor, "data-fs", sizeVal.id)) {
          syncActiveEditorHtml();
          return;
        }
        upsertBatch(
          textItems.map((el) => ({
            ...el,
            style: {
              ...el.style,
              fontSizeToken: sizeVal.id,
              fontSize: sizeVal.fontSize,
            },
          })) as never
        );
        return;
      }

      if (cmd === "align" && value) {
        upsertBatch(
          textItems.map((el) => ({
            ...el,
            style: { ...el.style, textAlign: value },
          })) as never
        );
        return;
      }

      if (cmd === "weight") {
        if (hasInlineRange && applyInlineSpanFormat(editor, "data-fw", String(value))) {
          syncActiveEditorHtml();
          return;
        }
        upsertBatch(
          textItems.map((el) => ({
            ...el,
            style: { ...el.style, fontWeight: value },
          })) as never
        );
        return;
      }

      if (cmd === "bold") {
        if (hasInlineRange) {
          document.execCommand("bold");
          syncActiveEditorHtml();
        } else {
          const curW = Number(textItems[0]?.style?.fontWeight ?? (textItems[0]?.type === "sticky" ? 400 : 600));
          const nextW = curW >= 700 ? 400 : 700;
          upsertBatch(
            textItems.map((el) => ({
              ...el,
              style: { ...el.style, fontWeight: nextW },
            })) as never
          );
        }
        return;
      }

      if (cmd === "italic") {
        if (hasInlineRange) {
          document.execCommand("italic");
          syncActiveEditorHtml();
        } else {
          const nextItalic = textItems[0]?.style?.fontStyle === "italic" ? "normal" : "italic";
          upsertBatch(
            textItems.map((el) => ({
              ...el,
              style: { ...el.style, fontStyle: nextItalic },
            })) as never
          );
        }
        return;
      }

      if (cmd === "strike") {
        if (hasInlineRange) {
          document.execCommand("strikeThrough");
          syncActiveEditorHtml();
        } else {
          const nextStrike =
            textItems[0]?.style?.textDecoration === "line-through" ? "none" : "line-through";
          upsertBatch(
            textItems.map((el) => ({
              ...el,
              style: { ...el.style, textDecoration: nextStrike },
            })) as never
          );
        }
        return;
      }

      if (cmd === "bullet") {
        if (hasInlineEditor && toggleSelectionBulletsInEditor(editor)) {
          syncActiveEditorHtml();
        } else {
          upsertBatch(
            textItems.map((el) => {
              const toggled = toggleRichTextBullets(el);
              return { ...el, ...toggled };
            }) as never
          );
        }
      }
    },
    [selectedElements, restoreSavedRangeIfNeeded, upsertBatch, syncActiveEditorHtml]
  );

  const handleTableCellChange = (id: string, rIdx: number, cIdx: number, val: string) => {
    const current = elementsMapRef.current.get(id) as WbElement | undefined;
    if (!current || current.locked) return;
    const nextCells = (current.cells || []).map((row, r) =>
      r === rIdx ? row.map((cell, c) => (c === cIdx ? val : cell)) : row
    );
    const updatedEl = { ...current, cells: nextCells, updatedAt: Date.now(), updatedBy: myId };
    setElementsMap((prev) => {
      const next = new Map(prev);
      next.set(id, updatedEl as never);
      saveToStorage(next);
      return next;
    });
    emitWbEvent({ type: "op:upsert", element: updatedEl });
  };

  const handleModifyTable = (tableEl: WbElement | null | undefined, op: string) => {
    if (!tableEl || tableEl.locked) return;
    const curCells = tableEl.cells || [["", ""], ["", ""]];
    const rows = curCells.length;
    const cols = curCells[0]?.length || 1;
    let nextCells = curCells;
    let nextW = tableEl.w || 360;
    let nextH = tableEl.h || 150;
    if (op === "addRow") {
      nextCells = [...curCells, Array(cols).fill("")];
      nextH += 40;
    } else if (op === "removeRow" && rows > 1) {
      nextCells = curCells.slice(0, -1);
      nextH = Math.max(60, nextH - 40);
    } else if (op === "addCol") {
      nextCells = curCells.map((r, ri) => [...r, ri === 0 ? `Col ${cols + 1}` : ""]);
      nextW += 110;
    } else if (op === "removeCol" && cols > 1) {
      nextCells = curCells.map((r) => r.slice(0, -1));
      nextW = Math.max(120, nextW - 110);
    }
    upsertElement({
      ...tableEl,
      rows: nextCells.length,
      cols: nextCells[0]?.length || 1,
      cells: nextCells,
      w: nextW,
      h: nextH,
    } as never);
  };

  const handleFinishEdit = () => {
    if (editingId) {
      const el = elementsMapRef.current.get(editingId);
      if (el) upsertElement(el, { recordUndo: true, broadcast: true });
      setEditingId(null);
    }
  };

  const uploadAndInsertImage = useCallback(
    async (file: File & { path?: string }, worldPos: { x: number; y: number }) => {
      if (!canEdit || !file || !file.type?.startsWith("image/") || !window.electronAPI) return;
      let naturalW = 280;
      let naturalH = 200;
      try {
        const objectUrl = URL.createObjectURL(file);
        await new Promise<void>((resolve) => {
          const img = new Image();
          img.onload = () => {
            const scale = Math.min(1, 360 / Math.max(img.width || 1, img.height || 1));
            naturalW = Math.max(60, Math.round((img.width || 280) * scale));
            naturalH = Math.max(60, Math.round((img.height || 200) * scale));
            URL.revokeObjectURL(objectUrl);
            resolve();
          };
          img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            resolve();
          };
          img.src = objectUrl;
        });
      } catch {
        // default size
      }

      try {
        type UploadedImageMeta = { id?: string; name?: string; size?: number; thumbnail?: string | null };
        let meta: UploadedImageMeta | null = null;
        const nativePath =
          file.path ||
          (window.electronAPI.getNativePath ? await window.electronAPI.getNativePath(file) : null);
        if (nativePath && window.electronAPI.processDroppedMeta) {
          meta = (await window.electronAPI.processDroppedMeta(roomCode, nativePath, undefined)) as UploadedImageMeta | null;
        } else if (window.electronAPI.uploadClipboardImage) {
          meta = (await window.electronAPI.uploadClipboardImage(roomCode, await file.arrayBuffer(), undefined)) as UploadedImageMeta | null;
        }
        const imageMeta = meta as UploadedImageMeta | null;
        if (!imageMeta?.id) return;
        const imgEl = upsertElement({
          id: createWbId(),
          type: "image",
          x: worldPos.x - naturalW / 2,
          y: worldPos.y - naturalH / 2,
          w: naturalW,
          h: naturalH,
          fileId: imageMeta.id,
          fileName: imageMeta.name || file.name || "image.png",
          fileSize: imageMeta.size || file.size || 0,
          thumbnail: imageMeta.thumbnail || null,
          roomCode,
        });
        setSelectedIds([imgEl.id]);
        setActiveTool("select");
      } catch (err) {
        console.error("[WhiteboardStage] Error uploading image:", err);
      }
    },
    [canEdit, roomCode, upsertElement]
  );

  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      if (!canEdit) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const tag = activeEl?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || activeEl?.isContentEditable || editingId !== null) {
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type?.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            await uploadAndInsertImage(blob, {
              x: (canvasSize.w / 2 - panRef.current.x) / zoomRef.current,
              y: (canvasSize.h / 2 - panRef.current.y) / zoomRef.current,
            });
            return;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [canEdit, editingId, canvasSize.w, canvasSize.h, uploadAndInsertImage]);

  const handleStageDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
    if (canEdit && e.dataTransfer?.types?.includes("Files")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  };

  const handleStageDrop = async (e: ReactDragEvent<HTMLDivElement>) => {
    if (!canEdit) return;
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const world = screenToWorld(e.clientX, e.clientY, rect, panRef.current, zoomRef.current);
    let offset = 0;
    for (const file of Array.from(files)) {
      if (file.type?.startsWith("image/")) {
        await uploadAndInsertImage(file, { x: world.x + offset, y: world.y + offset });
        offset += 28;
      }
    }
  };

  const contextBarPos = useMemo(() => {
    if (selectedElements.length === 0) return null;
    if (
      selectedElements.length === 1 &&
      editingId === selectedElements[0].id &&
      selectedElements[0].type === "section"
    ) {
      return null;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity;
    let hasBox = false;
    for (const el of selectedElements) {
      if (el.type === "stroke" && el.w === undefined) continue;
      hasBox = true;
      if (el.type === "connector") {
        const fromEl = el.fromId ? elementsMap.get(el.fromId) : null;
        const toEl = el.toId ? elementsMap.get(el.toId) : null;
        const p1 = fromEl && !fromEl.deleted && el.fromSide ? getAnchorPos(fromEl, el.fromSide) : { x: el.x1 || 0, y: el.y1 || 0 };
        const p2 = toEl && !toEl.deleted && el.toSide ? getAnchorPos(toEl, el.toSide) : { x: el.x2 || 0, y: el.y2 || 0 };
        minX = Math.min(minX, p1.x, p2.x);
        maxX = Math.max(maxX, p1.x, p2.x);
        minY = Math.min(minY, p1.y, p2.y);
      } else {
        minX = Math.min(minX, el.x || 0);
        maxX = Math.max(maxX, (el.x || 0) + (el.w || 0));
        minY = Math.min(minY, el.y || 0);
      }
    }
    return hasBox ? worldToScreen((minX + maxX) / 2, minY, pan, zoom) : null;
  }, [selectedElements, elementsMap, editingId, pan, zoom]);

  const commonProps = useMemo(() => {
    if (selectedElements.length === 0) return null;
    return {
      allShapes: selectedElements.every((el) => el.type === "shape"),
      allConnectors: selectedElements.every((el) => el.type === "connector"),
      allStrokes: selectedElements.every((el) => el.type === "stroke"),
      allTextCapable: selectedElements.every(
        (el) => el.type === "text" || el.type === "sticky" || el.type === "shape"
      ),
      allColorable: selectedElements.every(
        (el) =>
          el.type === "shape" ||
          el.type === "sticky" ||
          el.type === "connector" ||
          el.type === "text" ||
          el.type === "stroke"
      ),
      hasDuplicatable: selectedElements.some((el) => el.type !== "connector"),
      alignableCount: selectedElements.filter(
        (el) => el.type !== "connector" && !el.locked
      ).length,
      hasGroup: selectedElements.some((el) => Boolean(el.groupId)),
      hasLayerable: selectedElements.some((el) => el.type !== "connector"),
      allLocked: selectedElements.every((el) => Boolean(el.locked)),
      anyLocked: selectedElements.some((el) => Boolean(el.locked)),
      count: selectedElements.length,
    };
  }, [selectedElements]);

  const handleAlignSelected = (mode: string) => {
    const items = selectedElements.filter(
      (el) => el.type !== "connector" && !el.locked
    );
    if (items.length < 2) return;
    const minX = Math.min(...items.map((el) => el.x || 0));
    const maxX = Math.max(...items.map((el) => (el.x || 0) + (el.w || 0)));
    const minY = Math.min(...items.map((el) => el.y || 0));
    const maxY = Math.max(...items.map((el) => (el.y || 0) + (el.h || 0)));
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    upsertBatch(
      items.map((el) => {
        const w = el.w || 0;
        const h = el.h || 0;
        let nx = el.x || 0;
        let ny = el.y || 0;
        if (mode === "left") nx = minX;
        else if (mode === "centerH") nx = midX - w / 2;
        else if (mode === "right") nx = maxX - w;
        else if (mode === "top") ny = minY;
        else if (mode === "centerV") ny = midY - h / 2;
        else if (mode === "bottom") ny = maxY - h;
        return { ...el, x: nx, y: ny };
      }) as never
    );
    setContextAlignOpen(false);
  };

  const handleDistributeSelected = (axis: string) => {
    const items = selectedElements.filter(
      (el) => el.type !== "connector" && !el.locked
    );
    if (items.length < 3) return;
    if (axis === "horizontal") {
      const sorted = [...items].sort((a, b) => (a.x || 0) - (b.x || 0));
      const firstX = sorted[0].x || 0;
      const lastRight = (sorted[sorted.length - 1].x || 0) + (sorted[sorted.length - 1].w || 0);
      const gap = (lastRight - firstX - sorted.reduce((acc, el) => acc + (el.w || 0), 0)) / (sorted.length - 1);
      let cursor = firstX;
      upsertBatch(
        sorted.map((el) => {
          const updated = { ...el, x: cursor };
          cursor += (el.w || 0) + gap;
          return updated;
        }) as never
      );
    } else {
      const sorted = [...items].sort((a, b) => (a.y || 0) - (b.y || 0));
      const firstY = sorted[0].y || 0;
      const lastBottom = (sorted[sorted.length - 1].y || 0) + (sorted[sorted.length - 1].h || 0);
      const gap = (lastBottom - firstY - sorted.reduce((acc, el) => acc + (el.h || 0), 0)) / (sorted.length - 1);
      let cursor = firstY;
      upsertBatch(
        sorted.map((el) => {
          const updated = { ...el, y: cursor };
          cursor += (el.h || 0) + gap;
          return updated;
        }) as never
      );
    }
    setContextAlignOpen(false);
  };

  // Export handlers (Board, Section, Group/Selection)
  const handleExportBoard = async () => {
    const { exportElementsToPng } = await import("./exportWhiteboardPng");
    exportElementsToPng({
      elements: visibleElements as never,
      allElementsMap: elementsMap,
      getAnchorPos,
      filename: channel?.name || "pizarra",
    });
  };

  const handleExportSection = async (sectionEl: WbElement | null | undefined) => {
    if (!sectionEl) return;
    const sx1 = sectionEl.x || 0;
    const sy1 = sectionEl.y || 0;
    const sx2 = sx1 + (sectionEl.w || 0);
    const sy2 = sy1 + (sectionEl.h || 0);
    const containedIds = new Set([sectionEl.id]);
    const items: WbElement[] = [sectionEl];
    for (const el of visibleElements) {
      if (el.id === sectionEl.id) continue;
      if (el.type === "stroke") {
        const inside = (el.points || []).some(
          (p) => (p.x ?? 0) >= sx1 && (p.x ?? 0) <= sx2 && (p.y ?? 0) >= sy1 && (p.y ?? 0) <= sy2
        );
        if (inside) items.push(el);
      } else if (el.type !== "connector") {
        const ex1 = el.x || 0;
        const ey1 = el.y || 0;
        const ex2 = ex1 + (el.w || 0);
        const ey2 = ey1 + (el.h || 0);
        if (ex1 <= sx2 && ex2 >= sx1 && ey1 <= sy2 && ey2 >= sy1) {
          containedIds.add(el.id);
          items.push(el);
        }
      }
    }
    for (const c of connectors) {
      if ((c.fromId && containedIds.has(c.fromId)) || (c.toId && containedIds.has(c.toId))) items.push(c);
    }
    const { exportElementsToPng } = await import("./exportWhiteboardPng");
    exportElementsToPng({
      elements: items as never,
      allElementsMap: elementsMap,
      getAnchorPos,
      filename: sectionEl.text || "seccion",
    });
  };

  const handleExportSelection = async () => {
    if (selectedElements.length === 0) return;
    const selIdSet = new Set(selectedElements.map((e) => e.id));
    const items: WbElement[] = [...selectedElements];
    for (const c of connectors) {
      if (!selIdSet.has(c.id) && c.fromId && selIdSet.has(c.fromId) && c.toId && selIdSet.has(c.toId)) {
        items.push(c);
      }
    }
    const { exportElementsToPng } = await import("./exportWhiteboardPng");
    exportElementsToPng({
      elements: items as never,
      allElementsMap: elementsMap,
      getAnchorPos,
      filename: `${channel?.name || "pizarra"}-grupo`,
    });
  };

  const gridStep = zoom < 0.5 ? 48 : 24;
  const dotSpacing = gridStep * zoom;

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onDragOver={handleStageDragOver}
      onDrop={handleStageDrop}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      style={{
        backgroundImage: `radial-gradient(circle, color-mix(in srgb, var(--onicord-text) 20%, transparent) 1px, transparent 1px)`,
        backgroundSize: `${dotSpacing}px ${dotSpacing}px`,
        backgroundPosition: `${pan.x - dotSpacing / 2}px ${pan.y - dotSpacing / 2}px`,
      }}
      className={cn(
        "relative w-full h-full overflow-hidden bg-onicord-base select-none",
        activeTool === "hand" || !canEdit
          ? "cursor-grab active:cursor-grabbing"
          : activeTool === "pen" || activeTool === "shape" || activeTool === "connector"
            ? "cursor-crosshair"
            : "cursor-default"
      )}
    >
      {!canEdit && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-medium flex items-center gap-1.5 pointer-events-none">
          <Lock size={14} />
          <span>{t("whiteboard.readOnlyMode", "Modo solo lectura en este canal de pizarra")}</span>
        </div>
      )}

      {/* Canvas 1: Vector strokes */}
      <canvas ref={strokesCanvasRef} className="absolute inset-0 w-full h-full pointer-events-none z-10" />

      {/* Canvas 2: Remote cursors (isolated from strokes redraw) */}
      <canvas ref={cursorsCanvasRef} className="absolute inset-0 w-full h-full pointer-events-none z-sticky" />

      {/* World-Transformed SVG Layer (Connectors + Smart Snap Guides) */}
      <svg className="absolute inset-0 w-full h-full overflow-visible pointer-events-none z-resizer">
        <defs>
          <marker id="wb-arrowhead" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
            <polygon points="0 0, 10 3.5, 0 7" fill="context-stroke" />
          </marker>
          <marker id="wb-arrowhead-selected" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
            <polygon points="0 0, 10 3.5, 0 7" fill="#38BDF8" />
          </marker>
        </defs>
        <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
          {connectors.map((c) => {
            const fromEl = c.fromId ? elementsMap.get(c.fromId) : null;
            const toEl = c.toId ? elementsMap.get(c.toId) : null;
            const startPos = fromEl && !fromEl.deleted && c.fromSide ? getAnchorPos(fromEl, c.fromSide) : { x: c.x1, y: c.y1 };
            const endPos = toEl && !toEl.deleted && c.toSide ? getAnchorPos(toEl, c.toSide) : { x: c.x2, y: c.y2 };
            const resolvedConn = { ...c, x1: startPos.x ?? 0, y1: startPos.y ?? 0, x2: endPos.x ?? 0, y2: endPos.y ?? 0 };
            const { d } = buildSmartConnectorGeometry(resolvedConn, elementsMap);
            const isSel = selectedSet.has(c.id);
            const isLine = c.style?.connectorKind === "line";
            const handleConnectorPointerDown = (e: ReactPointerEvent<SVGPathElement>) => {
              e.stopPropagation();
              if (activeTool === "eraser" && canEdit) {
                deleteElementsByIds([c.id]);
              } else if (e.shiftKey) {
                setSelectedIds((prev) =>
                  prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                );
              } else {
                setSelectedIds([c.id]);
              }
            };
            return (
              <g key={c.id}>
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                  className="pointer-events-auto cursor-pointer"
                  onPointerDown={handleConnectorPointerDown}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    startEditConnectorLabel(c.id);
                  }}
                />
                <path
                  d={d}
                  fill="none"
                  stroke={isSel ? "#38BDF8" : c.style?.stroke || "#A1A1AA"}
                  strokeWidth={c.style?.strokeWidth || 2.5}
                  markerEnd={isLine ? undefined : isSel ? "url(#wb-arrowhead-selected)" : "url(#wb-arrowhead)"}
                  className="pointer-events-none"
                />
              </g>
            );
          })}
          {draftConnector && (
            <path
              d={buildSmartConnectorPath(
                {
                  ...draftConnector,
                  fromId: interactionRef.current?.fromId || null,
                  fromSide: interactionRef.current?.fromSide || null,
                  style: { connectorKind: draftConnector.kind },
                },
                elementsMap
              )}
              fill="none"
              stroke="#38BDF8"
              strokeWidth={2.5}
              strokeDasharray="5 5"
              markerEnd={draftConnector.kind === "line" ? undefined : "url(#wb-arrowhead-selected)"}
            />
          )}
          {snapGuides.x !== null && (
            <line
              x1={snapGuides.x}
              y1={-50000}
              x2={snapGuides.x}
              y2={50000}
              stroke="#F43F5E"
              strokeWidth={1 / zoom}
              strokeDasharray={`${4 / zoom} ${4 / zoom}`}
            />
          )}
          {snapGuides.y !== null && (
            <line
              x1={-50000}
              y1={snapGuides.y}
              x2={50000}
              y2={snapGuides.y}
              stroke="#F43F5E"
              strokeWidth={1 / zoom}
              strokeDasharray={`${4 / zoom} ${4 / zoom}`}
            />
          )}
        </g>
      </svg>

      {/* World-Transformed HTML Layer */}
      <div
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: "0 0",
        }}
        className="absolute top-0 left-0 z-20 pointer-events-none"
      >
        <div className="pointer-events-auto">
          {visibleElements.map((el) => (
            <WhiteboardElement
              key={el.id}
              el={el as never}
              isSelected={selectedSet.has(el.id)}
              isEditing={editingId === el.id}
              editingBy={(remoteEditing[el.id] || null) as never}
              canEdit={canEdit}
              autoDownload={profile?.general?.autoDownloadFiles ?? true}
              activeEditorRef={editingId === el.id ? activeEditorRef : undefined}
              onPointerDown={handleElementPointerDown as never}
              onDoubleClick={handleElementDoubleClick as never}
              onTextChange={handleElementTextChange}
              onRichTextChange={handleRichTextChange as never}
              onEditorSelectionChange={refreshInlineFormats}
              onTableCellChange={handleTableCellChange}
              onFinishEdit={handleFinishEdit}
              onResizeStart={handleResizeStart as never}
              onRadiusStart={handleRadiusStart as never}
              onRotateStart={handleRotateStart as never}
              onConnectStart={handleConnectStart as never}
            />
          ))}
          {draftShape && (
            <div
              style={{
                position: "absolute",
                left: draftShape.x,
                top: draftShape.y,
                width: Math.max(2, draftShape.w),
                height: Math.max(2, draftShape.h),
              }}
              className={cn(
                "pointer-events-none",
                draftShape.isSection
                  ? "border-2 border-dashed border-sky-400 bg-sky-400/15 rounded-2xl"
                  : draftShape.isText
                    ? "border-2 border-sky-400 bg-sky-400/15 rounded-lg"
                    : "opacity-75"
              )}
            >
              {!draftShape.isSection && !draftShape.isText && (
                <ShapeSvg
                  el={{
                    id: "draft-shape",
                    type: "shape",
                    x: draftShape.x,
                    y: draftShape.y,
                    w: Math.max(4, draftShape.w),
                    h: Math.max(4, draftShape.h),
                    style: {
                      fill: activeColor.fill,
                      stroke: activeColor.stroke,
                      strokeWidth: 2,
                      shapeKind: activeShapeKind,
                      borderRadius: 0,
                    },
                  }}
                />
              )}
            </div>
          )}
          {marqueeBox && (
            <div
              style={{
                position: "absolute",
                left: marqueeBox.x,
                top: marqueeBox.y,
                width: marqueeBox.w,
                height: marqueeBox.h,
              }}
              className="border border-sky-400 bg-sky-400/15 pointer-events-none z-40"
            />
          )}
        </div>
      </div>

      {/* World-Transformed Connector Labels Layer (above connector SVG lines) */}
      <div
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: "0 0",
        }}
        className="absolute top-0 left-0 z-sticky pointer-events-none"
      >
        {connectors.map((c) => {
          const isEditingThis = editingId === c.id;
          const labelText = typeof c.text === "string" ? c.text.trim() : "";
          if (!labelText && !isEditingThis) return null;

          const fromEl = c.fromId ? elementsMap.get(c.fromId) : null;
          const toEl = c.toId ? elementsMap.get(c.toId) : null;
          const startPos = fromEl && !fromEl.deleted && c.fromSide ? getAnchorPos(fromEl, c.fromSide) : { x: c.x1, y: c.y1 };
          const endPos = toEl && !toEl.deleted && c.toSide ? getAnchorPos(toEl, c.toSide) : { x: c.x2, y: c.y2 };
          const resolvedConn = { ...c, x1: startPos.x ?? 0, y1: startPos.y ?? 0, x2: endPos.x ?? 0, y2: endPos.y ?? 0 };
          const { labelPos } = buildSmartConnectorGeometry(resolvedConn, elementsMap);
          const isSel = selectedSet.has(c.id);

          return (
            <div
              key={`lbl_${c.id}`}
              style={{
                position: "absolute",
                left: labelPos.x,
                top: labelPos.y,
                transform: "translate(-50%, -50%)",
              }}
              className="pointer-events-auto"
              onPointerDown={(e) => {
                e.stopPropagation();
                if (!isEditingThis) {
                  if (activeTool === "eraser" && canEdit) {
                    deleteElementsByIds([c.id]);
                  } else {
                    setSelectedIds([c.id]);
                  }
                }
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                startEditConnectorLabel(c.id);
              }}
            >
              {isEditingThis ? (
                <input
                  ref={connectorLabelInputRef}
                  type="text"
                  value={connectorLabelDraft}
                  maxLength={120}
                  onChange={(e) => setConnectorLabelDraft(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitConnectorLabel(c.id, connectorLabelDraft);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setEditingId(null);
                    }
                  }}
                  onBlur={() => commitConnectorLabel(c.id, connectorLabelDraft)}
                  placeholder={t("whiteboard.connectorLabelPlaceholder", "Etiqueta...")}
                  className="min-w-[110px] max-w-[240px] px-2.5 py-0.5 rounded-full bg-onicord-base border border-onicord-accent text-xs font-medium text-onicord-text text-center outline-none shadow-md"
                />
              ) : (
                <div
                  className={cn(
                    "max-w-[240px] truncate px-2.5 py-0.5 rounded-full bg-onicord-base/95 border text-xs font-medium text-onicord-text shadow-sm select-none cursor-pointer transition-colors duration-fast",
                    isSel ? "border-onicord-accent" : "border-onicord-border hover:border-onicord-accent/50"
                  )}
                  title={labelText}
                >
                  {labelText}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Contextual Floating Bar */}
      <WhiteboardContextBar
        contextBarPos={contextBarPos}
        canvasWidth={canvasSize.w}
        canEdit={canEdit}
        commonProps={commonProps}
        selectedElements={selectedElements as never}
        selectedElement={selectedElement as never}
        contextShapeOpen={contextShapeOpen}
        setContextShapeOpen={setContextShapeOpen}
        contextColorOpen={contextColorOpen}
        setContextColorOpen={setContextColorOpen}
        contextAlignOpen={contextAlignOpen}
        setContextAlignOpen={setContextAlignOpen}
        contextSizeOpen={contextSizeOpen}
        setContextSizeOpen={setContextSizeOpen}
        contextWeightOpen={contextWeightOpen}
        setContextWeightOpen={setContextWeightOpen}
        contextTextAlignOpen={contextTextAlignOpen}
        setContextTextAlignOpen={setContextTextAlignOpen}
        isEditing={Boolean(editingId)}
        activeInlineFormats={activeInlineFormats}
        onApplyTextFormat={handleApplyTextFormat}
        upsertBatch={upsertBatch}
        onModifyTable={handleModifyTable}
        onBringToFront={bringToFrontSelected}
        onSendToBack={sendToBackSelected}
        onToggleLock={toggleLockSelected}
        onGroup={groupSelectedElements}
        onUngroup={ungroupSelectedElements}
        onAlign={handleAlignSelected}
        onDistribute={handleDistributeSelected}
        onDeleteSelected={deleteSelectedElements}
        onEditConnectorLabel={startEditConnectorLabel}
        onExportSection={handleExportSection}
        onExportSelection={handleExportSelection}
        setSelectedIds={setSelectedIds}
      />

      {/* Bottom Floating Toolbar */}
      <WhiteboardToolbar
        canEdit={canEdit}
        activeTool={activeTool}
        setActiveTool={setActiveTool}
        penColor={penColor}
        setPenColor={setPenColor}
        penWidth={penWidth}
        setPenWidth={setPenWidth}
        isHighlighter={isHighlighter}
        setIsHighlighter={setIsHighlighter}
        activeColor={activeColor}
        setActiveColor={setActiveColor}
        activeShapeKind={activeShapeKind}
        setActiveShapeKind={setActiveShapeKind}
        activeConnectorKind={activeConnectorKind}
        setActiveConnectorKind={setActiveConnectorKind}
        setActiveStamp={setActiveStamp}
        setActiveSticker={setActiveSticker}
        openMenu={openMenu}
        setOpenMenu={setOpenMenu}
        getShortcutLabel={getShortcutLabel}
        undoDisabled={undoStack.length === 0}
        redoDisabled={redoStack.length === 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        zoom={zoom}
        setZoom={setZoom}
        setPan={setPan}
        onExportBoard={handleExportBoard}
        onClearBoard={() => {
          if (!canEdit) return;
          clearBoard();
          setSelectedIds([]);
          setEditingId(null);
        }}
      />
    </div>
  );
}
