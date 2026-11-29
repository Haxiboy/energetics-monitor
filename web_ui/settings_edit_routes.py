import os
import sqlite3
from typing import Any, Dict
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/api/settings", tags=["Settings Global Edit"])

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_PATH = os.path.join(BASE_DIR, "data", "energy_analytics.db")

EDITABLE_TABLES = {
    "window_types": "Nyílászáró típus szerkesztése",
    "heat_emitters": "Hőleadó szerkesztése",
    "heat_generators": "Hőtermelő szerkesztése",
    "hvac_components": "Hidraulikai / Gépészeti elem szerkesztése",
    "rooms": "Helyiség szerkesztése",
    "room_openings": "Helyiség nyílászáró hozzárendelés szerkesztése",
    "room_emitters": "Helyiség hőleadó hozzárendelés szerkesztése",
    "room_generators": "Helyiség hőtermelő hozzárendelés szerkesztése",
}

FK_LOOKUP_MAP = {
    "room_id": ("rooms", "name"),
    "window_type_id": ("window_types", "name"),
    "opening_type_id": ("window_types", "name"),
    "emitter_id": ("heat_emitters", "name"),
    "emitter_type_id": ("heat_emitters", "name"),
    "generator_id": ("heat_generators", "name"),
    "generator_type_id": ("heat_generators", "name"),
}


def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA busy_timeout=30000;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


class ItemUpdatePayload(BaseModel):
    fields: Dict[str, Any]


@router.get("/item/{table}/{item_id}")
def get_settings_item(table: str, item_id: int):
    if table not in EDITABLE_TABLES:
        raise HTTPException(status_code=400, detail=f"Nem szerkeszthető tábla: {table}")

    conn = get_db()
    try:
        cols_info = conn.execute(f"PRAGMA table_info({table})").fetchall()
        if not cols_info:
            raise HTTPException(status_code=404, detail=f"A tábla nem található: {table}")

        row = conn.execute(f"SELECT * FROM {table} WHERE id = ?", (item_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="A keresett rekord nem található.")

        columns = []
        lookups = {}
        for col in cols_info:
            col_name = col["name"]
            if col_name == "id":
                continue
            columns.append({
                "name": col_name,
                "type": (col["type"] or "TEXT").upper(),
                "notnull": bool(col["notnull"]),
            })
            if col_name in FK_LOOKUP_MAP:
                ref_table, ref_label_col = FK_LOOKUP_MAP[col_name]
                try:
                    ref_rows = conn.execute(
                        f"SELECT id, {ref_label_col} AS label FROM {ref_table} ORDER BY id"
                    ).fetchall()
                    lookups[col_name] = [dict(r) for r in ref_rows]
                except sqlite3.Error:
                    lookups[col_name] = []

        return {
            "table": table,
            "title": EDITABLE_TABLES[table],
            "item": dict(row),
            "columns": columns,
            "lookups": lookups,
        }
    finally:
        conn.close()


@router.put("/item/{table}/{item_id}")
def update_settings_item(table: str, item_id: int, payload: ItemUpdatePayload):
    if table not in EDITABLE_TABLES:
        raise HTTPException(status_code=400, detail=f"Nem szerkeszthető tábla: {table}")

    conn = get_db()
    try:
        cols_info = conn.execute(f"PRAGMA table_info({table})").fetchall()
        valid_cols = {
            c["name"]: {
                "type": (c["type"] or "TEXT").upper(),
                "notnull": bool(c["notnull"]),
            }
            for c in cols_info
            if c["name"] != "id"
        }

        set_clauses = []
        values = []

        for key, raw_val in payload.fields.items():
            if key not in valid_cols:
                continue

            col_meta = valid_cols[key]
            col_type = col_meta["type"]

            if raw_val == "" or raw_val is None:
                if "INT" in col_type or "REAL" in col_type or "FLOAT" in col_type or "NUM" in col_type:
                    val = 0 if col_meta["notnull"] else None
                else:
                    val = "" if col_meta["notnull"] else None
            elif "INT" in col_type:
                val = int(float(raw_val))
            elif "REAL" in col_type or "FLOAT" in col_type or "NUM" in col_type:
                val = float(str(raw_val).replace(",", "."))
            else:
                val = str(raw_val)

            set_clauses.append(f"{key} = ?")
            values.append(val)

        if not set_clauses:
            raise HTTPException(status_code=400, detail="Nincs érvényes módosítandó mező.")

        values.append(item_id)
        sql = f"UPDATE {table} SET {', '.join(set_clauses)} WHERE id = ?"
        cur = conn.execute(sql, values)
        conn.commit()

        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="A rekord nem található.")

        return {"status": "ok"}
    except sqlite3.IntegrityError as e:
        raise HTTPException(status_code=400, detail=f"Adatbázis integritási hiba: {e}")
    finally:
        conn.close()