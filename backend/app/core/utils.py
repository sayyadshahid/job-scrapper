def sanitize_text(value):
    """Strip NUL and other control characters that Postgres text/JSON rejects."""
    if isinstance(value, str):
        return "".join(ch for ch in value if ch in ("\n", "\r", "\t") or ord(ch) >= 32)
    return value
