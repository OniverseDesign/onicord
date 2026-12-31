import { useEffect, useRef } from "react";
import { recordAppSession, triggerSupportToast } from "../lib/supportPrompt";

const INITIAL_DELAY_MS = 25000;

export function useSupportPrompt(): void {
  const recordedRef = useRef(false);
  const triggeredRef = useRef(false);

  useEffect(() => {
    if (!recordedRef.current) {
      recordedRef.current = true;
      recordAppSession();
    }

    const timer = setTimeout(() => {
      if (triggeredRef.current) return;
      const shown = triggerSupportToast({ force: false });
      if (shown) {
        triggeredRef.current = true;
      }
    }, INITIAL_DELAY_MS);

    return () => {
      clearTimeout(timer);
    };
  }, []);
}
