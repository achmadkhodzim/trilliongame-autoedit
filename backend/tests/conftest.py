import pytest

from app import auth

OWNER = {"id": "U0000", "username": "test", "role": "owner", "active": True}


@pytest.fixture(autouse=True)
def _signed_in_owner(request, monkeypatch):
    """Existing tests call routes without logging in; act as an owner unless real_auth."""
    if request.node.get_closest_marker("real_auth"):
        auth.limiter = auth.Limiter()
        return
    monkeypatch.setattr(auth, "identify", lambda request: dict(OWNER))
