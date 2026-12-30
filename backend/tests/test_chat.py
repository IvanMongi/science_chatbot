"""
Test the chat endpoints with a fake model and a temporary database.
"""
import asyncio
import json
import os

# Set before importing the app, so tests need no API key and send no traces
os.environ.setdefault("OPENAI_API_KEY", "test-key")
os.environ["LANGSMITH_TRACING"] = "false"

import pytest
from fastapi.testclient import TestClient
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage

import agents.graph as graph
import main
import persistence


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(persistence, "DATABASE_PATH", str(tmp_path / "test.db"))
    persistence._init_db()

    async def no_results(query, limit):
        return []

    monkeypatch.setattr(graph, "search_wikipedia", no_results)
    monkeypatch.setattr(graph, "search_arxiv", no_results)
    return TestClient(main.app)


class FakeModel:
    """Streams text replies word by word and returns tool calls whole."""

    def __init__(self, replies):
        self.replies = iter(replies)

    async def ainvoke(self, messages):
        reply = next(self.replies)
        if isinstance(reply, AIMessage):
            return reply
        return await GenericFakeChatModel(messages=iter([reply])).ainvoke(messages)


def use_replies(monkeypatch, *replies):
    monkeypatch.setattr(graph, "llm_with_tools", FakeModel(replies))


def search_call(query):
    call = {"name": "search_tool", "args": {"question": query}, "id": "call_1"}
    return AIMessage(content="", tool_calls=[call])


def stream(client, message, thread_id=None):
    res = client.post("/api/chat/stream", json={"message": message, "thread_id": thread_id})
    return [json.loads(line) for line in res.text.splitlines()]


def saved(client, thread_id):
    messages = client.get(f"/api/threads/{thread_id}/messages").json()["messages"]
    return [m["content"] for m in messages]


def test_follow_ups_do_not_duplicate_history(client, monkeypatch):
    use_replies(monkeypatch, "Answer one", "Answer two", "Answer three")

    thread_id = client.post("/api/chat", json={"message": "First"}).json()["thread_id"]
    client.post("/api/chat", json={"message": "Second", "thread_id": thread_id})
    stream(client, "Third", thread_id)

    assert saved(client, thread_id) == [
        "First", "Answer one", "Second", "Answer two", "Third", "Answer three",
    ]


def test_stream_reports_search_then_tokens(client, monkeypatch):
    use_replies(monkeypatch, search_call("dark matter"), "Dark matter is unseen")

    events = stream(client, "What is dark matter?")

    assert events[0]["type"] == "thread"
    assert events[1] == {"type": "search", "query": "dark matter"}
    tokens = [e["text"] for e in events if e["type"] == "token"]
    assert len(tokens) > 1
    assert "".join(tokens) == "Dark matter is unseen"
    assert events[-1] == {"type": "done", "reply": "Dark matter is unseen"}
    assert saved(client, events[0]["thread_id"]) == ["What is dark matter?", "Dark matter is unseen"]


def test_stream_reports_errors(client, monkeypatch):
    def fail():
        raise RuntimeError("no credits")

    monkeypatch.setattr(main, "get_science_agent", fail)

    assert stream(client, "Hi")[-1] == {"type": "error", "message": "Error: no credits"}
    assert client.post("/api/chat", json={"message": "Hi"}).json()["mode"] == "error"


async def test_answer_is_saved_after_disconnect(client, monkeypatch):
    use_replies(monkeypatch, "Still saved")

    response = await main.chat_stream(main.ChatRequest(message="Hi"))
    first = json.loads(await anext(response.body_iterator))
    await response.body_iterator.aclose()
    await asyncio.gather(*main._running_turns)

    assert saved(client, first["thread_id"]) == ["Hi", "Still saved"]
