import React, { lazy, Suspense, type Dispatch, type SetStateAction } from "react";
const AddonStageDisplay = lazy(() => import("./AddonStageDisplay"));

interface AddonStageData {
  url?: string;
  htmlContent?: string;
  [key: string]: unknown;
}

export interface AddonStageHostProps {
  activeStage?: AddonStageData | null;
  onCloseStage?: () => void;
  isStageFloating: boolean;
  isStageFullscreen: boolean;
  setIsStageFloating: Dispatch<SetStateAction<boolean>>;
  setIsStageFullscreen: Dispatch<SetStateAction<boolean>>;
  onShareToChat?: (...args: unknown[]) => void;
}

export default function AddonStageHost({
  activeStage,
  onCloseStage,
  isStageFloating,
  isStageFullscreen,
  setIsStageFloating,
  setIsStageFullscreen,
  onShareToChat,
}: AddonStageHostProps) {
  if (!activeStage || (!activeStage.url && !activeStage.htmlContent)) {
    return null;
  }

  const isMini = isStageFloating && !isStageFullscreen;
  const isFullscreen = isStageFullscreen;

  const handleClose = () => {
    if (isFullscreen) {
      setIsStageFullscreen(false);
      window.electronAPI?.setFullscreen?.(false);
    }
    onCloseStage?.();
  };

  const handleToggleFullscreen = () => {
    if (isFullscreen) {
      setIsStageFullscreen(false);
      window.electronAPI?.setFullscreen?.(false);
    } else {
      setIsStageFloating(false);
      setIsStageFullscreen(true);
      window.electronAPI?.setFullscreen?.(true);
    }
  };

  const handleToggleSize = () => {
    if (isFullscreen) {
      setIsStageFullscreen(false);
      window.electronAPI?.setFullscreen?.(false);
      setIsStageFloating(true);
    } else {
      setIsStageFloating((prev) => !prev);
    }
  };

  return (
    <Suspense fallback={null}>
      <AddonStageDisplay
        stageData={activeStage}
        onClose={handleClose}
        isMini={isMini}
        isFullscreen={isFullscreen}
        onToggleFullscreen={handleToggleFullscreen as never}
        onToggleSize={handleToggleSize as never}
        onShareToChat={onShareToChat as never}
      />
    </Suspense>
  );
}
