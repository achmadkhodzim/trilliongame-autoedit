import pytest


@pytest.fixture(autouse=True)
def _no_real_second_ear(monkeypatch):
    """Tests never load the 3.7 GB MMS model: the second ear counts as not downloaded."""
    from autoeditaff import ear

    monkeypatch.setattr(ear, "available", lambda: False)
