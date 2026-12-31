import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import MaterialIcon from "../icons/MaterialIcon";
import Tooltip from "../ui/Tooltip";
import ConfirmDialogModal from "../modals/ConfirmDialogModal";
import { getMediaUrl } from "../../lib/media";
import { soundEngine } from "../../lib/soundEngine";

const STORAGE_USO_KEY = "onicord_stickers_uso";
const PACKS_KEY = "onicord_stickers_packs";

export interface StickerItem {
  id: string;
  ext?: string;
  localPath?: string;
  [key: string]: unknown;
}

interface StickerPackGroup {
  title: string;
  stickers: StickerItem[];
  iconName?: string;
}

export interface StickerSharePayload {
  id: string;
  name: string;
  packRawString: string;
}

export interface StickerPopoverProps {
  targetRect: DOMRect | null;
  onSelectSticker: (stk: StickerItem) => void;
  onClose: () => void;
  onSharePackDirect?: (payload: StickerSharePayload) => void;
}

const calculateStickerCoords = (targetRect: DOMRect | null) => {
  if (!targetRect) return { top: 0, left: 0 };

  const popoverWidth = 320;
  const popoverHeight = 384;
  const windowWidth = window.innerWidth;

  let left = targetRect.right - popoverWidth + 8;
  let top = targetRect.top - popoverHeight - 12;

  if (top < 10) {
    top = targetRect.bottom + 8;
  }

  if (left < 10) left = 10;
  if (left + popoverWidth > windowWidth - 10) {
    left = windowWidth - popoverWidth - 10;
  }

  return { top, left };
};

