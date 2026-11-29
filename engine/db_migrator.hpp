import json
import os
import shutil
import sqlite3
from datetime import datetime

def _create_backup(db_path: str) -> None:
    if not os.path.exists(db_path):
        return
    backup_dir = os.path.join(os.path.dirname(db_path), "backups")
    os.makedirs(backup_dir, exist_ok=True)
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    backup_path = os.path.join(backup_dir, f"auto_migrate_{ts}.db")
    shutil.copy2(db_path, backup_path)
    print(f"[DB Migrator] Biztonsági mentés készült: {backup_path}")

def sync_database(db_path: str, schema_path: str) -> None:
    if not os.path.exists(schema_path):
        raise FileNotFoundError(f"Séma fájl nem található: {schema_path}")

    with open(schema_path, "r", encoding="utf-8") as f:
        schema = json.load(f)

    os.makedirs(os.path.dirname(db_path), exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=30.0)
    cur = conn.cursor()

    cur.execute("PRAGMA journal_mode=WAL;")
    cur.execute("PRAGMA busy_timeout=30000;")
    cur.execute("PRAGMA foreign_keys=OFF;")

    backup_done = False
    tables = schema.get("tables", {})

    try:
        for table_name, table_spec in tables.items():
            columns = table_spec.get("columns", [])
            constraints = table_spec.get("constraints", [])
            expected_cols = [col["name"] for col in columns]

            col_defs = [f"{col['name']} {col['def']}" for col in columns]
            all_defs = col_defs + constraints
            create_sql = f"CREATE TABLE IF NOT EXISTS {table_name} (\n  " + ",\n  ".join(all_defs) + "\n);"

            existing_info = cur.execute(f"PRAGMA table_info({table_name});").fetchall()

            if not existing_info:
                cur.execute(create_sql)
            else:
                existing_cols = [row[1] for row in existing_info]
                obsolete_cols = [c for c in existing_cols if c not in expected_cols]

                # Ha van elavult oszlop (pl. régi NOT NULL oszlop), újraépítjük a táblát adatmegőrzéssel
                if obsolete_cols:
                    if not backup_done:
                        _create_backup(db_path)
                        backup_done = True

                    temp_table = f"{table_name}_old_mig"
                    cur.execute(f"DROP TABLE IF EXISTS {temp_table};")
                    cur.execute(f"ALTER TABLE {table_name} RENAME TO {temp_table};")
                    cur.execute(create_sql)

                    common_cols = [c for c in expected_cols if c in existing_cols]
                    if common_cols:
                        cols_csv = ", ".join(common_cols)
                        cur.execute(f"INSERT INTO {table_name} ({cols_csv}) SELECT {cols_csv} FROM {temp_table};")

                    cur.execute(f"DROP TABLE {temp_table};")
                    print(f"[DB Migrator] Tábla újraépítve (elavult oszlopok törölve: {obsolete_cols}): {table_name}")
                else:
                    # Csak hiányzó új oszlopok hozzáadása
                    for col in columns:
                        col_name = col["name"]
                        if col_name not in existing_cols:
                            alter_def = col["def"].replace("PRIMARY KEY", "").replace("AUTOINCREMENT", "").strip()
                            alter_sql = f"ALTER TABLE {table_name} ADD COLUMN {col_name} {alter_def};"
                            cur.execute(alter_sql)
                            print(f"[DB Migrator] Új oszlop hozzáadva: {table_name}.{col_name}")

            for seed in table_spec.get("seed_sql", []):
                cur.execute(seed)

        conn.commit()
    finally:
        cur.execute("PRAGMA foreign_keys=ON;")
        conn.close()