import { useState, useEffect, useRef, useCallback } from "react";

export interface AnimatedMountState {
  shouldRender: boolean;
  isAnimatingOut: boolean;
}

export interface InternalCloseState {
  isClosing: boolean;
  triggerClose: () => void;
}

/**
 * Hook to coordinate smooth mount and unmount exit animations in UI components.
 */
export function useAnimatedMount(isOpen: boolean, durationMs = 150): AnimatedMountState {
  const [shouldRender, setShouldRender] = useState<boolean>(isOpen);
  const [isAnimatingOut, setIsAnimatingOut] = useState<boolean>(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Synchronous state adjustment when isOpen transitions to true
  if (isOpen && !shouldRender) {
    setShouldRender(true);
    setIsAnimatingOut(false);
  }

  useEffect(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }

    if (isOpen) {
      setShouldRender(true);
      setIsAnimatingOut(false);
    } else if (shouldRender) {
      setIsAnimatingOut(true);
      timeoutRef.current = setTimeout(() => {
        setShouldRender(false);
        setIsAnimatingOut(false);
      }, durationMs);
    }

    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, [isOpen, durationMs, shouldRender]);

  return { shouldRender, isAnimatingOut };
}

/**
 * Hook for components that initiate internal closing prior to notifying parent state.
 * Plays the exit animation before invoking the onClose callback.
 */
export function useInternalClose(
  onCloseCallback?: () => void,
  durationMs = 150
): InternalCloseState {
  const [isClosing, setIsClosing] = useState<boolean>(false);
  const closingRef = useRef<boolean>(false);

  const triggerClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setIsClosing(true);

    setTimeout(() => {
      onCloseCallback?.();
      closingRef.current = false;
      setIsClosing(false);
    }, durationMs);
  }, [onCloseCallback, durationMs]);

  useEffect(() => {
    return () => {
      closingRef.current = false;
      setIsClosing(false);
    };
  }, []);

  return { isClosing, triggerClose };
}