export default function StickerPopover({
  targetRect,
  onSelectSticker,
  onClose,
  onSharePackDirect,
}: StickerPopoverProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [topStickers, setTopStickers] = useState<StickerItem[]>([]);
  const [groupedPacks, setGroupedPacks] = useState<StickerPackGroup[]>([]);
  const [looseStickers, setLooseStickers] = useState<StickerItem[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [activeTab, setActiveTab] = useState("top");
  const [coords, setCoords] = useState(() => calculateStickerCoords(targetRect));
  const [alertModal, setAlertModal] = useState({
    isOpen: false,
    title: "",
    msg: "",
  });

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const isClickScrolling = useRef(false);
  const scrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasUserInteractedTab = useRef(false);

  // Play open sound on mount
  useEffect(() => {
    soundEngine.playNav("open");
  }, []);

  // Position calculation matching EmojiPickerPopover
  useLayoutEffect(() => {
    if (!targetRect) return;
    setCoords(calculateStickerCoords(targetRect));
  }, [targetRect]);

  const procesarColeccion = () => {
    if (!window.electronAPI?.listLocalStickers) {
      setLoading(false);
      return;
    }

    window.electronAPI.listLocalStickers().then((list) => {
      const listaBase = (list || []) as StickerItem[];

      try {
        const historialUso = JSON.parse(
          localStorage.getItem(STORAGE_USO_KEY) || "{}"
        ) as Record<string, number>;
        const savedPacks = JSON.parse(
          localStorage.getItem(PACKS_KEY) || "{}"
        ) as Record<string, string[]>;

        const clasificadosPorUso = [...listaBase]
          .sort((a, b) => (historialUso[b.id] || 0) - (historialUso[a.id] || 0))
          .filter((stk) => (historialUso[stk.id] || 0) > 0)
          .slice(0, 16);

        setTopStickers(clasificadosPorUso);

        const idsAsignados = new Set<string>();

        const estructuraPacks: StickerPackGroup[] = Object.keys(savedPacks)
          .map((titulo) => {
            const idsDeEstePack = savedPacks[titulo] || [];
            idsDeEstePack.forEach((id) => idsAsignados.add(id));

            const itemsStickers = idsDeEstePack
              .map((id) => listaBase.find((s) => s.id === id))
              .filter((s): s is StickerItem => Boolean(s));

            return {
              title: titulo,
              stickers: itemsStickers,
            };
          })
          .filter((p) => p.stickers.length > 0);

        setGroupedPacks(estructuraPacks);

        const sueltos = listaBase.filter((stk) => !idsAsignados.has(stk.id));
        setLooseStickers(sueltos);

        // Set default active tab only if user has not clicked a tab manually
        if (!hasUserInteractedTab.current) {
          if (clasificadosPorUso.length > 0) {
            setActiveTab("top");
          } else if (estructuraPacks.length > 0) {
            setActiveTab("pack-0");
          } else if (sueltos.length > 0) {
            setActiveTab("loose");
          }
        }
      } catch (e) {
        console.error("Error estructurando catálogo de stickers:", e);
      }

      setLoading(false);
    });
  };

  useEffect(() => {
    procesarColeccion();

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest(".onicord-chat-toolbar-btn")) return;
      if (popoverRef.current && target && !popoverRef.current.contains(target)) {
        onClose();
      }
    };

    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
    };
  }, [onClose]);

  const handleStickerClick = (stk: StickerItem) => {
    try {
      const historialUso = JSON.parse(
        localStorage.getItem(STORAGE_USO_KEY) || "{}"
      ) as Record<string, number>;
      historialUso[stk.id] = (historialUso[stk.id] || 0) + 1;
      localStorage.setItem(STORAGE_USO_KEY, JSON.stringify(historialUso));
    } catch (e) {}

    onSelectSticker(stk);
    onClose();
  };

  const handleSharePackClick = async (
    e: ReactMouseEvent<HTMLButtonElement>,
    pack: StickerPackGroup
  ) => {
    e.preventDefault();
    e.stopPropagation();

    const stickersMetaList = pack.stickers.map((s) => ({
      id: s.id,
      name: s.id,
      ext: s.ext,
    }));

    try {
      const result = (await window.electronAPI?.exportStickerPack?.({
        packName: pack.title,
        stickersList: stickersMetaList,
      })) as { fileName?: string; packRawString?: string } | null | undefined;

      if (result && result.fileName && result.packRawString && onSharePackDirect) {
        onSharePackDirect({
          id: `opk-${crypto.randomUUID().slice(0, 8)}`,
          name: result.fileName,
          packRawString: result.packRawString,
        });
        onClose();
      }
    } catch (err) {
      setAlertModal({
        isOpen: true,
        title: "Error",
        msg: "Error empacando grupo de stickers.",
      });
    }
  };

  // Section Scroll Spy matching EmojiPickerPopover
  const handleContainerScroll = () => {
    if (isClickScrolling.current) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    const scrollTop = container.scrollTop;

    const tabsToCheck: Array<{ id: string }> = [];
    if (topStickers.length > 0) tabsToCheck.push({ id: "top" });
    groupedPacks.forEach((_, idx) => tabsToCheck.push({ id: `pack-${idx}` }));
    if (looseStickers.length > 0) tabsToCheck.push({ id: "loose" });

    // Check if at bottom
    const isAtBottom =
      container.scrollHeight - scrollTop <= container.clientHeight + 12;
    if (isAtBottom && tabsToCheck.length > 0) {
      const lastTab = tabsToCheck[tabsToCheck.length - 1].id;
      if (lastTab !== activeTab) {
        setActiveTab(lastTab);
      }
      return;
    }

    let currentActive = tabsToCheck[0]?.id || "top";
    for (let i = 0; i < tabsToCheck.length; i++) {
      const tab = tabsToCheck[i];
      const el = sectionRefs.current[tab.id];
      if (el) {
        const relativeTop = el.offsetTop - container.offsetTop;
        if (scrollTop >= relativeTop - 20) {
          currentActive = tab.id;
        }
      }
    }

    if (currentActive !== activeTab) {
      setActiveTab(currentActive);
    }
  };

  const handleTabClick = (tabId: string) => {
    soundEngine.playNav("select");
    hasUserInteractedTab.current = true;
    setActiveTab(tabId);
    const container = scrollContainerRef.current;
    const el = sectionRefs.current[tabId];
    if (container && el) {
      isClickScrolling.current = true;
      const targetScrollTop = el.offsetTop - container.offsetTop;
      container.scrollTo({ top: targetScrollTop, behavior: "smooth" });

      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
      scrollTimeoutRef.current = setTimeout(() => {
        isClickScrolling.current = false;
      }, 1000);
    }
  };

  // Filtered search results
  const getFilteredSearchResults = () => {
    if (!searchTerm.trim()) return [];
    const query = searchTerm.toLowerCase().trim();

    const allStickersMap = new Map<string, StickerItem>();
    const addSticker = (s: StickerItem) => {
      if (s && s.id && !allStickersMap.has(s.id)) {
        allStickersMap.set(s.id, s);
      }
    };

    topStickers.forEach(addSticker);
    looseStickers.forEach(addSticker);
    groupedPacks.forEach((p) => p.stickers.forEach(addSticker));

    return Array.from(allStickersMap.values()).filter((stk) => {
      const matchId = stk.id?.toLowerCase().includes(query);
      const matchPath = stk.localPath?.toLowerCase().includes(query);
      return matchId || matchPath;
    });
  };

  const filteredResults = getFilteredSearchResults();

  const renderStickerGrid = (stickersList: StickerItem[], keyPrefix: string) => (
    <div className="grid grid-cols-4 gap-1.5 pt-1">
      {stickersList.map((stk) => (
        <button
          key={`${keyPrefix}-${stk.id}`}
          type="button"
          onClick={() => handleStickerClick(stk)}
          className="w-full aspect-square flex items-center justify-center p-1.5 hover:bg-onicord-hover rounded-xl transition-transform duration-instant active:scale-125 hover:scale-105 cursor-pointer"
          title={stk.id}
        >
          <img
            src={getMediaUrl(stk.localPath)}
            alt=""
            loading="lazy"
            className="max-w-full max-h-full object-contain pointer-events-none"
          />
        </button>
      ))}
    </div>
  );

  if (!targetRect) return null;

  return createPortal(
    <div
      ref={popoverRef}
      style={{
        position: "fixed",
        top: `${coords.top}px`,
        left: `${coords.left}px`,
      }}
      className="onicord-floating-menu w-80 h-96 flex flex-col !p-0 overflow-hidden z-popover"
    >
      {/* Search Header */}
      <div className="p-2.5 border-b border-onicord-border-strong bg-onicord-mantle/50 flex items-center gap-2">
        <MaterialIcon name="search" size="lg" className="text-onicord-muted pl-1" />
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder={t("chat.searchStickersPlaceholder", "Buscar stickers...")}
          className="w-full bg-transparent text-xs text-onicord-text placeholder-onicord-muted outline-none"
          autoFocus
        />
        {searchTerm && (
          <button
            onClick={() => setSearchTerm("")}
            className="text-onicord-muted hover:text-onicord-text text-xs pr-1 cursor-pointer"
          >
            ✕
          </button>
        )}
      </div>

      {/* Tabs Navigation (only when not searching) */}
      {!searchTerm && (
        <div className="flex items-center justify-start gap-3 px-2 py-1.5 border-b border-onicord-border bg-onicord-tint/[0.02] shrink-0 overflow-x-auto minimal-scrollbar">
          {topStickers.length > 0 && (
            <Tooltip content={t("chat.emojis.recent", "Frecuentes")} side="top">
              <button
                type="button"
                onClick={() => handleTabClick("top")}
                className={`w-7 h-7 flex items-center justify-center rounded-lg transition-all duration-fast shrink-0 cursor-pointer ${
                  activeTab === "top"
                    ? "bg-onicord-accent text-onicord-on-accent scale-110 font-bold"
                    : "hover:bg-onicord-accent/50 text-onicord-text hover:text-onicord-on-accent"
                }`}
              >
                <MaterialIcon name="schedule" size={16} />
              </button>
            </Tooltip>
          )}

          {groupedPacks.map((pack, idx) => {
            const firstStk = pack.stickers?.[0];
            return (
              <Tooltip key={`tab-pack-${idx}`} content={pack.title} side="top">
                <button
                  type="button"
                  onClick={() => handleTabClick(`pack-${idx}`)}
                  className={`w-7 h-7 flex items-center justify-center rounded-lg transition-all duration-fast shrink-0 cursor-pointer overflow-hidden ${
                    activeTab === `pack-${idx}`
                      ? "bg-onicord-accent text-onicord-on-accent scale-110 font-bold border-2 border-onicord-accent"
                      : "hover:bg-onicord-accent/50 text-onicord-text hover:text-onicord-on-accent hover:border-2 border-onicord-accent/50"
                  }`}
                >
                  {pack.iconName ? (
                    <MaterialIcon name={pack.iconName} size={16} />
                  ) : firstStk?.localPath ? (
                    <img
                      src={getMediaUrl(firstStk.localPath)}
                      alt=""
                      className="w-7 h-7 object-contain rounded-md"
                    />
                  ) : (
                    <MaterialIcon name="collections" size={16} />
                  )}
                </button>
              </Tooltip>
            );
          })}

          {looseStickers.length > 0 && (
            <Tooltip content={t("stickers.looseStickers", "Stickers Sueltos")} side="top">
              <button
                type="button"
                onClick={() => handleTabClick("loose")}
                className={`w-7 h-7 flex items-center justify-center rounded-lg transition-all duration-fast shrink-0 cursor-pointer ${
                  activeTab === "loose"
                    ? "bg-onicord-accent text-onicord-on-accent scale-110 font-bold"
                    : "hover:bg-onicord-accent/50 text-onicord-text hover:text-onicord-on-accent"
                }`}
              >
                <MaterialIcon name="grid_view" size={16} />
              </button>
            </Tooltip>
          )}
        </div>
      )}

      {/* Main Content Area */}
      {loading ? (
        <div className="flex-1 flex items-center justify-center">
          <p className="font-mono text-xs text-onicord-muted animate-pulse">
            Cargando stickers...
          </p>
        </div>
      ) : searchTerm ? (
        // Search Results Mode
        <div className="flex-1 overflow-y-auto p-2.5 custom-scrollbar">
          <h4 className="text-2xs font-bold text-onicord-muted uppercase tracking-wider pl-1 mb-1.5">
            {t("chat.searchResults", "Resultados de búsqueda")}
          </h4>
          {renderStickerGrid(filteredResults, "search")}
          {filteredResults.length === 0 && (
            <div className="py-8 text-center text-xs text-onicord-faded italic">
              {t("chat.noSearchResults", "No se encontraron resultados")}
            </div>
          )}
        </div>
      ) : (
        // Unified Scrollable Sticker Categories List
        <div
          ref={scrollContainerRef}
          onScroll={handleContainerScroll}
          className="flex-1 overflow-y-auto p-2.5 space-y-4 custom-scrollbar pb-24"
        >
          {/* Frequently used stickers */}
          {topStickers.length > 0 && (
            <div
              key="top"
              ref={(el) => {
                sectionRefs.current["top"] = el;
              }}
              className="space-y-1.5"
            >
              <h4 className="text-2xs font-bold text-onicord-muted uppercase tracking-wider pl-1 border-b border-onicord-border pb-1">
                Frecuentes
              </h4>
              {renderStickerGrid(topStickers, "top")}
            </div>
          )}

          {/* Grouped Packs */}
          {groupedPacks.map((pack, idx) => (
            <div
              key={`pack-${idx}`}
              ref={(el) => {
                sectionRefs.current[`pack-${idx}`] = el;
              }}
              className="space-y-1.5 animate-fade-in"
            >
              <h4 className="text-2xs font-bold text-onicord-muted uppercase tracking-wider pl-1 border-b border-onicord-border pb-1 flex items-center justify-between gap-2">
                <span className="truncate">{pack.title}</span>
                <button
                  type="button"
                  onClick={(e) => handleSharePackClick(e, pack)}
                  className="onicord-chip-accent text-2xs px-2 py-0.5"
                  title={`Compartir grupo "${pack.title}" en la sala`}
                >
                  Compartir
                </button>
              </h4>
              {renderStickerGrid(pack.stickers, `pack-${idx}`)}
            </div>
          ))}

          {/* Loose stickers section */}
          {looseStickers.length > 0 && (
            <div
              key="loose"
              ref={(el) => {
                sectionRefs.current["loose"] = el;
              }}
              className="space-y-1.5 animate-fade-in"
            >
              <h4 className="text-2xs font-bold text-onicord-muted uppercase tracking-wider pl-1 border-b border-onicord-border pb-1">
                Stickers Sueltos ({looseStickers.length})
              </h4>
              {renderStickerGrid(looseStickers, "loose")}
            </div>
          )}

          {/* Empty State */}
          {topStickers.length === 0 &&
            groupedPacks.length === 0 &&
            looseStickers.length === 0 && (
              <p className="text-center text-xs text-onicord-faded my-auto px-4 font-medium leading-relaxed py-12">
                No tienes stickers activos. Organiza tus carpetas desde{" "}
                <span className="text-onicord-accent font-bold">
                  Ajustes → Stickers
                </span>
                .
              </p>
            )}
        </div>
      )}

      <ConfirmDialogModal
        isOpen={alertModal.isOpen}
        title={alertModal.title}
        message={alertModal.msg}
        confirmLabel="Entendido"
        type="alert"
        onConfirm={() => setAlertModal({ isOpen: false, title: "", msg: "" })}
      />
    </div>,
    document.body
  );
}


