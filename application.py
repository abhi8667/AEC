"""Production WSGI entry point."""
from server import load_engine, make_app

app = make_app(load_engine())
