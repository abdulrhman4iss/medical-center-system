import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./index.css";

// Keep modal height in sync with the visible area when the phone keyboard opens
// (fallback for browsers that ignore interactive-widget=resizes-content).
// rAF-throttled so a stream of resize events causes at most one style write
// per frame — no layout thrash while the keyboard animates.
let heightRaf = 0;
const syncAppHeight = () => {
  if (heightRaf) return;
  heightRaf = requestAnimationFrame(() => {
    heightRaf = 0;
    const h = window.visualViewport?.height || window.innerHeight;
    document.documentElement.style.setProperty("--app-height", `${h}px`);
  });
};
syncAppHeight();
window.visualViewport?.addEventListener("resize", syncAppHeight, { passive: true });
window.addEventListener("orientationchange", syncAppHeight, { passive: true });

// Pause decorative infinite animations while the tab is hidden (battery/CPU).
document.addEventListener("visibilitychange", () => {
  document.documentElement.classList.toggle("tab-hidden", document.hidden);
});

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
