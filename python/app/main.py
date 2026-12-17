from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

from . import __version__
from .config import Settings
from .db import create_db_engine, make_session_factory
from .models import Base, User
from .routers import auth, borrowers, documents, loans, misc, payments, products
from .seed import seed_admin, seed_demo_borrowers, seed_products
from .security import Security, SecurityDependencies
from .service import ServiceError


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or Settings.from_env()
    engine = create_db_engine(cfg)
    session_factory = make_session_factory(engine)
    security = Security(cfg)
    deps: SecurityDependencies = security.make_dependencies(session_factory)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.settings = cfg
        app.state.engine = engine
        if cfg.init_db:
            if cfg.is_sqlite:
                Base.metadata.create_all(engine)
                with session_factory() as db:
                    seed_products(db)
                    if cfg.environment == "development":
                        seed_demo_borrowers(db)
                    seed_admin(db, cfg)
                    db.commit()
            else:
                with engine.connect() as connection:
                    connection.execute(text("select 1"))
                with session_factory() as db:
                    seed_products(db)
                    seed_admin(db, cfg)
                    db.commit()
        yield
        engine.dispose()

    app = FastAPI(
        title="Ledgerly Loan Management API",
        description="A Python loan lifecycle service backed by Supabase Postgres.",
        version=__version__,
        lifespan=lifespan,
    )
    app.state.settings = cfg
    app.state.engine = engine

    @app.middleware("http")
    async def transaction_middleware(request: Request, call_next):
        try:
            response = await call_next(request)
            db = getattr(request.state, "db", None)
            if db is not None:
                if response.status_code < 400:
                    db.commit()
                else:
                    db.rollback()
            return response
        except Exception:
            db = getattr(request.state, "db", None)
            if db is not None:
                db.rollback()
            raise

    @app.exception_handler(ServiceError)
    async def handle_service_error(_request: Request, exc: ServiceError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})

    @app.exception_handler(IntegrityError)
    async def handle_integrity_error(_request: Request, _exc: IntegrityError) -> JSONResponse:
        return JSONResponse(status_code=409, content={"detail": "A conflicting record already exists."})

    @app.get("/health")
    def health() -> dict[str, object]:
        try:
            with engine.connect() as connection:
                connection.execute(text("select 1"))
            return {"status": "ok", "version": __version__, "storage": cfg.database_url.split("://")[0]}
        except Exception:
            return JSONResponse(status_code=503, content={"status": "degraded"})

    @app.get("/")
    def root() -> dict[str, object]:
        return {
            "name": "Ledgerly Loan Management API",
            "version": __version__,
            "docs": "/docs",
            "health": "/health",
        }

    app.include_router(auth.make_router(deps, cfg, security))
    app.include_router(borrowers.make_router(deps, cfg))
    app.include_router(products.make_router(deps, cfg))
    app.include_router(loans.make_router(deps, cfg))
    app.include_router(payments.make_router(deps, cfg))
    app.include_router(documents.make_router(deps, cfg))
    app.include_router(misc.make_router(deps, cfg))
    return app


app = create_app()
