import React, { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/cn";

export interface TooltipProps {
  /** Target trigger element. */
  children: React.ReactNode;
  /** Tooltip text or node. */
  content?: React.ReactNode;
  /** Placement relative to trigger. */
  side?: "top" | "bottom" | "left" | "right";
  /** Cross-axis alignment. */
  align?: "start" | "center" | "end";
  /** Delay in ms before appearing. */
  delay?: number;
  /** Whether tooltip is disabled. */
  disabled?: boolean;
  /** Additional styles for the tooltip bubble. */
  className?: string;
}

interface TriggerChildProps {
  onMouseEnter?: (e: React.MouseEvent) => void;
  onMouseLeave?: (e: React.MouseEvent) => void;
  onPointerDown?: (e: React.PointerEvent) => void;
  ref?: React.Ref<HTMLElement>;
}

/**
 * Custom Onicord Tooltip component.
 */
export default function Tooltip({
  children,
  content,
  side = "right",
  align = "center",
  delay = 120,
  disabled = false,
  className = "",
}: TooltipProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const calculatePosition = useCallback(() => {
    if (!triggerRef.current || !tooltipRef.current) return;

    const triggerRect = triggerRef.current.getBoundingClientRect();
    const tooltipRect = tooltipRef.current.getBoundingClientRect();
    const offset = 10; // Distance between trigger and tooltip
    const margin = 8; // Margin from viewport edges

    let top = 0;
    let left = 0;

    switch (side) {
      case "right":
        left = triggerRect.right + offset;
        if (align === "start") {
          top = triggerRect.top;
        } else if (align === "end") {
          top = triggerRect.bottom - tooltipRect.height;
        } else {
          top = triggerRect.top + (triggerRect.height - tooltipRect.height) / 2;
        }
        break;

      case "left":
        left = triggerRect.left - tooltipRect.width - offset;
        if (align === "start") {
          top = triggerRect.top;
        } else if (align === "end") {
          top = triggerRect.bottom - tooltipRect.height;
        } else {
          top = triggerRect.top + (triggerRect.height - tooltipRect.height) / 2;
        }
        break;

      case "top":
        top = triggerRect.top - tooltipRect.height - offset;
        if (align === "start") {
          left = triggerRect.left;
        } else if (align === "end") {
          left = triggerRect.right - tooltipRect.width;
        } else {
          left = triggerRect.left + (triggerRect.width - tooltipRect.width) / 2;
        }
        break;

      case "bottom":
      default:
        top = triggerRect.bottom + offset;
        if (align === "start") {
          left = triggerRect.left;
        } else if (align === "end") {
          left = triggerRect.right - tooltipRect.width;
        } else {
          left = triggerRect.left + (triggerRect.width - tooltipRect.width) / 2;
        }
        break;
    }

    // Keep within window boundaries
    const maxLeft = window.innerWidth - tooltipRect.width - margin;
    const maxTop = window.innerHeight - tooltipRect.height - margin;

    left = Math.max(margin, Math.min(left, maxLeft));
    top = Math.max(margin, Math.min(top, maxTop));

    setCoords({ top, left });
  }, [side, align]);

  const handleMouseEnter = useCallback(() => {
    if (disabled || !content) return;
    clearTimer();
    timerRef.current = setTimeout(() => {
      setIsOpen(true);
    }, delay);
  }, [clearTimer, content, delay, disabled]);

  const handleMouseLeave = useCallback(() => {
    clearTimer();
    setIsOpen(false);
  }, [clearTimer]);

  useEffect(() => {
    if (disabled) {
      clearTimer();
      setIsOpen(false);
    }
  }, [disabled, clearTimer]);

  useEffect(() => {
    if (isOpen) {
      calculatePosition();
      // Recalculate on window resize or scroll
      window.addEventListener("resize", calculatePosition);
      window.addEventListener("scroll", calculatePosition, true);
      return () => {
        window.removeEventListener("resize", calculatePosition);
        window.removeEventListener("scroll", calculatePosition, true);
      };
    }
  }, [isOpen, calculatePosition]);

  useEffect(() => {
    return () => clearTimer();
  }, [clearTimer]);

  // Clone single React element child to intercept mouse handlers without adding extra wrapper DOM nodes
  let triggerElement = children;
  if (React.isValidElement<TriggerChildProps>(children)) {
    const childWithRef = children as React.ReactElement<TriggerChildProps> & {
      ref?: React.Ref<HTMLElement>;
    };
    triggerElement = React.cloneElement(childWithRef, {
      ref: (node: HTMLElement | null) => {
        triggerRef.current = node;
        const existingRef = childWithRef.ref;
        if (typeof existingRef === "function") existingRef(node);
        else if (existingRef && typeof existingRef === "object") {
          (existingRef as React.MutableRefObject<HTMLElement | null>).current = node;
        }
      },
      onMouseEnter: (e: React.MouseEvent) => {
        childWithRef.props?.onMouseEnter?.(e);
        handleMouseEnter();
      },
      onMouseLeave: (e: React.MouseEvent) => {
        childWithRef.props?.onMouseLeave?.(e);
        handleMouseLeave();
      },
      onPointerDown: (e: React.PointerEvent) => {
        childWithRef.props?.onPointerDown?.(e);
        handleMouseLeave();
      },
    });
  } else {
    triggerElement = (
      <span
        ref={triggerRef}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onPointerDown={handleMouseLeave}
        className="inline-flex"
      >
        {children}
      </span>
    );
  }

  return (
    <>
      {triggerElement}
      {isOpen &&
        !disabled &&
        Boolean(content) &&
        createPortal(
          <div
            ref={tooltipRef}
            style={{
              position: "fixed",
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              zIndex: "var(--z-tooltip, 80)",
              pointerEvents: "none",
            }}
            className={cn(
              "onicord-tooltip select-none px-2.5 py-1.5 text-xs font-semibold text-onicord-text",
              "bg-onicord-mantle/95 backdrop-blur-onicord-popover border border-onicord-island rounded-onicord-button shadow-2xl",
              "onicord-animate-popup-in max-w-xs break-words tracking-wide flex items-center gap-1.5",
              className
            )}
          >
            {content}
          </div>,
          document.body
        )}
    </>
  );
}
