"use client";

import { useEffect } from "react";

// Registra /sw.js solo in produzione: in sviluppo un service worker
// servirebbe file vecchi e confonderebbe il ricaricamento automatico.
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // Senza service worker l'app funziona comunque: niente da mostrare all'utente.
    });
  }, []);

  return null;
}
