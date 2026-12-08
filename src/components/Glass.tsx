import type { PropsWithChildren, HTMLAttributes } from "react";

type Props = PropsWithChildren<HTMLAttributes<HTMLElement>> & {
  as?: "section" | "div" | "article" | "header" | "nav" | "aside";
  tone?: "default" | "accent" | "warning" | "danger";
};

export function Glass({ as: Tag = "div", tone = "default", className = "", children, ...rest }: Props) {
  return (
    <Tag className={`glass glass--${tone} ${className}`} {...rest}>
      {children}
    </Tag>
  );
}
