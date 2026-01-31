# Testing VRC Lyrics

This project uses `pytest` for testing.

## Prerequisites

Install the test dependencies:

```bash
pip install pytest pytest-asyncio pytest-mock aiohttp
```

## Running Tests

To run all tests, execute:

```bash
pytest
```

## Test Structure

- `tests/conftest.py`: Contains shared fixtures (mocks for Config, OSC, Providers, etc.).
- `tests/test_app.py`: Unit tests for API handlers in `VRCLyricsApp`.
- `tests/test_cache.py`: Tests for `CacheManager`.
- `tests/test_compression.py`: Tests for lyric parsing and compression logic.
- `tests/test_config.py`: Tests for configuration loading.

## How to add tests for new features

1. If you add a new provider, add a corresponding mock fixture in `tests/conftest.py`.
2. Create a new `test_*.py` file in the `tests/` directory.
3. Use the `aiohttp_client` fixture for testing web handlers.
