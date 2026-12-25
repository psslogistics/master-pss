"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { THEME_KEY, validTheme, type PanelTheme } from "@/lib/theme-preference";

export function usePanelTheme() {
  const [theme, setTheme] = useState<PanelTheme>("light");
  const [themeReady, setThemeReady] = useState(false);
  const manual = useRef<PanelTheme | null>(null);
  const current = useRef<PanelTheme>("light");
  const transitionTimer = useRef<number | null>(null);
  const apply = useCallback((value: PanelTheme) => {
    current.current = value;
    document.documentElement.classList.toggle("dark", value === "dark");
    setTheme(value);
    setThemeReady(true);
  }, []);
  useEffect(() => {
    let active = true;
    const media = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    try { manual.current = validTheme(window.localStorage.getItem(THEME_KEY)); } catch { manual.current = null; }
    const system = () => media?.matches ? "dark" : "light";
    current.current = manual.current ?? system();
    document.documentElement.classList.toggle("dark", current.current === "dark");
    queueMicrotask(() => { if (active) apply(current.current); });
    const onMedia = () => { if (!manual.current) apply(system()); };
    const onStorage = (event: StorageEvent) => { if (event.key === THEME_KEY || event.key === null) { manual.current = validTheme(event.newValue); apply(manual.current ?? system()); } };
    media?.addEventListener?.("change", onMedia);
    window.addEventListener("storage", onStorage);
    return () => {
      active = false;
      media?.removeEventListener?.("change", onMedia);
      window.removeEventListener("storage", onStorage);
      if (transitionTimer.current !== null) window.clearTimeout(transitionTimer.current);
      document.documentElement.classList.remove("theme-transition");
    };
  }, [apply]);
  const toggleTheme = useCallback(() => {
    const next = current.current === "dark" ? "light" : "dark";
    manual.current = next;
    if (transitionTimer.current !== null) window.clearTimeout(transitionTimer.current);
    document.documentElement.classList.add("theme-transition");
    apply(next);
    try { window.localStorage.setItem(THEME_KEY, next); } catch { /* Manual preference still works for this tab. */ }
    transitionTimer.current = window.setTimeout(() => { document.documentElement.classList.remove("theme-transition"); transitionTimer.current = null; }, 450);
  }, [apply]);
  return { theme, themeReady, toggleTheme };
}
