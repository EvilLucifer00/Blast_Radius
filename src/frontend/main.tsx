/// <reference types="vite/client" />
import { createRoot } from "react-dom/client";
import { App, PanelBoundary } from "./App";
import { forgeRuntime } from "./forgeClient";
import "./panel.css";

const element = document.getElementById("root");
if (!element) throw new Error("Missing panel root");
const root = createRoot(element);
root.render(<p role="status">Connecting BlastRadius…</p>);
async function start() {
  const runtime = import.meta.env.DEV && (import.meta.env.MODE === "mock" || import.meta.env.VITE_BLASTRADIUS_MOCK === "true")
    ? (await import("./mockClient")).mockRuntime()
    : forgeRuntime(await import("@forge/bridge"));
  void runtime.host.theme().catch(() => undefined);
  root.render(<PanelBoundary><App {...runtime} /></PanelBoundary>);
}
void start().catch(() => {
  root.render(<PanelBoundary><p role="alert">Open BlastRadius from a Jira issue. For local development, use the mock command in the frontend handoff.</p></PanelBoundary>);
});
