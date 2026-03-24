/**
 * ================================================================
 * NexusAI — script.js
 * AI Chatbot with text generation + image generation
 * ================================================================
 *
 * Features:
 *   • sendMessage()     — handles chat message flow
 *   • queryAI()         — calls OpenRouter chat completion API
 *   • generateImage()   — calls Hugging Face image generation API
 *   • /image <prompt>   — inline image command in chat input
 *   • Dark/Light mode   — persisted in localStorage
 *   • API config modal  — first-run key entry, saved to localStorage
 * ================================================================
 */

/* ============================================================
   1. STATE & CONFIG
============================================================ */

/** API keys & selected model — set via the config modal. */
let CONFIG = {
  openRouterKey: "",   // OpenRouter API key  (Bearer token)
  hfKey:         "",   // Hugging Face token  (Bearer token)
  model:         "openai/gpt-4o-mini"  // Default chat model
};

/** Conversation history sent to the chat API (sliding context). */
const conversationHistory = [];

/** Maximum messages to keep in context (avoids huge payloads). */
const MAX_HISTORY = 20;

/** Style modifier appended to image prompts in the studio. */
let selectedStyle = "";

/* ============================================================
   2. DOM REFERENCES
============================================================ */
const chatWindow      = document.getElementById("chatWindow");
const chatInput       = document.getElementById("chatInput");
const sendBtn         = document.getElementById("sendBtn");
const themeToggle     = document.getElementById("themeToggle");
const clearChatBtn    = document.getElementById("clearChat");
const configModal     = document.getElementById("configModal");
const saveConfigBtn   = document.getElementById("saveConfigBtn");
const openRouterKeyEl = document.getElementById("openRouterKey");
const hfKeyEl         = document.getElementById("hfKey");
const modelSelectEl   = document.getElementById("modelSelect");
const modelBadge      = document.getElementById("modelBadge");
const welcomeScreen   = document.getElementById("welcomeScreen");
const topbarTitle     = document.getElementById("topbarTitle");

// Sidebar / navigation
const sidebar         = document.getElementById("sidebar");
const menuBtn         = document.getElementById("menuBtn");
const sidebarClose    = document.getElementById("sidebarClose");
const navChat         = document.getElementById("navChat");
const navImage        = document.getElementById("navImage");
const tabChat         = document.getElementById("tabChat");
const tabImage        = document.getElementById("tabImage");
const imgModeBtn      = document.getElementById("imgModeBtn");

// Image Studio
const generateBtn       = document.getElementById("generateBtn");
const imagePromptInput  = document.getElementById("imagePromptInput");
const studioOutput      = document.getElementById("studioOutput");
const presetChips       = document.querySelectorAll(".preset-chip");

/* ============================================================
   3. INITIALISATION
============================================================ */

/** Bootstrap the app: load persisted state, show config if needed. */
function init() {
  loadTheme();
  loadConfig();

  // Show config modal if keys not yet saved
  if (!CONFIG.openRouterKey || !CONFIG.hfKey) {
    showModal();
  }

  // Wire up all event listeners
  attachEventListeners();
}

/* ============================================================
   4. EVENT LISTENERS
============================================================ */

function attachEventListeners() {
  // Send button click
  sendBtn.addEventListener("click", () => sendMessage());

  // Enter = send, Shift+Enter = new line
  chatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  // Auto-grow textarea height as user types
  chatInput.addEventListener("input", autoGrow);

  // Theme toggle
  themeToggle.addEventListener("change", toggleTheme);

  // Clear chat
  clearChatBtn.addEventListener("click", clearChat);

  // Save API config
  saveConfigBtn.addEventListener("click", saveConfig);

  // Sidebar nav tabs
  navChat.addEventListener("click",  () => switchTab("chat"));
  navImage.addEventListener("click", () => switchTab("image"));
  imgModeBtn.addEventListener("click", () => switchTab("image")); // image icon in input bar

  // Mobile sidebar
  menuBtn.addEventListener("click", () => sidebar.classList.add("open"));
  sidebarClose.addEventListener("click", () => sidebar.classList.remove("open"));

  // Close sidebar when clicking outside on mobile
  document.addEventListener("click", (e) => {
    if (!sidebar.contains(e.target) && !menuBtn.contains(e.target)) {
      sidebar.classList.remove("open");
    }
  });

  // Quick prompt chips (welcome screen)
  chatWindow.addEventListener("click", (e) => {
    if (e.target.classList.contains("quick-chip")) {
      const text = e.target.textContent.trim();
      chatInput.value = text;
      autoGrow.call(chatInput);
      sendMessage();
    }
  });

  // Style preset chips (Image Studio)
  presetChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      presetChips.forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      selectedStyle = chip.dataset.style || "";
    });
  });

  // Generate Image (Image Studio tab)
  generateBtn.addEventListener("click", () => {
    const prompt = imagePromptInput.value.trim();
    if (!prompt) { imagePromptInput.focus(); return; }
    generateImageStudio(prompt);
  });

  // Press Enter in studio textarea to generate
  imagePromptInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      generateBtn.click();
    }
  });
}

