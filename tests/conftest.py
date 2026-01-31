import pytest
import os
import shutil
import tempfile
from vrclyrics.config import Config
from vrclyrics.cache import CacheManager
from vrclyrics.providers import SpotifyProvider, GeniusProvider, LrcLibProvider, RecognitionManager
from vrclyrics.osc import OSCManager
from unittest.mock import MagicMock, AsyncMock

@pytest.fixture
def temp_dir():
    dir_path = tempfile.mkdtemp()
    yield dir_path
    shutil.rmtree(dir_path)

@pytest.fixture
def mock_config(temp_dir):
    config = MagicMock(spec=Config)
    config.directory = temp_dir
    config.static_dir = os.path.join(temp_dir, "static")
    config.cache_dir = os.path.join(temp_dir, "cache")
    config.port = 8080
    config.vrc_osc_ip = "127.0.0.1"
    config.vrc_osc_port = 9000
    config.genius_api_token = "fake_token"
    config.spotify_client_id = "fake_id"
    config.spotify_client_secret = "fake_secret"
    config.spotify_redirect_uri = "http://localhost/callback"
    
    os.makedirs(config.static_dir, exist_ok=True)
    os.makedirs(config.cache_dir, exist_ok=True)
    
    return config

@pytest.fixture
def cache_manager(temp_dir):
    cache_dir = os.path.join(temp_dir, "cache")
    return CacheManager(cache_dir)

@pytest.fixture
def mock_osc():
    osc = MagicMock(spec=OSCManager)
    osc.start = AsyncMock()
    osc.stop = AsyncMock()
    return osc

@pytest.fixture
def mock_spotify():
    return MagicMock(spec=SpotifyProvider)

@pytest.fixture
def mock_genius():
    return MagicMock(spec=GeniusProvider)

@pytest.fixture
def mock_lrclib():
    provider = MagicMock(spec=LrcLibProvider)
    provider.close = AsyncMock()
    return provider

@pytest.fixture
def mock_recognition():
    return MagicMock(spec=RecognitionManager)
