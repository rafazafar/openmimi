import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { SharedPage } from "./SharedPage";
import "./styles.css";
import "./home.css";
import "./quick-find.css";
import "./settings.css";
import "./quick-panels.css";
import "./video.css";

/** A public link opens one record on its own, without the rest of the app. */
const link = /^\/p\/([^/]+)\/?$/.exec(location.pathname)?.[1];
createRoot(document.getElementById("root")!).render(
  <StrictMode>{link ? <SharedPage token={link} /> : <App />}</StrictMode>,
);
