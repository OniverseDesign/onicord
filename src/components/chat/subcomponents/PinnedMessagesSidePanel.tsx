import { useTranslation } from "react-i18next";
import MaterialIcon from "../../icons/MaterialIcon";
import ChatMessageItem from "../ChatMessageItem";
import Tooltip from "../../ui/Tooltip";
import type { AppChatMessage, AppMember, AppProfile, AppServer } from "../../../types/domain";

interface PinnedMessagesSidePanelProps {
  pinnedMessages?: AppChatMessage[];
  onUnpinMessage?: (msgId: string) => void;
  onClose: () => void;
  profile?: AppProfile | null;
  peers?: AppMember[];
  server?: AppServer | null;
}

export default function PinnedMessagesSidePanel({
  pinnedMessages = [],
  onUnpinMessage,
  onClose,
  profile,
  peers,
  server,
}: PinnedMessagesSidePanelProps) {
  const { t } = useTranslation();

  const handleJumpToMessage = (msgId: string | undefined) => {
    if (!msgId) return;
    window.dispatchEvent(
      new CustomEvent("onicord:jump-to-message", { detail: { messageId: msgId } })
    );
  };

  return (
    <div className="flex flex-col h-full w-full min-h-0">
      <div className="flex items-center justify-between gap-2 px-4 py-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <MaterialIcon name="push_pin" size={20} className="text-onicord-accent" />
          <span className="font-semibold text-sm truncate">
            {t("chat.pinnedModalTitle", "Mensajes Fijados")}
          </span>
          <span className="text-xs px-2 py-0.5 rounded-full bg-onicord-accent/20 text-onicord-accent font-semibold">
            {pinnedMessages.length}
          </span>
        </div>
        <Tooltip content={t("common.close", "Cerrar")} side="bottom">
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-onicord-button text-onicord-muted hover:text-onicord-text hover:bg-onicord-surface/60 transition-all cursor-pointer shrink-0"
            aria-label={t("common.close", "Cerrar")}
          >
            <MaterialIcon name="close" size="base" />
          </button>
        </Tooltip>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-2.5">
        {pinnedMessages.length === 0 ? (
          <div className="py-12 text-center text-onicord-muted flex flex-col items-center gap-2">
            <MaterialIcon name="push_pin" size={32} className="opacity-40" />
            <p className="font-semibold text-sm">
              {t("chat.noPinnedMessages", "No hay mensajes fijados en este canal.")}
            </p>
            <p className="text-xs text-onicord-muted/70">
              {t("chat.pinMessageTip", "Haz clic secundario sobre un mensaje para fijarlo aquí.")}
            </p>
          </div>
        ) : (
          pinnedMessages.map((msg) => (
            <div
              key={msg.id}
              onClick={() => handleJumpToMessage(msg.id)}
              className="relative group bg-onicord-mantle/70 border border-onicord-island rounded-onicord-inner pt-2 pb-3 pr-3 flex items-start justify-between gap-3 hover:border-onicord-accent/50 hover:bg-onicord-surface/60 transition-all cursor-pointer select-none"
            >
              <div className="flex-1 min-w-0 pointer-events-none">
                <ChatMessageItem
                  msg={msg}
                  isReplyPreview={true}
                  disableThreadAction={true}
                  profile={profile}
                  peers={peers}
                  server={server}
                />
              </div>
              <Tooltip content={t("chat.unpin", "Desfijar")} side="bottom">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (msg.id) onUnpinMessage?.(msg.id);
                  }}
                  className="w-8 h-8 flex items-center justify-center rounded-onicord-button text-onicord-danger hover:bg-onicord-danger hover:text-onicord-text opacity-70 hover:opacity-100 transition-all cursor-pointer shrink-0 mt-1"
                  aria-label={t("chat.unpin", "Desfijar")}
                >
                  <MaterialIcon name="keep_off" size="base" />
                </button>
              </Tooltip>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
