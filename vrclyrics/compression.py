import re

def parse_lrc(lrc_string):
    """
    Parses an LRC string into a list of dictionaries with 'time' and 'text'.
    Example: [00:12.34] Lyric line -> {'time': 12.34, 'text': 'Lyric line'}
    """
    lines = []
    pattern = re.compile(r'\[(\d+):(\d+\.\d+)\](.*)')
    for line in lrc_string.splitlines():
        match = pattern.match(line)
        if match:
            minutes = int(match.group(1))
            seconds = float(match.group(2))
            text = match.group(3).strip()
            lines.append({'time': minutes * 60 + seconds, 'text': text})
    return lines

def compress_synced_lyrics(parsed_lines, interval=1.5):
    """
    Groups consecutive lines within an interval into single multi-line entries.
    """
    if not parsed_lines:
        return []

    compressed = []
    current_group = None

    for line in parsed_lines:
        if current_group is None:
            current_group = {
                'time': line['time'],
                'texts': [line['text']]
            }
        elif line['time'] - current_group['time'] < interval:
            current_group['texts'].append(line['text'])
        else:
            compressed.append({
                'time': current_group['time'],
                'text': '\n'.join(current_group['texts'])
            })
            current_group = {
                'time': line['time'],
                'texts': [line['text']]
            }

    if current_group:
        compressed.append({
            'time': current_group['time'],
            'text': '\n'.join(current_group['texts'])
        })

    return compressed
