import React, { useState, useMemo, useCallback, useEffect, type MutableRefObject, type RefObject, type UIEvent } from "react";
import { useTranslation } from "react-i18next";
import { useVirtualizer } from "@tanstack/react-virtual";
import MaterialIcon from "../../icons/MaterialIcon";
import Heading from "../../ui/Heading";
import ChatMessageItem from "../ChatMessageItem";
import ForumPostCard from "./ForumPostCard";
import ChatLoadingSkeleton, { TopHistoryLoadingSkeleton } from "./ChatLoadingSkeleton";
import { buildPeerLookup, resolveAuthorDisplay } from "../../../lib/profileUtils";
import { useAnimatedMount } from "../../../hooks/useAnimatedMount";
import type {
  AppChatMessage,
  AppMember,
  AppProfile,
  AppRole,
  AppServer,
  FileProgressMap,
} from "../../../types/domain";

interface ChatMessageListProps {
  mainStreamMessages?: AppChatMessage[];
  messages?: AppChatMessage[];
  firstUnreadIndex?: number;
  loading?: boolean;
  isForum?: boolean;
  channelId?: string | null;
  channelName?: string;
  roomCode?: string;
  profile?: AppProfile | null;
  peers?: AppMember[];
  server?: AppServer | null;
  fileProgress?: FileProgressMap;
  chatContainerRef: RefObject<HTMLDivElement>;
  bottomRef: RefObject<HTMLDivElement>;
  virtualizerRef?: MutableRefObject<unknown>;
  handleChatScroll?: (e: UIEvent<HTMLDivElement>) => void;
  isScrollingUpLoading?: boolean;
  showScrollBottom?: boolean;
  onScrollToBottom?: (behavior?: ScrollBehavior) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onDownloadFile?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onCancelDownload?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onOpenDeleteModal?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onContextMenu?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onShowAlert?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onOpenPreview?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onToggleReaction?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onForwardClick?: (...args: any[]) => void;
  onOpenThread?: (msg: AppChatMessage) => void;
  onJumpToMessage?: (targetChannelId: string | null, targetMsgId?: string | null) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onPluginAction?: (...args: any[]) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onReplyClick?: (...args: any[]) => void;
  onSelectTag?: (tag: string) => void;
  searchQuery?: string;
}

const EMPTY_PARTICIPANTS: Array<{ avatar?: string | null; nickname?: string | null }> = [];
const SKELETON_SHOW_DELAY_MS = 150;

export function isSameDay(ts1: number | string | null | undefined, ts2: number | string | null | undefined): boolean {
  if (!ts1 || !ts2) return false;
  const d1 = new Date(ts1);
  const d2 = new Date(ts2);
  return (
    d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate()
  );
}