/* ============================================================
   5. SEND MESSAGE  (main chat flow)
============================================================ */

/**
 * sendMessage()
 * Reads the chat input, decides whether to run image generation
 * (prefix /image) or a regular text query, renders the user's
 * bubble, and delegates to the correct API helper.
 */
async function sendMessage() {
  const rawInput = chatInput.value.trim();
  if (!rawInput) return;

  // Check API config before proceeding
  if (!CONFIG.openRouterKey) { showModal(); return; }

  // Detect /image command
  const imageCommandMatch = rawInput.match(/^\/image\s+(.+)/is);

  // Clear input & disable send
  chatInput.value = "";
  autoGrow.call(chatInput);
  setSendDisabled(true);

  // Hide welcome screen on first message
  if (welcomeScreen) welcomeScreen.style.display = "none";

  // Render user's message bubble
  appendMessage("user", rawInput);

  if (imageCommandMatch) {
    // ── Image via /image command ──
    const imagePrompt = imageCommandMatch[1].trim();
    if (!CONFIG.hfKey) {
      appendMessage("bot", "⚠️ Please set your **Hugging Face Token** in the config to generate images.", true);
      setSendDisabled(false);
      return;
    }
    await generateImage(imagePrompt);
  } else {
    // ── Standard text chat ──
    // Add to conversation history
    conversationHistory.push({ role: "user", content: rawInput });

    // Show typing indicator
    const typingId = showTypingIndicator();

    try {
      const reply = await queryAI(conversationHistory);

      // Save assistant reply to history
      conversationHistory.push({ role: "assistant", content: reply });
      trimHistory();

      removeTypingIndicator(typingId);
      appendMessage("bot", reply);
    } catch (err) {
      removeTypingIndicator(typingId);
      appendMessage("bot", `❌ **Error:** ${err.message}`, true);
    }
  }

  setSendDisabled(false);
  scrollToBottom();
}

/* ============================================================
   6. QUERY AI  (text completion)
============================================================ */

/**
 * queryAI(messages)
 * Sends the conversation array to OpenRouter and returns
 * the assistant's reply text.
 *
 * @param {Array<{role: string, content: string}>} messages
 * @returns {Promise<string>} The AI's reply
 */
async function queryAI(messages) {
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Authorization":    `Bearer ${CONFIG.openRouterKey}`,
      "Content-Type":     "application/json",
      "HTTP-Referer":     window.location.href,   // Optional: helps OpenRouter analytics
      "X-Title":          "NexusAI Chat"           // Optional: shown in usage dashboard
    },
    body: JSON.stringify({
      model:    CONFIG.model,
      messages: messages
    })
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    const detail  = errData?.error?.message || `HTTP ${response.status}`;
    throw new Error(detail);
  }

  const data = await response.json();

  // Extract the message text
  const reply = data?.choices?.[0]?.message?.content;
  if (!reply) throw new Error("Empty response from AI.");
  return reply;
}

/* ============================================================
   7. GENERATE IMAGE  (in chat via /image command)
============================================================ */

/**
 * generateImage(prompt)
 * Calls Hugging Face Inference API for Stable Diffusion XL,
 * receives a binary Blob, converts to object URL, and renders
 * the image inside the chat window.
 *
 * @param {string} prompt — The image description
 */
