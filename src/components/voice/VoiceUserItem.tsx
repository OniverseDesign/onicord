import type { DragEvent, MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import UserListItem from "../ui/UserListItem";
import MaterialIcon from "../icons/MaterialIcon";

export interface VoiceUserItemProps {
  userId?: string | null;
  peerId?: string | null;
  channelId?: string | null;
  nickname?: string;
  avatar?: string | null;
  muted?: boolean;
  deafened?: boolean;
  isSelf?: boolean;
  isStreaming?: boolean;
  isSpeaking?: boolean;
  activity?: unknown;
  nameColor?: string | null;
  connectionType?: string;
  onContextMenu?: (e: MouseEvent<HTMLElement>) => void;
  onJoinStream?: (peerId: string | null | undefined) => void;
  draggable?: boolean;
  onDragStart?: ((e: DragEvent<HTMLLIElement>) => void) | null;
  hideAvatar?: boolean;
}

export default function VoiceUserItem({
  userId,
  peerId,
  channelId,
  nickname,
  avatar,
  muted,
  deafened,
  isSelf,
  isStreaming,
  isSpeaking,
  activity, 
  nameColor,
  connectionType,
  onContextMenu,
  onJoinStream,
  draggable = false,
  onDragStart = null,
  hideAvatar = false,
}: VoiceUserItemProps) {
  const { t } = useTranslation();
  const showRedBorder = muted || deafened;
  const status = showRedBorder ? "muted" : "voice";

  const rightIcons = (
    <div className="flex shrink-0 items-center gap-1.5 pl-2 z-20">
      {isStreaming && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (!isSelf && onJoinStream) onJoinStream(peerId);
          }}
          className={
            isSelf
              ? "flex items-center gap-1 px-1.5 py-0.5 rounded text-2xs font-bold uppercase tracking-wider text-onicord-text cursor-default select-none"
              : "onicord-live-badge-interactive"
          }
          title={
            isSelf ? t("voice.liveStream") : t("common.understood")
          }
        >
          <MaterialIcon name="videocam" size="base" />
        </button>
      )}
      {muted && (
        <div className="flex items-center text-onicord-danger shrink-0">
          <MaterialIcon name="mic_off" size="base" />
        </div>
      )}
      {deafened && (
        <div className="flex items-center text-onicord-danger shrink-0">
          <MaterialIcon name="headset_mic" size="base" />
        </div>
      )}
    </div>
  );

  return (
    <li
      data-voice-user-key={String(userId || peerId || "")}
      draggable={draggable}
      onDragStart={
        draggable
          ? (e) => {
              if (onDragStart) {
                onDragStart(e);
              } else {
                e.dataTransfer.setData(
                  "application/onicord-voice-user",
                  JSON.stringify({
                    userId,
                    peerId,
                    channelId,
                    nickname,
                    isSelf,
                  })
                );
                e.dataTransfer.effectAllowed = "move";
              }
            }
          : undefined
      }
      className={draggable ? "cursor-grab active:cursor-grabbing select-none" : ""}
    >
      <UserListItem
        as="div"
        nickname={nickname}
        avatar={avatar}
        status={status}
        isSpeaking={isSpeaking}
        isSelf={isSelf}
        activity={null}
        avatarSize="sm"
        showStatusDot={false} 
        rightSlot={rightIcons}
        onContextMenu={onContextMenu}
        nameColor={nameColor}
        showFlame={false}
        hideAvatar={hideAvatar}
      />
    </li>
  );
}
