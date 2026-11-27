import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles/global.css";
// Le seed local Dexie avait été exécuté ici. On évite le seed automatique au démarrage
// pour ne pas lancer des scripts IndexedDB non désirés. Utiliser le seed côté
// services si nécessaire (après authentification).
import { AuthProvider } from "./auth/AuthProvider";
import {
  applyGlassTransparency,
  applyThemePreference,
  getGlassTransparency,
  getThemePreference,
} from "./services/themeService";
// import { addExerciseDetails } from "./database/seedDescriptions";

// addExerciseDetails();

// seedProgram(); // Désactivé — appeler manuellement via l'UI si besoin

applyThemePreference(getThemePreference());
applyGlassTransparency(getGlassTransparency());

// Vite reloads the whole page by default when a lazy-loaded chunk is unavailable.
// On a weak connection that can create a reload loop and leave the app blank.
// Let React's error boundary show its recovery screen instead.
window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  console.error("Un module de la page n’a pas pu être chargé. Le rechargement automatique a été arrêté.", event);
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </React.StrictMode>,
);
