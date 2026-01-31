from vrclyrics.compression import parse_lrc, compress_synced_lyrics

def test_parse_lrc():
    lrc = "[00:01.00] Line 1\n[00:02.50] Line 2"
    parsed = parse_lrc(lrc)
    assert len(parsed) == 2
    assert parsed[0] == {'time': 1.0, 'text': 'Line 1'}
    assert parsed[1] == {'time': 2.5, 'text': 'Line 2'}

def test_parse_lrc_invalid():
    lrc = "Not an LRC line\n[invalid] tag"
    parsed = parse_lrc(lrc)
    assert len(parsed) == 0

def test_compress_synced_lyrics():
    parsed = [
        {'time': 1.0, 'text': 'Line 1'},
        {'time': 2.0, 'text': 'Line 2'}, # < 1.5s from Line 1
        {'time': 4.0, 'text': 'Line 3'}  # > 1.5s from Line 1
    ]
    # interval is 1.5s by default
    compressed = compress_synced_lyrics(parsed)
    
    assert len(compressed) == 2
    assert compressed[0] == {'time': 1.0, 'text': 'Line 1\nLine 2'}
    assert compressed[1] == {'time': 4.0, 'text': 'Line 3'}

def test_compress_empty():
    assert compress_synced_lyrics([]) == []
