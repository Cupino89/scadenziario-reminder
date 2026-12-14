import type { NextConfig } from "next";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async rewrites() {
    // Calendario in abbonamento: l'indirizzo resta sul sito dell'app anche se un giorno il
    // database si sposta; qui si cambia solo la destinazione.
    return supabaseUrl
      ? [{ source: "/calendario/:file", destination: `${supabaseUrl}/functions/v1/calendar-feed?file=:file` }]
      : [];
  },
  async headers() {
    return [
      {
        // Il browser deve sempre ricontrollare il service worker, altrimenti
        // un aggiornamento dell'app potrebbe arrivare con ore di ritardo.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
      {
        source: "/manifest.webmanifest",
        headers: [{ key: "Content-Type", value: "application/manifest+json; charset=utf-8" }],
      },
    ];
  },
};

export default nextConfig;
