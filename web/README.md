# web

AutoEdit dashboard: React + Vite + Tailwind v4 + shadcn/ui, installable PWA.

```powershell
cd web; npm install
npm run dev      # http://localhost:5173, proxies /api to the backend on :8000
npm run build    # web/dist, served by the backend at http://<pc>:8000
```

Pages: Jobs (inbox, progress, preview, thumbnails, download), New edit (upload or pick
from `media/input`, product from library or Shopee link, template), Products, Templates
(caption look with safe-zone preview, zoom, hook, CTA, music, silence cutting), Settings.

Design: ink-violet base with "keranjang kuning" yellow as the single accent; Plus Jakarta
Sans. See `.claude/skills/frontend-design` for the design guidance used.
