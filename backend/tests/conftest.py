import os

# The server refuses to start without this setting; tests use the free-plan value
# and never depend on the developer's own backend/.env.
os.environ.setdefault("MIN_CALL_INTERVAL_SECONDS", "7.5")
