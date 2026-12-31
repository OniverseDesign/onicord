import React, { type RefObject } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../../icons/MaterialIcon";
import Tooltip from "../../ui/Tooltip";

export interface RoomHeaderDmUser {
  nickname?: string | null;
  avatar?: string | null;
  verificationStatus?: string | null;
  [key: string]: unknown;
}

export interface RoomHeaderTextChannel {
  type?: string;
  name?: string;
  [key: string]: unknown;
}

export interface RoomHeaderProps {
  resolvedDmUser?: RoomHeaderDmUser | null;
  activeTextChannel?: RoomHeaderTextChannel | null;
  inputValue: string;
  setInputValue: (value: string) => void;
  setSearchQuery: (value: string) => void;
  isSearchFocused: boolean;
  setIsSearchFocused: (focused: boolean) => void;
  searchInputRef: RefObject<HTMLInputElement>;
  onOpenPeerSecurity?: ((user: RoomHeaderDmUser) => void) | null;
  showAiCopilotButton?: boolean;
  isAiCopilotOpen?: boolean;
  onToggleAiCopilot?: (() => void) | null;
}

export default function RoomHeader({
  resolvedDmUser,
  activeTextChannel,
  inputValue,
  setInputValue,
  setSearchQuery,
  isSearchFocused,
  setIsSearchFocused,
  searchInputRef,
  onOpenPeerSecurity = null,
  showAiCopilotButton = false,
  isAiCopilotOpen = false,
  onToggleAiCopilot = null,
}: RoomHeaderProps) {
  const { t } = useTranslation();

  return (
    <div
      className="flex min-w-0"
      style={{ gap: "calc(var(--gap) + 3px)" }}
    >
      <header className="h-12 shrink-0 flex items-center justify-between gap-2 pl-3 pr-4 bg-onicord-base rounded-full border border-onicord-island select-none">
        <div className="flex items-center gap-2 min-w-0">
          {resolvedDmUser ? (
            <>
              <div className="h-6 w-6 rounded-full overflow-hidden bg-onicord-accent flex items-center justify-center shrink-0">
                {resolvedDmUser.avatar ? (
                  <img
                    src={resolvedDmUser.avatar}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-2xs font-bold text-onicord-text uppercase select-none">
                    {(resolvedDmUser.nickname || "?").charAt(0)}
                  </span>
                )}
              </div>
              <h2 className="text-base font-semibold text-onicord-text truncate max-w-[150px]">
                {resolvedDmUser.nickname}
              </h2>
              {onOpenPeerSecurity && (
                <Tooltip
                  content={
                    resolvedDmUser.verificationStatus === "verified"
                      ? t("security.verifiedPeer", "Identidad verificada")
                      : resolvedDmUser.verificationStatus === "key_changed"
                        ? t("security.keyChangedShort", "Clave de seguridad cambiada")
                        : t("security.verifyIdentity", "Verificar seguridad")
                  }
                  side="bottom"
                >
                  <button
                    type="button"
                    onClick={() => onOpenPeerSecurity(resolvedDmUser)}
                    className={`p-1 rounded-full transition-colors cursor-pointer flex items-center justify-center ${
                      resolvedDmUser.verificationStatus === "verified"
                        ? "text-onicord-success hover:bg-onicord-success/10"
                        : resolvedDmUser.verificationStatus === "key_changed"
                          ? "text-onicord-danger hover:bg-onicord-danger/10"
                          : "text-onicord-muted hover:text-onicord-accent hover:bg-onicord-tint/10"
                    }`}
                    aria-label={t("security.verifyIdentity", "Verificar seguridad")}
                  >
                    <MaterialIcon
                      name={
                        resolvedDmUser.verificationStatus === "verified"
                          ? "verified_user"
                          : resolvedDmUser.verificationStatus === "key_changed"
                            ? "gpp_maybe"
                            : "shield"
                      }
                      size={16}
                    />
                  </button>
                </Tooltip>
              )}
            </>
          ) : (
            <>
              {activeTextChannel?.type === "forum" ? (
                <MaterialIcon name="forum" size={20} className="text-onicord-accent" />
              ) : activeTextChannel?.type === "whiteboard" ? (
                <MaterialIcon name="draw" size={20} className="text-onicord-accent" />
              ) : (
                <MaterialIcon name="tag" size="lg" className="text-onicord-accent" />
              )}
              <Tooltip
                content={
                  activeTextChannel?.name === "general" || activeTextChannel?.name === "General"
                    ? t("serverSettings.channels.defaultTextChannelName", "General")
                    : activeTextChannel?.name || "General"
                }
                side="bottom"
              >
                <h2 className="text-base font-semibold text-onicord-text truncate max-w-[200px] sm:max-w-[320px] md:max-w-[450px]">
                  {activeTextChannel?.name === "general" || activeTextChannel?.name === "General"
                    ? t("serverSettings.channels.defaultTextChannelName", "General")
                    : activeTextChannel?.name || "General"}
                </h2>
              </Tooltip>
            </>
          )}
        </div>
      </header>

      <div className="h-12 flex-1 min-w-0 flex items-center gap-4 px-4 bg-onicord-base rounded-full border border-onicord-island relative">
        <MaterialIcon name="search" size="lg" />
        <input
          ref={searchInputRef}
          type="text"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onFocus={() => setIsSearchFocused(true)}
          onBlur={() => setIsSearchFocused(false)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setInputValue("");
              setSearchQuery("");
              e.currentTarget.blur();
            }
          }}
          placeholder={
            isSearchFocused
              ? t("chat.searchPlaceholderActive", "Prueba: from:usuario, has:file, has:image, in:canal...")
              : t("chat.searchPlaceholder", "Buscar mensajes o archivos...")
          }
          className="flex-1 min-w-0 bg-transparent text-sm text-onicord-text placeholder:text-onicord-muted outline-none border-none"
        />
        {inputValue && (
          <button
            type="button"
            onClick={() => {
              setInputValue("");
              setSearchQuery("");
            }}
            className="flex items-center justify-center text-onicord-muted hover:text-onicord-text transition-colors cursor-pointer"
          >
            <MaterialIcon name="close" size="lg" />
          </button>
        )}

        {isSearchFocused && !inputValue && (
          <div
            onMouseDown={(e) => e.preventDefault()}
            className="absolute top-full left-0 right-0 mt-2 p-1.5 bg-onicord-mantle rounded-onicord-inner border border-onicord-island z-50 onicord-animate-popup-in origin-top select-none"
          >
            <div className="onicord-context-menu-title">
              {t("chat.searchFilterOptions", "Filtros de búsqueda disponibles")}
            </div>
            <div className="grid grid-cols-2 gap-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setInputValue("from:");
                  searchInputRef.current?.focus();
                }}
                className="onicord-context-menu-item onicord-context-menu-item-default justify-start gap-2 group"
              >
                <code className="text-onicord-accent group-hover:text-onicord-on-accent font-semibold bg-onicord-accent/10 group-hover:bg-onicord-on-accent/15 px-1.5 py-0.5 rounded text-xs">from:</code>
                <span className="text-xs truncate">{t("chat.searchFilterFrom", "Filtrar por autor o apodo")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setInputValue("has:image ");
                  searchInputRef.current?.focus();
                }}
                className="onicord-context-menu-item onicord-context-menu-item-default justify-start gap-2 group"
              >
                <code className="text-onicord-accent group-hover:text-onicord-on-accent font-semibold bg-onicord-accent/10 group-hover:bg-onicord-on-accent/15 px-1.5 py-0.5 rounded text-xs">has:image</code>
                <span className="text-xs truncate">{t("chat.searchFilterImage", "Solo fotos e imágenes")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setInputValue("has:file ");
                  searchInputRef.current?.focus();
                }}
                className="onicord-context-menu-item onicord-context-menu-item-default justify-start gap-2 group"
              >
                <code className="text-onicord-accent group-hover:text-onicord-on-accent font-semibold bg-onicord-accent/10 group-hover:bg-onicord-on-accent/15 px-1.5 py-0.5 rounded text-xs">has:file</code>
                <span className="text-xs truncate">{t("chat.searchFilterFile", "Archivos y documentos")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setInputValue("has:link ");
                  searchInputRef.current?.focus();
                }}
                className="onicord-context-menu-item onicord-context-menu-item-default justify-start gap-2 group"
              >
                <code className="text-onicord-accent group-hover:text-onicord-on-accent font-semibold bg-onicord-accent/10 group-hover:bg-onicord-on-accent/15 px-1.5 py-0.5 rounded text-xs">has:link</code>
                <span className="text-xs truncate">{t("chat.searchFilterLink", "Mensajes con enlaces web")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setInputValue("in:");
                  searchInputRef.current?.focus();
                }}
                className="onicord-context-menu-item onicord-context-menu-item-default justify-start gap-2 group"
              >
                <code className="text-onicord-accent group-hover:text-onicord-on-accent font-semibold bg-onicord-accent/10 group-hover:bg-onicord-on-accent/15 px-1.5 py-0.5 rounded text-xs">in:</code>
                <span className="text-xs truncate">{t("chat.searchFilterIn", "Buscar en canal específico")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setInputValue('""');
                  searchInputRef.current?.focus();
                }}
                className="onicord-context-menu-item onicord-context-menu-item-default justify-start gap-2 group"
              >
                <code className="text-onicord-accent group-hover:text-onicord-on-accent font-semibold bg-onicord-accent/10 group-hover:bg-onicord-on-accent/15 px-1.5 py-0.5 rounded text-xs">&quot;frase&quot;</code>
                <span className="text-xs truncate">{t("chat.searchFilterPhrase", "Coincidencia exacta")}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {showAiCopilotButton && onToggleAiCopilot && (
        <Tooltip content={t("aiCopilot.title", "Copiloto IA")} side="bottom">
          <button
            type="button"
            onClick={onToggleAiCopilot}
            className={`h-12 w-12 rounded-full border transition-colors cursor-pointer shrink-0 flex items-center justify-center ${
              isAiCopilotOpen
                ? "bg-onicord-accent/15 border-onicord-accent/50 text-onicord-accent"
                : "bg-onicord-base border-onicord-island hover:bg-onicord-hover text-onicord-muted hover:text-onicord-accent"
            }`}
            aria-label={t("aiCopilot.title", "Copiloto IA")}
          >
            <MaterialIcon name="auto_awesome" size="lg" />
          </button>
        </Tooltip>
      )}

      <Tooltip content={t("chat.pinnedMessages", "Mensajes Fijados")} side="bottom">
        <button
          type="button"
          onClick={() => {
            if (window.__ONICORD_DEMO__) return;
            window.dispatchEvent(new CustomEvent("onicord:open-pinned-modal"));
          }}
          className="h-12 w-12 rounded-full bg-onicord-base border border-onicord-island hover:bg-onicord-hover text-onicord-muted hover:text-onicord-accent transition-colors cursor-pointer shrink-0 flex items-center justify-center"
        >
          <MaterialIcon name="push_pin" size="lg" />
        </button>
      </Tooltip>
    </div>
  );
}
