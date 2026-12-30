# Science Chatbot

Ask a scientific question and get an answer with sources you can check. A LangGraph agent searches Wikipedia and arXiv, and every citation links back to where it came from. Built with FastAPI and vanilla JavaScript.

![Asking how neutron stars form and getting an answer with sources](docs/images/demo.gif)

*Waiting time shortened.*

## 📸 Screenshots

| Start a chat | Answer with sources |
|---|---|
| ![Welcome screen with suggested questions](docs/images/welcome.png) | ![Answer comparing CRISPR-Cas9 and base editing, with linked citations](docs/images/answer-light.png) |

Dark mode follows your system setting:

![Answer about dark matter in dark mode](docs/images/answer-dark.png)

## 🏗️ Architecture

```mermaid
flowchart TD
    UI["<b>Web Interface</b><br/>HTML · CSS · JavaScript"]
    API["<b>FastAPI Backend</b><br/>Python · REST API"]
    AGENT["<b>LangGraph Agent</b><br/>OpenAI · Tool calling"]
    DB[("<b>SQLite</b><br/>Chat persistence")]
    ARXIV["<b>arXiv API</b>"]
    WIKI["<b>Wikipedia API</b>"]

    UI <--> API
    API <--> AGENT
    API <--> DB
    AGENT <--> ARXIV
    AGENT <--> WIKI

    classDef api stroke:#0d9488,stroke-width:2px
    classDef agent stroke:#6366f1,stroke-width:2px
    classDef db stroke:#d97706,stroke-width:2px
    class API api
    class AGENT agent
    class DB db
```

## 🎯 Features

- **Clean chat interface** with light and dark themes, on desktop and mobile
- **Streaming answers** - See what the agent is searching for, then read the answer as it is written
- **Linked citations** - Each source marker opens the Wikipedia page or arXiv paper
- **LangGraph agents** with tools for scientific search and citation
- **Persistent conversations** - Chat history survives server restarts
- **Thread management** - Create, view, and delete conversation threads
- **RESTful API** built with FastAPI
- **Modular architecture** ready for portfolio showcase

## 📁 Project Structure

```
science_chatbot/
├── frontend/                    # Static HTML/CSS/JS interface
│   ├── index.html              # Main chat UI
│   ├── script.js               # Frontend logic
│   └── styles.css              # Styling
├── backend/                     # FastAPI server + LangGraph agents
│   ├── main.py                 # API endpoints
│   ├── config.py               # Configuration (OpenAI keys, settings)
│   ├── persistence.py          # SQLite conversation storage
│   ├── conversations.demo.db   # Optional example chat
│   ├── schemas.py              # Pydantic data models
│   ├── requirements.txt        # Python dependencies
│   ├── pytest.ini              # Pytest configuration
│   ├── .env.example             # Template for backend/.env
│   ├── agents/                 # LangGraph agent modules
│   │   ├── graph.py            # Agent workflow graph
│   │   ├── state.py            # Agent state schema
│   │   ├── prompts.py          # System and tool prompts
│   │   └── tools/              # Search and utility tools
│   │       ├── arxiv_search.py
│   │       └── wikipedia_search.py
│   └── tests/                  # Pytest test suite
│       ├── test_chat.py
│       ├── test_persistence.py
│       └── test_message_persistence.py
├── docs/images/                 # README screenshots and demo
└── README.md
```

## 🚀 Quick Start

### Prerequisites

- Python 3.11 or 3.12
- Modern web browser
- OpenAI API key

### 1. Start the backend

Choose your system:

<details open>
<summary><b>Linux / macOS</b></summary>

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
cp .env.example .env   # then add your OPENAI_API_KEY
python -m pip install -r requirements.txt
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

</details>

<details>
<summary><b>Windows (PowerShell)</b></summary>

