import { createRoot } from "react-dom/client";
import { App } from "./features/App";
import "./styles.css";
import { initializeAudioWorker } from "./audio/desktop-worker";
if (new URLSearchParams(location.search).has("audio-worker") && window.shengxu)
  initializeAudioWorker(window.shengxu);
else createRoot(document.getElementById("root")!).render(<App />);
