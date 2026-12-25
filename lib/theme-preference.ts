export type PanelTheme = "light" | "dark";
export const THEME_KEY = "pss-theme";
export function validTheme(value: unknown): PanelTheme | null {
  return value === "dark" || value === "light" ? value : null;
}

// Static, no user-provided script data. Set the class before first paint; the
// hook takes over afterwards. A blocked storage API must not stop rendering.
export const themeBootScript = `(()=>{let t;try{t=localStorage.getItem("${THEME_KEY}")}catch{}if(t!=="dark"&&t!=="light"){try{t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}catch{t="light"}}document.documentElement.classList.toggle("dark",t==="dark")})()`;