```powershell
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
Copy-Item .env.example .env   # then add your OPENAI_API_KEY
python -m pip install -r requirements.txt
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

</details>

Set `OPENAI_API_KEY` in `backend/.env` before you ask a question. The other settings are optional:

| Setting | Default | Purpose |
|---|---|---|
| `OPENAI_MODEL` | `gpt-6-luna` | Model used for answers and arXiv queries |
| `OPENAI_REASONING_EFFORT` | `none` | `gpt-6-luna` needs `none` for tool calls through Chat Completions |
| `LANGSMITH_TRACING` | `false` | Set to `true`, with your `LANGSMITH_API_KEY`, to trace agent runs |

### 2. Start the frontend

In a second terminal, from the project root:

<details open>
<summary><b>Linux / macOS</b></summary>

```bash
cd frontend
python3 -m http.server 5500
```

</details>

<details>
<summary><b>Windows (PowerShell)</b></summary>

```powershell
cd frontend
py -m http.server 5500
```

</details>

Open `http://127.0.0.1:5500/`.

> **Note:** The frontend expects the backend at `http://127.0.0.1:8000`. If you change the port, update `CONFIG.apiBaseUrl` in `frontend/script.js`.

## 💾 Persistence & Database

The chatbot now features full conversation persistence using SQLite:

- **Messages survive server restarts** - All chat history is stored in `conversations.db`
- **Thread management** - Create, view, and delete conversation threads
- **Message history** - Click on any past conversation to load complete history
- **Automatic setup** - The database is created on first run and stays on your machine (it is ignored by git)

### Try the demo chat

`backend/conversations.demo.db` holds one example conversation. To start with it, run this in `backend/` **before** your first start, because it replaces any existing chat history:

```bash
cp conversations.demo.db conversations.db
```

### Testing Persistence

With the virtual environment active:

```bash
cd backend
pytest
```

## 🔄 Current Status

**Phase 1** (Completed):
- ✅ Frontend chat interface
- ✅ FastAPI backend skeleton

**Phase 2** (Completed):
- ✅ LangGraph agent architecture
- ✅ Scientific search tools (Wikipedia, arXiv)
- ✅ Conversation persistence with SQLite
- ✅ Thread management (create, list, delete)
- ✅ Message history across server restarts


## 🛠️ Tech Stack

- **Frontend:** Vanilla JavaScript, CSS3, HTML5
- **Backend:** FastAPI, LangGraph, Python 3.11 / 3.12
- **Database:** SQLite for conversation persistence
- **AI/Agents:** LangGraph for agent orchestration
- **Tools:** Wikipedia API, arXiv API

## 📝 Usage Flow

1. User types a scientific question in the chat input
2. Frontend sends `{"message": "...", "thread_id": "..."}` to backend
3. Backend loads previous messages from database (if any)
4. LangGraph agent processes question with full context
5. Agent may call search tools (Wikipedia, arXiv) to gather information
6. Response with citations is streamed to the browser as it is written
7. New messages are saved to database
8. Chat displays user message and bot response with sources

## 🎓 Portfolio Notes

This project demonstrates:
- Modern async Python with FastAPI
- Agent-based architecture with LangGraph
- Clean frontend-backend separation
- RESTful API design
- Modular code structure for scalability

## 🔮 Future Upgrades

- Cross-chat memory: store user preferences and profile for personalized answers across threads.
- Additional tools: integrate internet search and other client-relevant data sources.

## 🙏 Acknowledgements

- Thanks to LangChain Academy for the original learning material and LangGraph documentation that inspired and accelerated this project.
- Development was assisted by GitHub Copilot to speed up implementation and iteration.

## 📋 Roadmap

- [x] Integrate LangGraph agents with search tools
- [x] Add Wikipedia and arXiv search capabilities
- [x] Implement citation formatting
- [x] Add conversation history persistence
- [ ] Enhanced message search and filtering
- [ ] Conversation export functionality
- [x] Unit tests with pytest
- [ ] Production deployment with Docker