async function generateImage(prompt) {
  if (!CONFIG.hfKey) {
    appendMessage("bot", "⚠️ Hugging Face token not set. Open configuration to add it.", true);
    return;
  }

  // Show typing indicator while image is generating
  const typingId = showTypingIndicator("🎨 Painting your image…");

  try {
    const response = await fetch(
      "https://api-inference.huggingface.co/models/stabilityai/stable-diffusion-xl-base-1.0",
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${CONFIG.hfKey}`,
          "Content-Type":  "application/json"
        },
        body: JSON.stringify({ inputs: prompt })
      }
    );

    if (!response.ok) {
      const text = await response.text();
      throw new Error(text || `HTTP ${response.status}`);
    }

    // Response is a raw image blob
    const imageBlob = await response.blob();
    const imageUrl  = URL.createObjectURL(imageBlob);

    removeTypingIndicator(typingId);

    // Render image bubble in chat
    appendImageMessage(imageUrl, prompt);
  } catch (err) {
    removeTypingIndicator(typingId);
    appendMessage("bot", `❌ Image generation failed: ${err.message}`, true);
  }
}

/* ============================================================
   8. GENERATE IMAGE  (Image Studio tab)
============================================================ */

/**
 * generateImageStudio(prompt)
 * Same API call as generateImage() but outputs to the Studio
 * panel instead of the chat window.
 *
 * @param {string} prompt — base prompt from the textarea
 */
async function generateImageStudio(prompt) {
  if (!CONFIG.hfKey) { showModal(); return; }

  // Combine user prompt with selected style modifier
  const fullPrompt = selectedStyle ? `${prompt}, ${selectedStyle}` : prompt;

  // Disable button & show spinner
  generateBtn.disabled = true;
  generateBtn.querySelector(".btn-text").textContent = "Generating…";
  studioOutput.innerHTML = `
    <div class="studio-spinner">
      <div class="spinner-ring"></div>
      <span>Creating your image · this may take ~30s</span>
    </div>
  `;

  try {
    const response = await fetch(
      "https://api-inference.huggingface.co/models/stabilityai/stable-diffusion-xl-base-1.0",
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${CONFIG.hfKey}`,
          "Content-Type":  "application/json"
        },
        body: JSON.stringify({ inputs: fullPrompt })
      }
    );

    if (!response.ok) {
      const text = await response.text();
      throw new Error(text || `HTTP ${response.status}`);
    }

    const imageBlob = await response.blob();
    const imageUrl  = URL.createObjectURL(imageBlob);

    // Render in studio output
    studioOutput.innerHTML = `
      <img src="${imageUrl}" alt="Generated: ${escapeHtml(prompt)}" />
      <button class="download-btn" id="downloadStudioImg">⬇ Download</button>
    `;

    document.getElementById("downloadStudioImg").addEventListener("click", () => {
      downloadImage(imageUrl, "nexusai-image.png");
    });

  } catch (err) {
    studioOutput.innerHTML = `
      <div class="studio-placeholder">
        <div class="placeholder-icon">⚠️</div>
        <p>Error: ${escapeHtml(err.message)}</p>
      </div>
    `;
  } finally {
    generateBtn.disabled = false;
    generateBtn.querySelector(".btn-text").textContent = "Generate Image";
  }
}

/* ============================================================
   9. UI HELPERS
============================================================ */

/**
 * appendMessage(role, text, isError)
 * Creates and inserts a chat message bubble into the chat window.
 *
 * @param {"user"|"bot"} role
 * @param {string}       text     — plain text or markdown-ish
 * @param {boolean}      isError  — render with error styling
 */
function appendMessage(role, text, isError = false) {
  const isUser = role === "user";

  const row = document.createElement("div");
  row.className = `message-row ${isUser ? "user" : "bot"}`;

  // Avatar
  const avatar = document.createElement("div");
  avatar.className = `avatar ${isUser ? "user-av" : "bot-av"}`;
  avatar.textContent = isUser ? "👤" : "🤖";

  // Bubble + timestamp wrapper
  const wrap = document.createElement("div");
  wrap.className = "bubble-wrap";

  // Bubble
  const bubble = document.createElement("div");
  bubble.className = `bubble${isError ? " error" : ""}`;
  bubble.innerHTML = simpleMarkdown(text);   // Light formatting

  // Timestamp
  const ts = document.createElement("span");
  ts.className = "timestamp";
  ts.textContent = formatTime(new Date());

  wrap.appendChild(bubble);
  wrap.appendChild(ts);
  row.appendChild(avatar);
  row.appendChild(wrap);

  chatWindow.appendChild(row);
  scrollToBottom();
}

/**
 * appendImageMessage(url, prompt)
 * Renders a bot message bubble containing a generated image.
 *
 * @param {string} url    — Object URL from the blob
 * @param {string} prompt — original prompt, used as alt text
 */
