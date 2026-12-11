"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Renders page-specific title/actions inside the shared admin top bar. */
export function AdminTopbarSlot({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setTarget(document.getElementById("admin-topbar-page-slot"));
  }, []);

  return target ? createPortal(children, target) : null;
}
