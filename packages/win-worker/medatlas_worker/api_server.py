"""MedAtlas Local-Only FastAPI Service for Windows ee-class Integration.

SECURITY:
- Binds STRICTLY to 127.0.0.1 (loopback only). NEVER expose to 0.0.0.0 or the public internet.
- Never stores plaintext passwords or accepts password fields.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from medatlas_worker.connectors import (
    BrowserConnector,
    LocalFolderConnector,
    OfficialAPIConnector,
)
from medatlas_worker.eeclass_sync_service import EeClassSyncService


class CourseRegistrationRequest(BaseModel):
    course_id: str
    course_name: str
    connector_type: str = "LocalFolderConnector"
    local_folder_path: Optional[str] = None
    enabled: bool = True


class RunSyncRequest(BaseModel):
    course_id: str
    connector_type: Optional[str] = None
    local_folder_path: Optional[str] = None
    eclass_base_url: Optional[str] = None


class ScheduleUpdateRequest(BaseModel):
    enabled: Optional[bool] = None
    frequency: Optional[str] = None  # daily / twice_daily / weekly / off
    run_time_local: Optional[str] = None
    external_ai_authorized: Optional[bool] = None
    campus_browser_authorized: Optional[bool] = None


def create_app(
    db_path: str | Path = "./private_data/medatlas_sync.sqlite3",
    storage_root: str | Path = "./private_data/sync_storage",
) -> FastAPI:
    Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    service = EeClassSyncService(db_path=db_path, storage_root=storage_root)

    from contextlib import asynccontextmanager

    @asynccontextmanager
    async def lifespan(_app):
        try:
            yield
        finally:
            service.close()

    app = FastAPI(
        lifespan=lifespan,
        title="MedAtlas Local ee-class Sync Worker",
        version="0.2.0",
        description="Windows 本機限定（127.0.0.1）ee-class 增量同步與教材解析服務。",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
    )

    @app.get("/api/health")
    def health():
        # No course, folder, job, log or identifier is disclosed to Pages.
        from fastapi.responses import JSONResponse
        return JSONResponse({"worker_bind": "127.0.0.1", "paired": False, "version": "0.2.1"},
                            headers={"Access-Control-Allow-Origin": "https://berton-la.github.io",
                                     "Cache-Control": "no-store"})

    @app.get("/api/sync/status")
    def get_status():
        courses = [
            dict(r) for r in service.conn.execute("SELECT * FROM sync_courses ORDER BY course_id").fetchall()
        ]
        runs = service.list_runs(limit=10)
        materials = service.list_materials()
        return {
            "worker_bind": "127.0.0.1",
            "connectors": {
                "LocalFolderConnector": "ready",
                "OfficialAPIConnector": "unconfirmed_by_campus",
                "BrowserConnector": (
                    "authorized" if service.get_schedule().get("campus_browser_authorized") else "disabled_awaiting_campus_authorization"
                ),
            },
            "schedule": service.get_schedule(),
            "courses": courses,
            "material_count": len(materials),
            "recent_runs": runs,
        }

    @app.post("/api/sync/courses")
    def register_course(req: CourseRegistrationRequest):
        service.register_course(
            course_id=req.course_id,
            course_name=req.course_name,
            connector_type=req.connector_type,
            local_folder_path=req.local_folder_path,
            enabled=req.enabled,
        )
        return {"ok": True, "course_id": req.course_id}

    @app.post("/api/sync/run")
    def run_sync(req: RunSyncRequest):
        row = service.conn.execute(
            "SELECT * FROM sync_courses WHERE course_id = ?", (req.course_id,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="找不到指定課程，請先於教材同步中心勾選課程。")

        conn_type = req.connector_type or row["connector_type"]
        schedule = service.get_schedule()

        if conn_type == "OfficialAPIConnector":
            connector = OfficialAPIConnector()
        elif conn_type == "BrowserConnector":
            connector = BrowserConnector(
                base_url=req.eclass_base_url or os.environ.get("MEDATLAS_ECLASS_BASE_URL", ""),
                campus_automation_authorized=bool(schedule.get("campus_browser_authorized", 0)),
                allowed_course_ids=[req.course_id],
            )
        else:
            watch_path = req.local_folder_path or row["local_folder_path"]
            if not watch_path:
                raise HTTPException(status_code=400, detail="LocalFolderConnector 需要設定本機監控資料夾路徑。")
            connector = LocalFolderConnector(watch_root=watch_path)

        summary = service.sync_course(
            course_id=row["course_id"],
            course_name=row["course_name"],
            connector=connector,
        )
        return summary.to_dict()

    @app.get("/api/sync/materials")
    def list_materials(course_id: Optional[str] = None):
        return {"materials": service.list_materials(course_id=course_id)}

    @app.get("/api/sync/runs")
    def list_runs(limit: int = 20):
        return {"runs": service.list_runs(limit=limit)}

    @app.get("/api/ai/artifacts/{course_id}/{material_id}")
    def get_artifacts(course_id: str, material_id: str):
        return {"artifacts": service.get_ai_artifacts(course_id, material_id)}

    @app.post("/api/sync/schedule")
    def update_schedule(req: ScheduleUpdateRequest):
        updated = service.update_schedule(
            enabled=req.enabled,
            frequency=req.frequency,
            run_time_local=req.run_time_local,
            external_ai_authorized=req.external_ai_authorized,
            campus_browser_authorized=req.campus_browser_authorized,
        )
        return {"ok": True, "schedule": updated}

    return app


if __name__ == "__main__":
    import uvicorn

    # Strictly loopback only (127.0.0.1)
    uvicorn.run(create_app(), host="127.0.0.1", port=8765)
