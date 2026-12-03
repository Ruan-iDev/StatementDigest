from app.modules.registry import ModuleManifest


def _router():
    from app.modules.stone.api import router

    return router


MANIFEST = ModuleManifest(
    id="stone",
    name="Stone Flow",
    description="Stone desk. Clients and suppliers stay in Work Flow. Jobcards live on the client.",
    version="0.1.0",
    models_import="app.modules.stone.models",
    get_router=_router,
    nav_href="/stone",
    tags=("jobcards", "stone"),
)
