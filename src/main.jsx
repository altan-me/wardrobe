import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";
import { applyTheme, readInitialTheme } from "./theme.js";
import "./styles.css";
import "./theme.css";

applyTheme(readInitialTheme(), document, null);

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js"));
}
