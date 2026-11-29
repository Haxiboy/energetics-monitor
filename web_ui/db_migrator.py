import json
import os
import sqlite3

def sync_database(db_path: str, schema_path: str) -> None:
    if not os.path.exists(schema_path):
        raise FileNotFoundError(f"Séma fájl nem található: {schema_path}")

    with open(schema_path, "r", encoding="utf-8") as f:
        schema = json.load(f)

    os.makedirs(os.path.dirname(db_path), exist_ok=True)
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()

    cur.execute("PRAGMA journal_mode=WAL;")
    cur.execute("PRAGMA foreign_keys=ON;")

    tables = schema.get("tables", {})
    for table_name, table_spec in tables.items():
        columns = table_spec.get("columns", [])
        constraints = table_spec.get("constraints", [])

        # 1. Tábla létrehozása, ha még nem létezik
        col_defs = [f"{col['name']} {col['def']}" for col in columns]
        all_defs = col_defs + constraints
        create_sql = f"CREATE TABLE IF NOT EXISTS {table_name} (\n  " + ",\n  ".join(all_defs) + "\n);"
        cur.execute(create_sql)

        # 2. Meglévő oszlopok ellenőrzése és hiányzók hozzáadása
        existing_cols = {row[1] for row in cur.execute(f"PRAGMA table_info({table_name});").fetchall()}
        for col in columns:
            col_name = col["name"]
            if col_name not in existing_cols:
                # PRIMARY KEY / NOT NULL nélkül tisztítva biztonságos ALTER TABLE-hez
                alter_def = col["def"].replace("PRIMARY KEY", "").replace("AUTOINCREMENT", "").strip()
                alter_sql = f"ALTER TABLE {table_name} ADD COLUMN {col_name} {alter_def};"
                cur.execute(alter_sql)
                print(f"[DB Migrator] Új oszlop hozzáadva: {table_name}.{col_name}")

        # 3. Kezdeti rekordok (seed) futtatása
        for seed in table_spec.get("seed_sql", []):
            cur.execute(seed)

    conn.commit()
    conn.close()