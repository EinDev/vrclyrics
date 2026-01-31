import os
import hashlib
import json
from .utils import log

class CacheManager:
    def __init__(self, cache_dir):
        self.cache_dir = cache_dir
        os.makedirs(self.cache_dir, exist_ok=True)

    def get_cache_path(self, category, key):
        safe_key = hashlib.md5(key.encode('utf-8')).hexdigest()
        category_dir = os.path.join(self.cache_dir, category)
        os.makedirs(category_dir, exist_ok=True)
        return os.path.join(category_dir, f"{safe_key}.json")

    def get(self, category, key):
        path = self.get_cache_path(category, key)
        if os.path.exists(path):
            try:
                with open(path, 'r', encoding='utf-8') as f:
                    return json.load(f)
            except Exception as e:
                log(f"[Cache] Error reading {path}: {e}")
        return None

    def save(self, category, key, data):
        path = self.get_cache_path(category, key)
        try:
            with open(path, 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
        except Exception as e:
            log(f"[Cache] Error writing {path}: {e}")
