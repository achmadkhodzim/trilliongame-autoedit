# backend

FastAPI dashboard API. Serves the built PWA from `web/dist` on the same port.

```powershell
cd backend; uv sync
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000   # or scripts\dashboard.ps1
uv run python -m app.serve --port 8000 --https-port 8443 --certfile C --keyfile K   # http + https, one process
uv run ruff check app
```

- **Engine calls**: the worker runs the engine CLI as a subprocess from `engine/.venv`
  (falls back to `uv run --project engine`), one job at a time. Progress comes from the
  engine's `[step] ...` stderr lines; the full log is `work/<job>/dashboard.log`.
- **State**: `$MEDIA_ROOT/dashboard.sqlite3` (jobs, settings). Engine data stays in the
  work dirs. On startup, jobs made by the CLI are imported from `$MEDIA_ROOT/work`.
- **Products**: the engine catalog (`$MEDIA_ROOT/products/<item id>.json`) is the library.
- **Templates**: YAML overlays on `engine/autoeditaff/templates/default.yaml` in
  `$MEDIA_ROOT/templates`. Settings > models are a global overlay under every template.
  Each job gets the merged overlay as `work/<job>/template.yaml`; `bgm.file` names a file
  in `$MEDIA_ROOT/assets/bgm` and is passed as `--bgm`.
- **Telegram (phase 3)**: settings are stored; `app/notify.py:job_finished` is the hook.

Main routes: `GET/POST /api/jobs`, `POST /api/jobs/{id}/rerun|cancel`,
`GET /api/jobs/{id}/video|thumb/{n}|log`, `GET/POST /api/inputs`, `/api/products`,
`/api/templates`, `/api/bgm`, `/api/fonts`, `/api/settings`.
