import logging
import os
import traceback
from datetime import datetime

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOG_PATH = os.path.join(BASE_DIR, "data", "system.log")

os.makedirs(os.path.dirname(LOG_PATH), exist_ok=True)

class UnifiedFormatter(logging.Formatter):
    def format(self, record):
        ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        msg = record.getMessage()
        if record.exc_info:
            msg += "\n" + "".join(traceback.format_exception(*record.exc_info)).strip()
        return f"[{ts}] [PYTHON] [{record.levelname}] {msg}"

def get_error_logger() -> logging.Logger:
    logger = logging.getLogger("energy_analyzer_error")
    if not logger.handlers:
        logger.setLevel(logging.WARNING) # Csak WARNING, ERROR, CRITICAL kerül rögzítésre
        fh = logging.FileHandler(LOG_PATH, encoding="utf-8")
        fh.setLevel(logging.WARNING)
        fh.setFormatter(UnifiedFormatter())
        logger.addHandler(fh)
        logger.propagate = False
    return logger

sys_logger = get_error_logger()