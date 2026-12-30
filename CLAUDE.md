# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

All backend commands run from the `backend/` directory (paths and imports assume this cwd).

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

Frontend (separate terminal, no build step — static files served as-is):

```powershell
cd frontend
python -m http.server 5500
```
Open `http://127.0.0.1:5500/`. The frontend's API base URL is hardcoded in `frontend/script.js` (`CONFIG.apiBaseUrl`) — update it there if the backend port changes.

Tests run with pytest (configured in `backend/pytest.ini`), from `backend/` with the venv active:
```powershell
pytest
pytest tests/test_chat.py -k duplicate   # a single test
```
`tests/test_chat.py` uses a fake model and a temporary database. The other two test files write to the real `conversations.db` in the current directory, and `test_message_persistence.py` leaves a "Test Thread" behind.

## Architecture

**Two independent env-loading paths.** `config.py`'s `Settings` (pydantic-settings) reads `.env` directly into typed fields (`openai_api_key`, `log_level`, `cors_origins`, etc.) but never touches `os.environ`. Separately, `main.py` calls `load_dotenv()` as its very first import, which populates `os.environ` for libraries that read env vars themselves rather than going through `Settings` — notably the LangSmith tracer (`LANGSMITH_TRACING`/`LANGSMITH_API_KEY`/`LANGSMITH_ENDPOINT`/`LANGSMITH_PROJECT`), which `langchain-core` auto-attaches with no explicit code wiring. Both loaders are needed; they're not redundant. Several `Settings` fields (`api_host`, `api_port`, `default_search_limit`, `enable_agent_mode`) are declared but not currently read anywhere — the uvicorn command's `--host`/`--port` flags are what actually control the server, not `settings.api_host`/`api_port`.

**Agent graph** (`backend/agents/graph.py`): a two-node LangGraph `StateGraph` — `generate` (calls `ChatOpenAI` bound to a single tool, with `SYSTEM_PROMPT` prepended) and `tools` (a `ToolNode`), looping via `tools_condition` until the model stops requesting tool calls. `AgentState` (`agents/state.py`) is a bare `MessagesState` subclass. The only tool, `search_tool` in `graph.py`, internally fans out to both `agents/tools/wikipedia_search.search_wikipedia` (always) and `agents/tools/arxiv_search.search_arxiv` (only if the question matches a keyword heuristic like "paper"/"study"/"research" — marked as a TODO to replace with real classification). The compiled agent is cached process-wide via `@lru_cache` on `get_science_agent()`, so it's built once per process, not per request. Both this LLM and `arxiv_search.py`'s query-rewriting LLM use `settings.openai_model` (`gpt-6-luna`) and `settings.openai_reasoning_effort`. Keep the effort at `none`: on Chat Completions, `gpt-6-luna` only supports function calling with that value.

**Conversation history has one source: `conversations.db`** (SQLite, path relative to cwd — hence must run from `backend/`), with two tables: `conversation_threads` (metadata) and `messages` (full turn-by-turn history including serialized tool calls). Each request loads the thread's messages with `load_messages_from_db`, appends the new user message, runs the agent on the full list, then stores the new ones with `save_messages_to_db`, which skips as many messages as are already stored. The graph is deliberately compiled without a checkpointer: LangGraph would prepend its own copy of the history and every follow-up would be saved twice.

**Streaming.** `run_turn` in `main.py` runs a turn and yields events (`thread`, `search`, `token`, `done`, `error`). `/api/chat/stream` sends them as newline-delimited JSON and is what the frontend uses; `/api/chat` collects them into a single response. The streamed turn runs in its own task so it is saved even if the client disconnects. Avoid blocking calls in the graph or tools, since they stall every open stream.

**Citation contract.** `SYSTEM_PROMPT` (`agents/prompts.py`) instructs the model to cite sources as `[W1]`, `[A2]`, etc., matching the order Wikipedia/arXiv results are returned in `search_tool`. If the result shape or ordering from the search tools changes, the prompt's citation instructions and examples need to stay in sync.

**Wikipedia tool** (`agents/tools/wikipedia_search.py`) talks to Wikimedia's REST API directly (not a wrapper library) and self-throttles (`_throttle`, `_get_with_backoff`) to respect rate limits, with a required custom `User-Agent` (`settings.wikimedia_user_agent`) per Wikimedia bot policy.

**Frontend rendering** (`frontend/script.js`): answers go through `marked` and then `DOMPurify`. `splitReferences` parses the trailing "References:" list (`[W1] https://...`) into source links, and `linkCitations` turns the inline markers into links. If the format in `SYSTEM_PROMPT` changes, update these too.
