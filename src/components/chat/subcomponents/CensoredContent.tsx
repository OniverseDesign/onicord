import React, { useState, useCallback } from "react";

export interface CensoredContentProps {
  /** Original content to reveal */
  children: React.ReactNode;
  /** Visual masking style */
  mask?: "block" | "asterisks";
  /** Optional explicit mask string for "asterisks" mode */
  maskText?: string;
  /** Accessible label / tooltip */
  label?: string;
  /** Extra classes */
  className?: string;
}

/**
 * Shared component for hiding sensitive content (Spoilers and AutoMod censorship).
 * - Hover reveals temporarily on desktop.
 * - Click / Enter / Space toggles persistent reveal (accessibility & touch).
 */
export default function CensoredContent({
  children,
  mask = "block",
  maskText = "****",
  label,
  className = "",
}: CensoredContentProps) {
  const [isRevealed, setIsRevealed] = useState(false);
  const [isHovered, setIsHovered] = useState(false);

  const visible = isRevealed || isHovered;

  const handleToggle = useCallback((e: React.MouseEvent<HTMLSpanElement>) => {
    e.stopPropagation();
    setIsRevealed((prev) => !prev);
  }, []);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLSpanElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      setIsRevealed((prev) => !prev);
    }
  }, []);

  const defaultLabel =
    mask === "asterisks"
      ? "Censurado por AutoMod (pasa el cursor o haz clic para revelar)"
      : "Spoiler (pasa el cursor o haz clic para revelar)";

  if (mask === "asterisks") {
    return (
      <span
        role="button"
        tabIndex={0}
        aria-expanded={visible}
        aria-label={label || defaultLabel}
        title={visible ? undefined : label || defaultLabel}
        onClick={handleToggle}
        onKeyDown={handleKeyDown}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        className={`inline rounded px-1 py-0 mx-0.5 border leading-inherit transition-colors duration-fast cursor-pointer ${
          visible
            ? "bg-onicord-warning/15 border-transparent text-onicord-text select-text"
            : "bg-onicord-mantle border-onicord-border text-onicord-muted select-none hover:border-onicord-warning/40"
        } ${className}`}
      >
        {visible ? children : maskText}
      </span>
    );
  }

  return (
    <span
      role="button"
      tabIndex={0}
      aria-expanded={visible}
      aria-label={label || defaultLabel}
      title={visible ? undefined : label || defaultLabel}
      onClick={handleToggle}
      onKeyDown={handleKeyDown}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className={`inline rounded px-1 py-0 leading-inherit transition-colors duration-fast cursor-pointer ${
        visible
          ? "bg-onicord-tint/15 text-onicord-text select-text"
          : "bg-onicord-mantle text-transparent select-none hover:bg-onicord-hover"
      } ${className}`}
    >
      <span className={visible ? "opacity-100 transition-opacity duration-fast" : "opacity-0 pointer-events-none"}>
        {children}
      </span>
    </span>
  );
}