function appendImageMessage(url, prompt) {
  const row = document.createElement("div");
  row.className = "message-row bot";

  const avatar = document.createElement("div");
  avatar.className = "avatar bot-av";
  avatar.textContent = "🤖";

  const wrap = document.createElement("div");
  wrap.className = "bubble-wrap";

  const bubble = document.createElement("div");
  bubble.className = "bubble";

  // Caption
  const caption = document.createElement("p");
  caption.style.marginBottom = "8px";
  caption.style.fontSize = "0.82rem";
  caption.style.color = "var(--text-secondary)";
  caption.textContent = `🎨 "${prompt}"`;

  // Image
  const img = document.createElement("img");
  img.src = url;
  img.alt = prompt;
  img.className = "chat-image";
  img.title = "Click to open full size";
  img.addEventListener("click", () => window.open(url, "_blank"));

  // Download link
  const dlRow = document.createElement("div");
  dlRow.style.marginTop = "8px";
  const dlBtn = document.createElement("button");
  dlBtn.className = "download-btn";
  dlBtn.style.position = "static";
  dlBtn.textContent = "⬇ Save Image";
  dlBtn.addEventListener("click", () => downloadImage(url, "nexusai-image.png"));

  bubble.appendChild(caption);
  bubble.appendChild(img);
  bubble.appendChild(dlRow);
  dlRow.appendChild(dlBtn);

  const ts = document.createElement("span");
  ts.className = "timestamp";
  ts.textContent = formatTime(new Date());

  wrap.appendChild(bubble);
  wrap.appendChild(ts);
  row.appendChild(avatar);
  row.appendChild(wrap);

  chatWindow.appendChild(row);
  scrollToBottom();
}

/**
 * showTypingIndicator(label)
 * Inserts an animated "typing…" bubble and returns its unique ID.
 *
 * @param {string} label — optional override text
 * @returns {string}     — element ID to remove it later
 */
function showTypingIndicator(label = "") {
  const id = `typing-${Date.now()}`;

  const row = document.createElement("div");
  row.className = "message-row bot";
  row.id = id;

  const avatar = document.createElement("div");
  avatar.className = "avatar bot-av";
  avatar.textContent = "🤖";

  const wrap = document.createElement("div");
  wrap.className = "bubble-wrap";

  const bubble = document.createElement("div");
  bubble.className = "bubble";

  if (label) {
    // Named status (e.g. image generation)
    bubble.innerHTML = `<span style="color:var(--text-secondary);font-size:.85rem">${label}</span>`;
  } else {
    // Default dots animation
    bubble.innerHTML = `
      <div class="typing-indicator">
        <span></span><span></span><span></span>
      </div>
    `;
  }

  wrap.appendChild(bubble);
  row.appendChild(avatar);
  row.appendChild(wrap);
  chatWindow.appendChild(row);
  scrollToBottom();
  return id;
}

/** Remove the typing indicator by its element ID. */
function removeTypingIndicator(id) {
  const el = document.getElementById(id);
  if (el) el.remove();
}

/** Smoothly scroll the chat window to the bottom. */
function scrollToBottom() {
  chatWindow.scrollTo({ top: chatWindow.scrollHeight, behavior: "smooth" });
}

/** Disable/enable the send button. */
function setSendDisabled(disabled) {
  sendBtn.disabled = disabled;
}

/** Clear all chat messages and reset conversation history. */
function clearChat() {
  chatWindow.innerHTML = "";
  conversationHistory.length = 0;
  // Re-attach welcome screen
  const ws = buildWelcomeScreen();
  chatWindow.appendChild(ws);
}

/* ============================================================
   10. TABS / NAVIGATION
============================================================ */

/**
 * switchTab(tab)
 * Shows the requested tab panel and updates nav button states.
 *
 * @param {"chat"|"image"} tab
 */
function switchTab(tab) {
  if (tab === "chat") {
    tabChat.classList.add("active");
    tabImage.classList.remove("active");
    navChat.classList.add("active");
    navImage.classList.remove("active");
    topbarTitle.textContent = "AI Chat";
  } else {
    tabImage.classList.add("active");
    tabChat.classList.remove("active");
    navImage.classList.add("active");
    navChat.classList.remove("active");
    topbarTitle.textContent = "Image Studio";
  }
  // Close mobile sidebar after nav tap
  sidebar.classList.remove("open");
}

/* ============================================================
   11. THEME
============================================================ */

/** Toggle between dark and light mode. */
function toggleTheme() {
  const isDark = themeToggle.checked;
  document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
  localStorage.setItem("nexusai-theme", isDark ? "dark" : "light");
}

/** Load the saved theme from localStorage. */
function loadTheme() {
  const saved = localStorage.getItem("nexusai-theme") || "dark";
  document.documentElement.setAttribute("data-theme", saved);
  themeToggle.checked = saved === "dark";
}

/* ============================================================
   12. API CONFIG
============================================================ */

/** Show the configuration modal. */
function showModal() {
  configModal.style.display = "flex";
  // Pre-fill with saved values
  openRouterKeyEl.value = CONFIG.openRouterKey;
  hfKeyEl.value         = CONFIG.hfKey;
  modelSelectEl.value   = CONFIG.model;
}

