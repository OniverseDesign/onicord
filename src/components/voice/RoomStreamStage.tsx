import React, { type Dispatch, type SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import StreamDisplay, { MultiStreamDisplay } from "./StreamDisplay";

interface VoiceMemberDisplayItem {
  peerId?: string | null;
  nickname?: string | null;
  [key: string]: unknown;
}

interface RoomStreamStageProps {
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  activeStreamUserId?: string | null;
  isStreamFloating: boolean;
  isStreamFullscreen: boolean;
  setIsStreamFloating: Dispatch<SetStateAction<boolean>>;
  setIsStreamFullscreen: Dispatch<SetStateAction<boolean>>;
  voiceMembersDisplay?: VoiceMemberDisplayItem[];
  onStopScreenShare?: () => void;
  onResetRemoteStream?: () => void;
  isMultiStreamMode?: boolean;
  multiStreamEntries?: unknown[];
  activeMultiAudioPeerId?: string | null;
  onSelectMultiAudioPeer?: (peerId: string) => void;
  onCloseMultiStream?: () => void;
  localStreamMode?: string;
  isLocalWebcamActive?: boolean;
  isWebcamBusy?: boolean;
  webcamPosition?: string;
  webcamMirror?: boolean;
  onToggleLocalWebcam?: (() => void) | null;
  onChangeWebcamPosition?: ((pos: string) => void) | null;
  onToggleWebcamMirror?: (() => void) | null;
}

export default function RoomStreamStage({
  localStream,
  remoteStream,
  activeStreamUserId,
  isStreamFloating,
  isStreamFullscreen,
  setIsStreamFloating,
  setIsStreamFullscreen,
  voiceMembersDisplay = [],
  onStopScreenShare,
  onResetRemoteStream,
  isMultiStreamMode = false,
  multiStreamEntries = [],
  activeMultiAudioPeerId = null,
  onSelectMultiAudioPeer,
  onCloseMultiStream,
  localStreamMode = "screen",
  isLocalWebcamActive = false,
  isWebcamBusy = false,
  webcamPosition = "bottom-right",
  webcamMirror = true,
  onToggleLocalWebcam = null,
  onChangeWebcamPosition = null,
  onToggleWebcamMirror = null,
}: RoomStreamStageProps) {
  const { t } = useTranslation();

  const isMini = isStreamFloating && !isStreamFullscreen;
  const isFullscreen = isStreamFullscreen;

  const handleToggleFullscreen = () => {
    if (isFullscreen) {
      setIsStreamFullscreen(false);
      window.electronAPI?.setFullscreen?.(false);
    } else {
      setIsStreamFloating(false);
      setIsStreamFullscreen(true);
      window.electronAPI?.setFullscreen?.(true);
    }
  };

  const handleToggleSize = () => {
    if (isFullscreen) {
      setIsStreamFullscreen(false);
      window.electronAPI?.setFullscreen?.(false);
      setIsStreamFloating(true);
    } else {
      setIsStreamFloating((prev) => !prev);
    }
  };

  if (isMultiStreamMode && multiStreamEntries.length > 0) {
    const handleStopWatchingMulti = () => {
      if (isFullscreen) {
        setIsStreamFullscreen(false);
        window.electronAPI?.setFullscreen?.(false);
      }
      setIsStreamFloating(false);
      onCloseMultiStream?.();
    };

    return (
      <MultiStreamDisplay
        streams={multiStreamEntries as Parameters<typeof MultiStreamDisplay>[0]["streams"]}
        activeAudioId={activeMultiAudioPeerId}
        onSelectAudio={onSelectMultiAudioPeer as Parameters<typeof MultiStreamDisplay>[0]["onSelectAudio"]}
        onStopWatching={handleStopWatchingMulti}
        isMini={isMini}
        isFullscreen={isFullscreen}
        onToggleFullscreen={handleToggleFullscreen}
        onToggleSize={handleToggleSize}
      />
    );
  }

  const hasStream = Boolean(localStream || remoteStream);
  if (!hasStream) return null;

  const currentStream = activeStreamUserId ? remoteStream : (remoteStream || localStream);
  const isLocal = !activeStreamUserId && !remoteStream;
  const streamAuthorName = !isLocal
    ? voiceMembersDisplay.find((m) => m.peerId === activeStreamUserId)?.nickname
    : t("common.you");

  const handleStopStream = () => {
    if (isFullscreen) {
      setIsStreamFullscreen(false);
      window.electronAPI?.setFullscreen?.(false);
    }
    if (remoteStream) {
      onResetRemoteStream?.();
    } else {
      onStopScreenShare?.();
      window.electronAPI?.setStreaming?.(false);
    }
  };

  return (
    <StreamDisplay
      localStream={currentStream}
      isLocal={isLocal}
      streamAuthorName={streamAuthorName ?? undefined}
      onStopStream={handleStopStream}
      isMini={isMini}
      isFullscreen={isFullscreen}
      onToggleFullscreen={handleToggleFullscreen}
      onToggleSize={handleToggleSize}
      localStreamMode={localStreamMode as Parameters<typeof StreamDisplay>[0]["localStreamMode"]}
      isLocalWebcamActive={isLocalWebcamActive}
      isWebcamBusy={isWebcamBusy}
      webcamPosition={webcamPosition as Parameters<typeof StreamDisplay>[0]["webcamPosition"]}
      webcamMirror={webcamMirror}
      onToggleLocalWebcam={isLocal ? onToggleLocalWebcam ?? undefined : undefined}
      onChangeWebcamPosition={isLocal ? (onChangeWebcamPosition as Parameters<typeof StreamDisplay>[0]["onChangeWebcamPosition"]) : undefined}
      onToggleWebcamMirror={isLocal ? onToggleWebcamMirror ?? undefined : undefined}
    />
  );
}
