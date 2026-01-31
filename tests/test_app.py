import pytest
from aiohttp import web
from vrclyrics.app import VRCLyricsApp
from unittest.mock import AsyncMock, patch

@pytest.fixture
def api_app(mock_config, cache_manager, mock_osc, mock_spotify, mock_genius, mock_lrclib, mock_recognition):
    vrc_app = VRCLyricsApp(
        mock_config, cache_manager, mock_osc, 
        mock_spotify, mock_genius, mock_lrclib, mock_recognition
    )
    return vrc_app.app

@pytest.mark.asyncio
async def test_handle_search(aiohttp_client, api_app, mock_genius):
    mock_genius.search_songs = AsyncMock(return_value=(200, {"results": [{"id": 123, "title": "Test Song"}]}))
    
    client = await aiohttp_client(api_app)
    resp = await client.get("/api/search?q=test")
    
    assert resp.status == 200
    data = await resp.json()
    assert data["results"][0]["id"] == 123
    mock_genius.search_songs.assert_called_with("test")

@pytest.mark.asyncio
async def test_handle_search_missing_query(aiohttp_client, api_app):
    client = await aiohttp_client(api_app)
    resp = await client.get("/api/search")
    assert resp.status == 400

@pytest.mark.asyncio
async def test_handle_osc_chatbox(aiohttp_client, api_app, mock_osc):
    client = await aiohttp_client(api_app)
    resp = await client.post("/osc/chatbox", json={"text": "hello", "duration": 5})
    
    assert resp.status == 200
    mock_osc.send.assert_called_with("hello", 5, True)
