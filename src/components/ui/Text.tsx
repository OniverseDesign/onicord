import React from "react";
import { cn } from "../../lib/cn";

export type TextVariant = "2xs" | "micro" | "badge" | "xs" | "caption" | "sm" | "ui" | "base" | "body" | "lg";
export type TextColor = "default" | "subtext" | "muted" | "accent" | "danger" | "success" | "white" | "dark";
export type TextWeight = "normal" | "medium" | "semibold" | "bold" | "black";

const VARIANT_CLASSES: Record<TextVariant, string> = {
  "2xs": "text-2xs",
  micro: "text-micro",
  badge: "text-2xs font-bold uppercase tracking-wider",
  xs: "text-xs",
  caption: "text-xs text-onicord-muted",
  sm: "text-sm",
  ui: "text-sm font-medium",
  base: "text-base",
  body: "text-base text-onicord-subtext",
  lg: "text-lg",
};

const COLOR_CLASSES: Record<TextColor, string> = {
  default: "text-onicord-text",
  subtext: "text-onicord-subtext",
  muted: "text-onicord-muted",
  accent: "text-onicord-accent",
  danger: "text-onicord-danger",
  success: "text-onicord-success",
  white: "text-onicord-on-scrim",
  dark: "text-onicord-dark",
};

const WEIGHT_CLASSES: Record<TextWeight, string> = {
  normal: "font-normal",
  medium: "font-medium",
  semibold: "font-semibold",
  bold: "font-bold",
  black: "font-black",
};

export interface TextProps extends React.HTMLAttributes<HTMLElement> {
  as?: React.ElementType;
  variant?: TextVariant;
  color?: TextColor;
  weight?: TextWeight;
  mono?: boolean;
  uppercase?: boolean;
  truncate?: boolean;
  children?: React.ReactNode;
}

/**
 * Componente polimórfico de texto centralizado para Onicord.
 */
export default function Text({
  as = "p",
  variant = "base",
  color,
  weight,
  mono = false,
  uppercase = false,
  truncate = false,
  className = "",
  children,
  ...props
}: TextProps) {
  const Tag = as;

  const variantClass = VARIANT_CLASSES[variant] || VARIANT_CLASSES.base;
  const colorClass = color ? COLOR_CLASSES[color] || "" : "";
  const weightClass = weight ? WEIGHT_CLASSES[weight] || "" : "";

  return (
    <Tag
      className={cn(
        variantClass,
        colorClass,
        weightClass,
        mono && "font-mono font-tabular",
        uppercase && "uppercase tracking-wider",
        truncate && "truncate",
        className
      )}
      {...props}
    >
      {children}
    </Tag>
  );
}
