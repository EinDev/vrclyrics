import os
from vrclyrics.config import Config

def test_config_load_from_env(temp_dir, monkeypatch):
    monkeypatch.setenv("PORT", "9090")
    monkeypatch.setenv("VRC_OSC_PORT", "1234")
    
    config = Config(temp_dir)
    
    assert config.port == 9090
    assert config.vrc_osc_port == 1234

def test_config_load_from_file(temp_dir):
    env_file = os.path.join(temp_dir, ".env")
    with open(env_file, "w") as f:
        f.write("PORT=7070\n")
        f.write("GENIUS_API_TOKEN=secret\n")
        f.write("# Comment line\n")
        f.write("EMPTY=\n")
        
    config = Config(temp_dir)
    
    assert config.port == 7070
    assert config.genius_api_token == "secret"

def test_config_default_values(temp_dir, monkeypatch):
    # Clear env vars that might be set in the environment
    monkeypatch.delenv("PORT", raising=False)
    
    config = Config(temp_dir)
    assert config.port == 8080 # Default
    assert config.vrc_osc_ip == "127.0.0.1"
