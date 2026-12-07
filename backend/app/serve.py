"""Run the dashboard: plain http on --port (this PC, and the LAN as before) and, given a
certificate, https on --https-port for phones. One process and one app, so the worker and the
takes watcher start once, from the http server's lifespan.

    uv run python -m app.serve [--port 8000] [--https-port 8443 --certfile C --keyfile K]
"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import sys
from dataclasses import dataclass

import uvicorn


@dataclass
class Options:
    host: str = "0.0.0.0"
    port: int = 8000
    https_port: int = 0
    certfile: str | None = None
    keyfile: str | None = None


def configs(o: Options) -> list[uvicorn.Config]:
    """The http config first (it runs the app's lifespan), then the https one if a cert is set."""
    out = [uvicorn.Config("app.main:app", host=o.host, port=o.port)]
    if o.https_port and o.certfile and o.keyfile:
        out.append(uvicorn.Config("app.main:app", host=o.host, port=o.https_port,
                                  ssl_certfile=o.certfile, ssl_keyfile=o.keyfile,
                                  lifespan="off"))
    return out


async def _run(server: uvicorn.Server) -> int:
    """Serve until stopped; uvicorn exits the process on a startup failure (port taken), which
    becomes this server's exit code so the other one can shut down cleanly."""
    try:
        await server.serve()
    except SystemExit as e:
        return e.code if isinstance(e.code, int) else 1
    return 0


async def _serve(cfgs: list[uvicorn.Config]) -> int:
    servers = [uvicorn.Server(c) for c in cfgs]
    tasks = [asyncio.create_task(_run(servers[0]))]
    # Start https only once the app's lifespan (db init, worker) has run on the http server.
    while not servers[0].started and not tasks[0].done():
        await asyncio.sleep(0.05)
    tasks += [asyncio.create_task(_run(s)) for s in servers[1:]]
    await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    for s in servers:  # one stopped (Ctrl+C, port taken): stop the other too
        s.should_exit = True
    return max(await asyncio.gather(*tasks))


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(prog="app.serve")
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--https-port", type=int, default=0)
    ap.add_argument("--certfile")
    ap.add_argument("--keyfile")
    a = ap.parse_args(argv)
    code = 0
    with contextlib.suppress(KeyboardInterrupt):  # Ctrl+C: uvicorn re-raises it after shutdown
        code = asyncio.run(_serve(configs(Options(a.host, a.port, a.https_port, a.certfile,
                                                  a.keyfile))))
    sys.exit(code)


if __name__ == "__main__":
    main()
