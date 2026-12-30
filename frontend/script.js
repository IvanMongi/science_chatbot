// Configuration
const CONFIG = {
  apiBaseUrl: 'http://127.0.0.1:8000',
  suggestedPrompts: [
    'What evidence supports dark matter?',
    'Explain the Krebs cycle and its key steps.',
    'What are the differences between CRISPR-Cas9 and base editing?',
    'Summarize the original transformers paper (2017).'
  ]
};

// DOM elements
const byId = (id) => document.getElementById(id);
const sidebarEl = byId('sidebar');
const backdropEl = byId('backdrop');
const menuBtn = byId('menu');
const threadListEl = byId('thread-list');
const titleEl = byId('chat-title');
const scrollerEl = byId('scroller');
const welcomeEl = byId('welcome');
const suggestionsEl = byId('suggestions');
const chatEl = byId('chat');
const formEl = byId('chat-form');
const inputEl = byId('input');
const sendBtn = byId('send');

// State
let threads = [];
let currentThreadId = null;
let isLoading = false;
// Changes whenever another chat is opened, so late responses are not drawn in the wrong one
let viewId = 0;

const ICONS = {
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>',
  delete: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
};

/** Create an element with an optional class and text. */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Call the backend and return parsed JSON, throwing on HTTP errors. */
async function api(path, options = {}) {
  const res = await fetch(`${CONFIG.apiBaseUrl}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
}

// ---------------------------------------------------------------- Threads

async function loadThreads() {
  try {
    const data = await api('/api/threads');
    threads = data.threads || [];
  } catch (err) {
    console.error('Error loading threads:', err);
  }
  renderThreads();
}

function threadAction(kind, label, onClick) {
  const btn = el('button', `icon-btn thread-${kind}`);
  btn.type = 'button';
  btn.innerHTML = ICONS[kind];
  btn.title = label;
  btn.setAttribute('aria-label', label);
  btn.addEventListener('click', onClick);
  return btn;
}

function renderThreads() {
  threadListEl.replaceChildren(...threads.map((thread) => {
    const isActive = thread.thread_id === currentThreadId;
    const item = el('div', `thread${isActive ? ' active' : ''}`);

    const open = el('button', 'thread-open', thread.title || 'Untitled');
    open.type = 'button';
    open.title = thread.title || 'Untitled';
    if (isActive) open.setAttribute('aria-current', 'page');
    open.addEventListener('click', () => openThread(thread.thread_id));

    item.append(
      open,
      threadAction('edit', 'Rename chat', () => renameThread(thread)),
      threadAction('delete', 'Delete chat', () => deleteThread(thread.thread_id))
    );
    return item;
  }));

  const current = threads.find((t) => t.thread_id === currentThreadId);
  titleEl.textContent = current ? current.title : 'New chat';
}

/** Reset the conversation area for another chat. */
function switchView(threadId) {
  viewId += 1;
  currentThreadId = threadId;
  chatEl.replaceChildren();
  setLoading(false);
  setSidebarOpen(false);
  renderThreads();
}

function startNewChat() {
  switchView(null);
  welcomeEl.hidden = false;
  inputEl.focus();
}

async function openThread(threadId) {
  switchView(threadId);
  welcomeEl.hidden = true;
  const view = viewId;

  try {
    const data = await api(`/api/threads/${threadId}/messages`);
    if (view !== viewId) return;
    const messages = data.messages || [];
    welcomeEl.hidden = messages.length > 0;
    messages.forEach((m) => addMessage(m.role === 'user' ? 'user' : 'bot', m.content));
    scrollerEl.scrollTop = 0;
  } catch (err) {
    console.error('Error loading messages:', err);
    if (view === viewId) addMessage('error', 'Could not load this conversation. Check that the backend is running.');
  }
}

async function renameThread(thread) {
  const title = prompt('Rename chat', thread.title)?.trim();
  if (!title || title === thread.title) return;

  try {
    const data = await api(`/api/threads/${thread.thread_id}`, {
      method: 'PUT',
      body: JSON.stringify({ title })
    });
    if (!data.success) throw new Error(data.error);
    await loadThreads();
  } catch (err) {
    console.error('Error renaming thread:', err);
    alert('Could not rename this chat.');
  }
}

async function deleteThread(threadId) {
  if (!confirm('Delete this conversation?')) return;

  try {
    const data = await api(`/api/threads/${threadId}`, { method: 'DELETE' });
    if (!data.success) throw new Error('Delete failed');
    if (currentThreadId === threadId) startNewChat();
    await loadThreads();
  } catch (err) {
    console.error('Error deleting thread:', err);
    alert('Could not delete this chat.');
  }
}

// --------------------------------------------------------------- Messages

const CITATION = /\[([WA]\d+(?:\s*,\s*[WA]\d+)*)\]/g;

/**
 * Split an answer into its body and its "References" list.
 * If the list has an unexpected format, the text is left untouched. While the
 * answer is still streaming, an unfinished list is hidden instead.
 */
function splitReferences(text, streaming) {
  const heading = /^[ \t]*(?:#+[ \t]*)?(?:\*\*)?(?:References?|Sources?):?(?:\*\*)?:?[ \t]*$/gim;
  const match = [...text.matchAll(heading)].pop();
  if (!match) return { body: text, sources: [] };

  const body = text.slice(0, match.index).trimEnd();
  if (streaming) return { body, sources: [] };

  const lines = text.slice(match.index + match[0].length).split('\n').filter((l) => l.trim());
  const sources = [];
  for (const line of lines) {
    const id = line.match(/\[([WA]\d+)\]/);
    const url = line.match(/https?:\/\/[^\s<>\]]+/);
    if (!id || !url) return { body: text, sources: [] };
    // Drop the closing bracket of a markdown link, but keep Wikipedia's "Name_(topic)"
    let href = url[0];
    while (href.endsWith(')') && href.split(')').length > href.split('(').length) href = href.slice(0, -1);
    sources.push({ id: id[1], url: href });
  }
  return { body, sources };
}

function sourceName(url) {
  try {
    const { hostname, pathname } = new URL(url);
    const page = decodeURIComponent(pathname.split('/').slice(2).join('/')).replace(/_/g, ' ');
    if (hostname.endsWith('wikipedia.org')) return page || hostname;
    if (hostname.endsWith('arxiv.org')) return `arXiv ${page}`;
    return hostname;
  } catch {
    return url;
  }
}

function externalLink(className, url, text) {
  const link = el('a', className, text);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

/** Turn [W1] markers into links to their source, or plain labels while streaming. */
function linkCitations(root, sources, streaming) {
  const urls = new Map(sources.map((s) => [s.id, s.url]));
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) {
    if (!walker.currentNode.parentElement.closest('a, code')) nodes.push(walker.currentNode);
  }

  nodes.forEach((node) => {
    const parts = [];
    let last = 0;
    for (const match of node.data.matchAll(CITATION)) {
      const ids = match[1].split(/\s*,\s*/);
      if (!streaming && !ids.every((id) => urls.has(id))) continue;
      parts.push(node.data.slice(last, match.index));
      ids.forEach((id) => {
        if (streaming) {
          parts.push(el('span', 'cite', id));
          return;
        }
        const link = externalLink('cite', urls.get(id), id);
        link.title = sourceName(urls.get(id));
        parts.push(link);
      });
      last = match.index + match[0].length;
    }
    if (parts.length) node.replaceWith(...parts, node.data.slice(last));
  });
}

function renderAnswer(text, streaming = false) {
  const answer = el('div', 'answer');
  if (!window.marked || !window.DOMPurify) {
    answer.classList.add('plain');
    answer.textContent = text;
    return answer;
  }

  const { body, sources } = splitReferences(text, streaming);
  answer.innerHTML = DOMPurify.sanitize(marked.parse(body));
  answer.querySelectorAll('a').forEach((a) => {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  });
  linkCitations(answer, sources, streaming);

  if (sources.length) {
    const list = el('div', 'sources');
    list.append(el('h3', '', 'Sources'));
    sources.forEach(({ id, url }) => {
      const link = externalLink('source', url);
      link.append(el('span', 'source-id', id), el('span', 'source-name', sourceName(url)));
      list.append(link);
    });
    answer.append(list);
  }
  return answer;
}

/**
 * Add a message to the conversation.
 * @param {'user'|'bot'|'error'} role
 */
function addMessage(role, text) {
  const message = el('article', `message ${role}`);
  message.append(role === 'bot' ? renderAnswer(text) : el('div', 'bubble', text));
  chatEl.append(message);
  // Show the start of an answer rather than its end
  message.scrollIntoView({ block: role === 'bot' ? 'nearest' : 'end' });
  return message;
}

/** Show progress and then the answer as it is written. */
function addLiveAnswer() {
  const message = el('article', 'message bot');
  const status = el('div', 'status', 'Thinking');
  message.append(status);
  chatEl.append(message);
  message.scrollIntoView({ block: 'end' });
  // Screen readers announce the finished answer, not every update
  chatEl.setAttribute('aria-busy', 'true');

  let text = '';
  let frame = 0;

  // Keep following the answer unless the reader has scrolled up
  function update(...content) {
    const atBottom = scrollerEl.scrollHeight - scrollerEl.scrollTop - scrollerEl.clientHeight < 60;
    message.replaceChildren(...content);
    if (atBottom) scrollerEl.scrollTop = scrollerEl.scrollHeight;
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    chatEl.removeAttribute('aria-busy');
  }

  return {
    search(query) {
      cancelAnimationFrame(frame);
      frame = 0;
      text = '';
      status.textContent = query ? `Searching for “${query}”` : 'Searching';
      update(status);
    },
    token(chunk) {
      text += chunk;
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        update(renderAnswer(text, true));
      });
    },
    done(reply) {
      stop();
      update(renderAnswer(reply || 'No response'));
    },
    fail(error) {
      stop();
      message.className = 'message error';
      update(el('div', 'bubble', error));
    }
  };
}

/** Yield each JSON line of a streamed response. */
async function* readEvents(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) yield JSON.parse(line);
  }
}

function setLoading(value) {
  isLoading = value;
  sendBtn.disabled = value;
}

async function sendMessage(text) {
  if (isLoading) return;
  const view = viewId;
  welcomeEl.hidden = true;
  addMessage('user', text);
  const live = addLiveAnswer();
  setLoading(true);

  let finished = false;
  try {
    const res = await fetch(`${CONFIG.apiBaseUrl}/api/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text, thread_id: currentThreadId })
    });
    if (!res.ok) throw new Error(`Request failed (${res.status})`);

    for await (const event of readEvents(res)) {
      if (event.type === 'done' || event.type === 'error') finished = true;
      if (view !== viewId) continue;
      if (event.type === 'thread') currentThreadId = event.thread_id;
      else if (event.type === 'search') live.search(event.query);
      else if (event.type === 'token') live.token(event.text);
      else if (event.type === 'done') live.done(event.reply);
      else if (event.type === 'error') live.fail(event.message);
    }
    if (!finished) throw new Error('The answer was cut off');
  } catch (err) {
    console.error('Chat error:', err);
    if (view === viewId) live.fail('Lost the connection to the backend. Check that it is running, then try again.');
  }

  if (view === viewId) {
    setLoading(false);
    inputEl.focus();
  }
  await loadThreads();
}

// --------------------------------------------------------------------- UI

function setSidebarOpen(open) {
  sidebarEl.classList.toggle('open', open);
  backdropEl.hidden = !open;
  menuBtn.setAttribute('aria-expanded', String(open));
}

function resizeInput() {
  inputEl.style.height = 'auto';
  inputEl.style.height = `${inputEl.scrollHeight}px`;
}

function renderSuggestions() {
  suggestionsEl.replaceChildren(...CONFIG.suggestedPrompts.map((text) => {
    const btn = el('button', 'suggestion', text);
    btn.type = 'button';
    btn.addEventListener('click', () => sendMessage(text));
    return btn;
  }));
}

formEl.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = inputEl.value.trim();
  if (!text || isLoading) return;
  inputEl.value = '';
  resizeInput();
  sendMessage(text);
});

// Enter sends, Shift+Enter adds a line
inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    formEl.requestSubmit();
  }
});
inputEl.addEventListener('input', resizeInput);

byId('new-chat').addEventListener('click', startNewChat);
menuBtn.addEventListener('click', () => setSidebarOpen(!sidebarEl.classList.contains('open')));
backdropEl.addEventListener('click', () => setSidebarOpen(false));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setSidebarOpen(false);
});

renderSuggestions();
loadThreads();
