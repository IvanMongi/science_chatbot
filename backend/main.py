from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from agents.graph import get_science_agent
from persistence import (
    create_thread,
    list_threads,
    delete_thread,
    get_thread,
    update_thread_metadata,
    update_thread_title,
    save_messages_to_db,
    load_messages_from_db,
    get_messages_for_display,
)
from langchain_core.messages import AIMessageChunk, HumanMessage
from fastapi.responses import StreamingResponse
from typing import AsyncIterator
import asyncio
import json
import logging
import uuid
from config import settings
from schemas import ChatRequest, ChatResponse, ThreadSummary, ThreadUpdateRequest


logging.basicConfig(level=getattr(logging, settings.log_level.upper(), logging.INFO), format="%(asctime)s %(levelname)s %(name)s: %(message)s")

logger = logging.getLogger(__name__)

app = FastAPI(
    title=settings.api_title,
    version=settings.api_version,
    description="Scientific information retrieval chatbot with LangGraph agents",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health() -> dict:
    """Health check endpoint."""
    return {"status": "ok", "version": settings.api_version}


async def run_turn(message: str, thread_id: str | None) -> AsyncIterator[dict]:
    """
    Run one conversation turn, saving it when it completes.

    Creates a thread if thread_id is None. Yields events as they happen:
    - {"type": "thread", "thread_id"}: always first
    - {"type": "search", "query"}: the agent is searching its sources
    - {"type": "token", "text"}: next piece of the answer
    - {"type": "done", "reply"}: the complete answer
    - {"type": "error", "message"}: the turn failed
    """
    is_new = not thread_id
    thread_id = thread_id or str(uuid.uuid4())
    yield {"type": "thread", "thread_id": thread_id}

    try:
        if is_new:
            create_thread(thread_id=thread_id, title=message[:60], preview=message[:50])

        # The database holds the whole history, so it is sent to the agent every turn
        messages = load_messages_from_db(thread_id) + [HumanMessage(content=message)]
        seen = len(messages)

        async for mode, data in get_science_agent().astream(
            {"messages": messages}, stream_mode=["messages", "values"]
        ):
            if mode == "messages":
                chunk, metadata = data
                # Skip tool results and the arXiv query rewriter, which also uses an LLM
                if (
                    metadata.get("langgraph_node") == "generate"
                    and isinstance(chunk, AIMessageChunk)
                    and chunk.content
                ):
                    yield {"type": "token", "text": chunk.content}
            else:
                messages = data["messages"]
                for new_message in messages[seen:]:
                    for call in getattr(new_message, "tool_calls", []):
                        yield {"type": "search", "query": call["args"].get("question", "")}
                seen = len(messages)

        save_messages_to_db(thread_id, messages)
        update_thread_metadata(
            thread_id=thread_id,
            message_count=len(messages),
            preview=message[:50],
        )
        yield {"type": "done", "reply": messages[-1].content}

    except Exception as e:
        logger.exception("Chat error")
        yield {"type": "error", "message": f"Error: {e}"}


@app.post("/api/chat", response_model=ChatResponse)
async def chat(req: ChatRequest) -> ChatResponse:
    """Answer a message and return the complete reply at once."""
    thread_id, reply, mode = "", "", "agent"
    async for event in run_turn(req.message, req.thread_id):
        if event["type"] == "thread":
            thread_id = event["thread_id"]
        elif event["type"] == "done":
            reply = event["reply"]
        elif event["type"] == "error":
            reply, mode = event["message"], "error"
    return ChatResponse(reply=reply, thread_id=thread_id, mode=mode)


# Keeps a reference to running turns, which asyncio would otherwise garbage collect
_running_turns: set[asyncio.Task] = set()


@app.post("/api/chat/stream")
async def chat_stream(req: ChatRequest) -> StreamingResponse:
    """Answer a message, streaming run_turn events as one JSON object per line."""
    queue: asyncio.Queue[dict | None] = asyncio.Queue()

    async def produce() -> None:
        try:
            async for event in run_turn(req.message, req.thread_id):
                queue.put_nowait(event)
        finally:
            queue.put_nowait(None)

    # A separate task, so the answer is still saved if the browser disconnects
    task = asyncio.create_task(produce())
    _running_turns.add(task)
    task.add_done_callback(_running_turns.discard)

    async def lines() -> AsyncIterator[str]:
        while (event := await queue.get()) is not None:
            yield json.dumps(event) + "\n"

    return StreamingResponse(
        lines(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get("/api/threads")
async def get_threads(limit: int = 50, offset: int = 0) -> dict:
    """List all conversation threads."""
    threads = list_threads(limit=limit, offset=offset)
    return {
        "threads": [
            ThreadSummary(
                thread_id=t.get('thread_id'),
                title=t.get('title'),
                preview=t.get('preview') or "",
                created_at=t.get('created_at'),
                updated_at=t.get('updated_at'),
                message_count=t.get('message_count')
            )
            for t in threads
        ]
    }


@app.delete("/api/threads/{thread_id}")
async def delete_thread_endpoint(thread_id: str) -> dict:
    """Delete a conversation thread."""
    success = delete_thread(thread_id)
    return {"success": success, "thread_id": thread_id}


@app.put("/api/threads/{thread_id}")
async def update_thread_endpoint(thread_id: str, req: ThreadUpdateRequest) -> dict:
    """Update thread title."""
    thread = get_thread(thread_id)
    if not thread:
        return {"error": "Thread not found", "success": False}
    
    # Update only the title
    updated = update_thread_title(thread_id, req.title)
    if not updated:
        return {"success": False, "error": "Update failed"}
    logger.info(f"Updated thread {thread_id} title to: {req.title}")
    return {"success": True, "thread_id": thread_id, "title": req.title}


@app.get("/api/threads/{thread_id}")
async def get_thread_endpoint(thread_id: str) -> dict:
    """Get thread metadata."""
    thread = get_thread(thread_id)
    if not thread:
        return {"error": "Thread not found"}
    return {
        "thread_id": thread.get('thread_id'),
        "title": thread.get('title'),
        "preview": thread.get('preview'),
        "created_at": thread.get('created_at'),
        "updated_at": thread.get('updated_at'),
        "message_count": thread.get('message_count')
    }


@app.get("/api/threads/{thread_id}/messages")
async def get_thread_messages(thread_id: str) -> dict:
    """Get all messages for a thread (for frontend display)."""
    # Check if thread exists
    thread = get_thread(thread_id)
    if not thread:
        return {"error": "Thread not found", "messages": []}
    
    messages = get_messages_for_display(thread_id)
    return {
        "thread_id": thread_id,
        "messages": messages
    }


@app.get("/api/agent/status")
async def agent_status() -> dict:
    """Check if agent mode is available."""
    try:
        agent = get_science_agent()
        return {
            "available": True,
            "message": "LangGraph agent is ready"
        }
    except Exception as e:
        return {
            "available": False,
            "message": f"Agent not available: {str(e)}"
        }


# To run: uvicorn main:app --reload --host 0.0.0.0 --port 8000
