import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./pwa";
import { installPortraitViewport } from "./portrait";
import "../styles.css";

if (!installPortraitViewport()) createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
