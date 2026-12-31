import React from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/cn";
import { useInternalClose } from "../../hooks/useAnimatedMount";

export interface DeleteStickerItem {
  id: string;
  name?: string;
  base64?: string;
}

export interface DeleteStickerModalProps {
  sticker?: DeleteStickerItem | null;
  onClose: () => void;
  onConfirm: () => void;
}

export default function DeleteStickerModal({
  sticker,
  onClose,
  onConfirm,
}: DeleteStickerModalProps) {
  const { isClosing, triggerClose } = useInternalClose(onClose, 140);
  if (!sticker) return null;

  return createPortal(
    <div
      className={cn("onicord-modal-backdrop", isClosing && "onicord-animate-backdrop-out")}
      onClick={triggerClose}
    >
      <div
        className={cn("onicord-modal-card-destructive", isClosing && "onicord-animate-modal-out")}
        onClick={(e) => e.stopPropagation()}
      >
        {}
        <div className="mb-4">
          <h2 className="text-xl font-bold text-onicord-text leading-tight">
            Delete sticker
          </h2>
        </div>

        {}
        <div className="flex-1 space-y-4">
          <p className="text-base leading-normal text-onicord-subtext text-left">
            Are you sure you want to delete{" "}
            <span className="font-semibold text-onicord-text">
              &ldquo;{sticker.name || "this sticker"}&rdquo;
            </span>{" "}
            from your local library?
          </p>

          <div className="onicord-modal-preview-box">
            <div className="w-14 h-14 bg-onicord-tint/5 rounded-onicord-button p-2 flex items-center justify-center border border-onicord-tint/[0.02]">
              <img
                src={sticker.base64}
                alt=""
                className="max-w-full max-h-full object-contain pointer-events-none"
              />
            </div>
            <div className="flex flex-col min-w-0 text-left">
              <span className="font-semibold text-onicord-text truncate text-sm">
                {sticker.name || "Local Sticker"}
              </span>
              <span className="font-mono text-xs text-onicord-muted tracking-tight uppercase">
                ID: {sticker.id}
              </span>
            </div>
          </div>

          <div className="onicord-modal-warning-box text-left">
            <strong className="block text-onicord-danger text-xs uppercase font-bold tracking-wider mb-1">
              Advertencia:
            </strong>
            This action will delete the physical file from the disk. If you need it
            again, you must re-import it or save it from the chat if
            a peer sends it again.
          </div>
        </div>

        <div className="pt-6 flex items-center justify-end gap-6">
          <button type="button" onClick={triggerClose} className="onicord-btn-text">
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="onicord-btn-destructive"
          >
            Delete sticker
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
