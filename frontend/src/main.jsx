import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./index.css";

// Keep modal height in sync with the visible area when the phone keyboard opens
// (fallback for browsers that ignore interactive-widget=resizes-content).
const syncAppHeight = () => {
  const h = window.visualViewport?.height || window.innerHeight;
  document.documentElement.style.setProperty("--app-height", `${h}px`);
};
syncAppHeight();
window.visualViewport?.addEventListener("resize", syncAppHeight);
window.addEventListener("orientationchange", syncAppHeight);

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