export function formatDateDivider(ts: number | string | Date): string {
  return new Date(ts).toLocaleDateString("es", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export default function ChatMessageList({
  mainStreamMessages = [],
  messages = [],
  firstUnreadIndex = -1,
  loading = false,
  isForum = false,
  channelId,
  channelName,
  roomCode,
  profile,
  peers,
  server,
  fileProgress,
  chatContainerRef,
  bottomRef,
  virtualizerRef,
  handleChatScroll,
  isScrollingUpLoading,
  showScrollBottom = false,
  onScrollToBottom,
  onDownloadFile,
  onCancelDownload,
  onOpenDeleteModal,
  onContextMenu,
  onShowAlert,
  onOpenPreview,
  onToggleReaction,
  onForwardClick,
  onOpenThread,
  onJumpToMessage,
  onPluginAction,
  onReplyClick,
  onSelectTag,
  searchQuery,
}: ChatMessageListProps) {
  const { t } = useTranslation();
  const [delayedLoading, setDelayedLoading] = useState<boolean>(false);

  useEffect(() => {
    if (!loading) {
      setDelayedLoading(false);
      return;
    }
    const timer = setTimeout(() => setDelayedLoading(true), SKELETON_SHOW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [loading]);

  const { shouldRender: showSkeleton, isAnimatingOut: isSkeletonFadingOut } = useAnimatedMount(delayedLoading, 200);

  const userRoleColorMap = useMemo(() => {
    if (!server?.roles || !server?.userRoles) return new Map<string, string>();
    const roleOrderMap = new Map(server.roles.map((r, i) => [r.id, { role: r, order: i }]));
    const colorMap = new Map<string, string>();
    for (const [userId, uRoles] of Object.entries(server.userRoles)) {
      const roleIds = Array.isArray(uRoles) ? uRoles : [uRoles];
      const matched = roleIds
        .map((id) => roleOrderMap.get(id))
        .filter((entry): entry is { role: AppRole; order: number } => Boolean(entry))
        .sort((a, b) => a.order - b.order);
      if (matched.length > 0 && matched[0].role?.color) {
        colorMap.set(userId, matched[0].role.color);
      }
    }
    return colorMap;
  }, [server?.roles, server?.userRoles]);

  const peersLookup = useMemo(() => buildPeerLookup(peers as never), [peers]);

  // Precompute thread replies count map and participants map in a single pass O(M) across messages
  // to avoid O(N * M) JSON parse loops inside each card
  const { threadRepliesCountMap, threadParticipantsMap } = useMemo(() => {
    const countMap = new Map<string, number>();
    const participantsByParent = new Map<string, Map<string, { avatar?: string | null; nickname?: string | null }>>();
    if (!Array.isArray(messages) || messages.length === 0) {
      return {
        threadRepliesCountMap: countMap,
        threadParticipantsMap: new Map<string, Array<{ avatar?: string | null; nickname?: string | null }>>(),
      };
    }

    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (!m) continue;

      let parentId: string | null = m.threadParentId || null;
      if (!parentId && typeof m.text === "string" && m.text.includes('"threadParentId"')) {
        try {
          const parsed = JSON.parse(m.text);
          parentId = parsed?.threadParentId || null;
          if (!parentId && typeof parsed?.body === "string" && parsed.body.includes('"threadParentId"')) {
            const inner = JSON.parse(parsed.body);
            parentId = inner?.threadParentId || null;
          }
        } catch {}
      }

      if (parentId && parentId !== m.id) {
        countMap.set(parentId, (countMap.get(parentId) || 0) + 1);
        let userMap = participantsByParent.get(parentId);
        if (!userMap) {
          userMap = new Map();
          participantsByParent.set(parentId, userMap);
        }
        const authorKey = m.authorId || "";
        if (!userMap.has(authorKey)) {
          userMap.set(
            authorKey,
            resolveAuthorDisplay(m.authorId, profile as never, peersLookup as never, m as never, server as never)
          );
        }
      }
    }

    const finalParticipantsMap = new Map<string, Array<{ avatar?: string | null; nickname?: string | null }>>();
    for (const [parentId, userMap] of participantsByParent.entries()) {
      finalParticipantsMap.set(parentId, Array.from(userMap.values()));
    }

    return {
      threadRepliesCountMap: countMap,
      threadParticipantsMap: finalParticipantsMap,
    };
  }, [messages, profile, peersLookup, server]);

  const rowVirtualizer = useVirtualizer({
    count: mainStreamMessages.length,
    getScrollElement: () => chatContainerRef.current,
    estimateSize: () => (isForum ? 140 : 76),
    overscan: 10,
    getItemKey: (index) => {
      const msg = mainStreamMessages[index];
      return msg?.clientTempId || msg?.id || index;
    },
    anchorTo: isForum ? "start" : "end",
    followOnAppend: isForum ? false : true,
    scrollEndThreshold: 40,
  });

  useEffect(() => {
    if (virtualizerRef) {
      virtualizerRef.current = rowVirtualizer;
    }
    return () => {
      if (virtualizerRef) {
        virtualizerRef.current = null;
      }
    };
  }, [rowVirtualizer, virtualizerRef]);

  const handleScrollButtonClick = useCallback(() => {
    if (isForum) {
      if (rowVirtualizer && mainStreamMessages.length > 0) {
        rowVirtualizer.scrollToOffset(0, { behavior: "smooth" });
      }
      onScrollToBottom?.("smooth");
    } else {
      if (rowVirtualizer && mainStreamMessages.length > 0) {
        rowVirtualizer.scrollToEnd({ behavior: "smooth" });
      }
      onScrollToBottom?.("smooth");
    }
  }, [isForum, rowVirtualizer, mainStreamMessages.length, onScrollToBottom]);

  const handleJumpToMessageLocal = useCallback(
    (targetChannelId: string | null, targetMsgId?: string | null) => {
      const targetId = targetMsgId || targetChannelId;
      if (targetChannelId && targetChannelId !== channelId) {
        onJumpToMessage?.(targetChannelId, targetMsgId);
        return;
      }
      const idx = mainStreamMessages.findIndex(
        (m) => (m.id && m.id === targetId) || (m.clientTempId && m.clientTempId === targetId)
      );
      if (idx !== -1) {
        rowVirtualizer.scrollToIndex(idx, { align: "center", behavior: "smooth" });
        setTimeout(() => {
          const el = document.getElementById(`msg-${targetId}`);
          if (el) {
            el.classList.add("onicord-highlight-flash");
            setTimeout(() => el.classList.remove("onicord-highlight-flash"), 2000);
          }
        }, 150);
      } else {
        onJumpToMessage?.(targetChannelId, targetMsgId);
      }
    },
    [channelId, mainStreamMessages, onJumpToMessage, rowVirtualizer]
  );

  useEffect(() => {
    const onJumpEvent = (e: Event) => {
      const { channelId: targetCh, messageId } = (e as CustomEvent<{ channelId?: string; messageId?: string }>).detail || {};
      if (!messageId) return;
      handleJumpToMessageLocal(targetCh || null, messageId);
    };
    window.addEventListener("onicord:jump-to-message", onJumpEvent);
    return () => window.removeEventListener("onicord:jump-to-message", onJumpEvent);
  }, [handleJumpToMessageLocal]);

  return (
    <div className="flex-1 min-h-0 relative flex w-full overflow-hidden">
      <div className="flex-1 min-h-0 relative flex flex-col w-full">
        {/* Gradient shadow overlays */}
        <div className="absolute top-0 left-0 right-0 h-4 bg-gradient-to-b from-onicord-base via-onicord-base/70 to-transparent pointer-events-none z-20" />

        <div
          key={channelId || "default-channel"}
          ref={chatContainerRef}
          onScroll={handleChatScroll}
          className="w-full h-full overflow-y-auto minimal-scrollbar onicord-animate-view-in relative"
        >
          {showSkeleton && (
            <div
              className={`w-full ${
                isSkeletonFadingOut
                  ? "absolute inset-0 z-10 pointer-events-none transition-opacity duration-normal opacity-0 bg-onicord-base"
                  : "min-h-full"
              }`}
            >
              <ChatLoadingSkeleton isForum={isForum} isFadingOut={isSkeletonFadingOut} />
            </div>
          )}

          {(!loading || isSkeletonFadingOut) && (
            messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-8 py-16 text-center select-none animate-fade-in">
                {channelId?.startsWith("dm_") ? (
                  <>
                    <div className="onicord-channel-welcome-icon">
                      <MaterialIcon name="person" size="3xl" className="text-onicord-text" />
                    </div>
                    <Heading level={2} size="2xl">
                      {t("chat.dmWelcomeTitle", { name: channelName })}
                    </Heading>
                    <p className="mt-2 max-w-md text-sm text-onicord-muted">
                      {t("chat.dmWelcomeDesc", { name: channelName })}
                    </p>
                  </>
                ) : isForum ? (
                  <>
                    <div className="onicord-channel-welcome-icon">
                      <MaterialIcon name="forum" size="3xl" className="text-onicord-accent" />
                    </div>
                    <Heading level={2} size="2xl">
                      {t("chat.forumWelcomeTitle", {
                        defaultValue: `¡Te damos la bienvenida al foro #${channelName || "foro"}!`,
                        name: channelName || "foro",
                      })}
                    </Heading>
                    <p className="mt-2 max-w-md text-sm text-onicord-muted">
                      {t("chat.forumWelcomeDesc", "Crea la primera publicación o debate usando el compositor inferior.")}
                    </p>
                  </>
                ) : (
                  <>
                    <div className="onicord-channel-welcome-icon">
                      <span className="text-3xl font-semibold text-onicord-text">
                        #
                      </span>
                    </div>
                    <Heading level={2} size="2xl">
                      {t("chat.channelWelcomeTitle", { name: channelName || "general" })}
                    </Heading>
                    <p className="mt-2 max-w-md text-sm text-onicord-muted">
                      {t("chat.channelWelcomeDesc")}{" "}
                      <span className="font-mono text-onicord-text">{roomCode}</span>
                    </p>
                  </>
                )}
              </div>
            ) : (
              <div className="relative w-full">
                {isScrollingUpLoading && <TopHistoryLoadingSkeleton />}
                <ul
                  className={`${isForum ? "py-6 px-2 sm:px-4 md:px-6 max-w-6xl mx-auto w-full" : "py-4"} relative w-full`}
                  style={{
                    height: `${rowVirtualizer.getTotalSize()}px`,
                  }}
                >
                  {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                    const idx = virtualRow.index;
                    const msg = mainStreamMessages[idx];
                    if (!msg) return null;
                    const prevMsg = idx > 0 ? mainStreamMessages[idx - 1] : null;
                    const showDivider =
                      !isForum && (!prevMsg || !isSameDay(msg.timestamp, prevMsg.timestamp));
                    const isUnreadStart = !isForum && idx === firstUnreadIndex;

                    return (
                      <li
                        key={virtualRow.key}
                        data-index={virtualRow.index}
                        ref={rowVirtualizer.measureElement}
                        className="w-full"
                        style={{
                          position: "absolute",
                          top: 0,
                          left: 0,
                          width: "100%",
                          transform: `translateY(${virtualRow.start}px)`,
                        }}
                      >
                        {(showDivider || isUnreadStart) && (
                          <div
                            className={`relative flex items-center my-4 select-none ${
                              showDivider ? "justify-center" : "justify-end"
                            }`}
                          >
                            <div className="absolute inset-0 flex items-center px-3">
                              <div
                                className={
                                  isUnreadStart
                                    ? "w-full h-[2px] rounded-full bg-onicord-accent"
                                    : "w-full border-t border-onicord-accent/20"
                                }
                              />
                            </div>
                            {showDivider && (
                              <span
                                className={`relative bg-onicord-base px-3 text-2xs font-semibold uppercase tracking-wider ${
                                  isUnreadStart
                                    ? "text-onicord-accent"
                                    : "text-onicord-accent/50"
                                }`}
                              >
                                {formatDateDivider(msg.timestamp ?? Date.now())}
                              </span>
                            )}
                            {isUnreadStart && (
                              <span
                                className={`${
                                  showDivider ? "absolute right-0" : "relative"
                                } bg-onicord-accent text-onicord-on-accent text-2xs font-bold uppercase tracking-wider px-2 py-0.5 mr-3 rounded-full leading-none shadow-xs`}
                              >
                                {t("chat.newMessagesBadge", "NUEVO")}
                              </span>
                            )}
                          </div>
                        )}

                        {isForum ? (
                          <ForumPostCard
                            msg={msg}
                            allMessages={messages}
                            threadRepliesCount={msg.id ? (threadRepliesCountMap.get(msg.id) || 0) : 0}
                            peersLookup={peersLookup as never}
                            profile={profile}
                            peers={peers}
                            server={server}
                            nameColor={userRoleColorMap.get(msg.authorId || "") || null}
                            fileProgress={fileProgress}
                            onDownloadFile={onDownloadFile}
                            onCancelDownload={onCancelDownload}
                            onOpenDeleteModal={onOpenDeleteModal}
                            onContextMenu={onContextMenu}
                            onOpenPreview={onOpenPreview}
                            onToggleReaction={onToggleReaction}
                            onForwardClick={onForwardClick}
                            onOpenThread={onOpenThread}
                            onSelectTag={onSelectTag}
                            searchQuery={searchQuery}
                          />
                        ) : (
                          <ChatMessageItem
                            msg={msg}
                            index={idx}
                            messages={mainStreamMessages}
                            allMessages={messages}
                            threadRepliesCount={msg.id ? (threadRepliesCountMap.get(msg.id) || 0) : 0}
                            precomputedThreadParticipants={(msg.id ? threadParticipantsMap.get(msg.id) : undefined) || EMPTY_PARTICIPANTS}
                            peersLookup={peersLookup as never}
                            showDivider={showDivider}
                            profile={profile}
                            peers={peers}
                            server={server}
                            fileProgress={fileProgress}
                            nameColor={userRoleColorMap.get(msg.authorId || "") || null}
                            onDownloadFile={onDownloadFile}
                            onCancelDownload={onCancelDownload}
                            onOpenDeleteModal={onOpenDeleteModal}
                            onContextMenu={onContextMenu}
                            onShowAlert={onShowAlert}
                            onOpenPreview={onOpenPreview}
                            onToggleReaction={onToggleReaction}
                            onForwardClick={onForwardClick}
                            onOpenThread={onOpenThread}
                            onJumpToMessage={handleJumpToMessageLocal as never}
                            onPluginAction={onPluginAction}
                            onReplyClick={onReplyClick}
                            searchQuery={searchQuery}
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          <div ref={bottomRef} className="h-4" />
        </div>

        <div className="absolute bottom-0 left-0 right-0 h-4 bg-gradient-to-t from-onicord-base via-onicord-base/70 to-transparent pointer-events-none z-20" />

        <button
          type="button"
          onClick={handleScrollButtonClick}
          tabIndex={showScrollBottom ? 0 : -1}
          className={`absolute bottom-4 right-6 z-30 inline-flex items-center gap-1 pl-3 pr-2 py-1 rounded-full bg-onicord-accent border border-onicord-accent/30 text-onicord-on-accent text-xs font-bold transition-all duration-relaxed ease-out cursor-pointer select-none shadow-xs ${
            showScrollBottom
              ? "opacity-100 translate-y-0 pointer-events-auto"
              : "opacity-0 translate-y-2 pointer-events-none"
          }`}
          title={isForum ? t("chat.jumpToTop", "Volver arriba") : t("chat.jumpToPresent", "Volver abajo")}
          aria-label={isForum ? t("chat.jumpToTop", "Volver arriba") : t("chat.jumpToPresent", "Volver abajo")}
        >
          <span>{isForum ? t("chat.jumpToTop", "Volver arriba") : t("chat.jumpToPresent", "Volver abajo")}</span>
          <MaterialIcon
            name={isForum ? "arrow_upward" : "arrow_downward"}
            size={16}
            weight={500}
            className="text-onicord-on-accent shrink-0"
          />
        </button>
      </div>
    </div>
  );
}
