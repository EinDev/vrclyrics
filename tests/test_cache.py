import os
import json
from vrclyrics.cache import CacheManager

def test_cache_save_and_get(cache_manager):
    category = "test_cat"
    key = "test_key"
    data = {"hello": "world"}
    
    cache_manager.save(category, key, data)
    retrieved = cache_manager.get(category, key)
    
    assert retrieved == data

def test_cache_get_nonexistent(cache_manager):
    assert cache_manager.get("non", "existent") is None

def test_cache_path_creation(cache_manager):
    category = "new_cat"
    key = "some_key"
    
    # Trigger path creation
    cache_manager.get_cache_path(category, key)
    
    cat_dir = os.path.join(cache_manager.cache_dir, category)
    assert os.path.isdir(cat_dir)

def test_cache_invalid_json(cache_manager, tmp_path):
    # Manually create an invalid JSON file
    category = "broken"
    key = "file"
    path = cache_manager.get_cache_path(category, key)
    
    with open(path, 'w') as f:
        f.write("invalid json {")
        
    assert cache_manager.get(category, key) is None