/** Read form values, persist to localStorage, hide modal. */
function saveConfig() {
  const key    = openRouterKeyEl.value.trim();
  const hfKey  = hfKeyEl.value.trim();
  const model  = modelSelectEl.value;

  if (!key || !hfKey) {
    alert("Both API keys are required to use NexusAI.");
    return;
  }

  CONFIG.openRouterKey = key;
  CONFIG.hfKey         = hfKey;
  CONFIG.model         = model;

  localStorage.setItem("nexusai-config", JSON.stringify(CONFIG));
  updateModelBadge();
  configModal.style.display = "none";
}

/** Pull config from localStorage if available. */
function loadConfig() {
  try {
    const saved = localStorage.getItem("nexusai-config");
    if (saved) {
      const parsed = JSON.parse(saved);
      CONFIG = { ...CONFIG, ...parsed };
      modelSelectEl.value = CONFIG.model;
      updateModelBadge();
    }
  } catch (_) { /* ignore */ }
}

/** Update the topbar model name badge. */
function updateModelBadge() {
  const shortNames = {
    "openai/gpt-4o-mini":                      "GPT-4o Mini",
    "openai/gpt-4o":                            "GPT-4o",
    "anthropic/claude-3-haiku":                 "Claude 3 Haiku",
    "google/gemini-flash-1.5":                  "Gemini Flash",
    "meta-llama/llama-3.1-8b-instruct:free":   "Llama 3.1 8B",
    "mistralai/mistral-7b-instruct:free":       "Mistral 7B"
  };
  modelBadge.textContent = shortNames[CONFIG.model] || CONFIG.model;
}

/* ============================================================
   13. UTILITY FUNCTIONS
============================================================ */

/**
 * simpleMarkdown(text)
 * Converts basic markdown tokens to HTML for chat bubbles.
 * Handles **bold**, *italic*, `code`, and line breaks.
 *
 * @param {string} text
 * @returns {string} HTML string
 */
function simpleMarkdown(text) {
  return text
    .replace(/&/g,  "&amp;")
    .replace(/</g,  "&lt;")
    .replace(/>/g,  "&gt;")
    .replace(/\*\*(.+?)\*\*/g,  "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g,      "<em>$1</em>")
    .replace(/`(.+?)`/g,        "<code style='background:var(--bg-elevated);padding:2px 5px;border-radius:4px;font-size:.85em'>$1</code>")
    .replace(/\n/g,             "<br>");
}

/**
 * escapeHtml(str)
 * Sanitizes a string for safe insertion as HTML attribute or text.
 *
 * @param {string} str
 * @returns {string}
 */
function escapeHtml(str) {
  return str.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}

/**
 * formatTime(date)
 * Returns a short HH:MM AM/PM string for message timestamps.
 *
 * @param {Date} date
 * @returns {string}
 */
function formatTime(date) {
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/**
 * autoGrow()
 * Makes the chat textarea grow/shrink with its content.
 * Called as an input event listener — `this` is the textarea.
 */
function autoGrow() {
  this.style.height = "auto";
  this.style.height = `${Math.min(this.scrollHeight, 160)}px`;
}

/**
 * trimHistory()
 * Keep the conversation history within MAX_HISTORY to avoid
 * sending excessively large payloads to the API.
 */
function trimHistory() {
  if (conversationHistory.length > MAX_HISTORY) {
    conversationHistory.splice(0, conversationHistory.length - MAX_HISTORY);
  }
}

/**
 * downloadImage(url, filename)
 * Triggers a browser download for an object URL blob.
 *
 * @param {string} url
 * @param {string} filename
 */
function downloadImage(url, filename) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
}

/**
 * buildWelcomeScreen()
 * Reconstructs the welcome screen DOM element.
 * Used when the chat is cleared.
 *
 * @returns {HTMLElement}
 */
function buildWelcomeScreen() {
  const ws = document.createElement("div");
  ws.className = "welcome-screen";
  ws.id = "welcomeScreen";
  ws.innerHTML = `
    <div class="welcome-icon">🤖</div>
    <h2>Welcome to NexusAI</h2>
    <p>Ask me anything, or type <code>/image &lt;prompt&gt;</code> to generate an image directly in the chat!</p>
    <div class="quick-prompts">
      <button class="quick-chip">📖 Explain quantum computing</button>
      <button class="quick-chip">✍️ Write me a poem</button>
      <button class="quick-chip">🔧 Debug my JavaScript</button>
      <button class="quick-chip">/image a futuristic city at night</button>
    </div>
  `;
  return ws;
}

/* ============================================================
   14. KICK-OFF
============================================================ */
init();
