import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CrashBoundary, installCrashHandlers } from "./components/CrashBoundary";
import { initStorage } from "./lib/storage";
import { Pill } from "./Pill";

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");

installCrashHandlers();
// Settings come from the settings file; render once they're in memory.
void initStorage().finally(() =>
  createRoot(root).render(
    <StrictMode>
      <CrashBoundary>
        <Pill />
      </CrashBoundary>
    </StrictMode>,
  ),
);
