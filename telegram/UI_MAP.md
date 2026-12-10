# Telegram Web K (`web.telegram.org/k/`) UI Map

Verified directly against live Chrome sessions and screenshots.

## 1. Layout Regions (1536px viewport)
- **Left Sidebar (`x < 420`):**
  - Top-left button (`x ~ 52, y ~ 44`): Hamburger `More` drawer normally; turns into `Back` (`←`) when Search is active.
  - Global `Search` `<input type="text">` (`x ~ 80..360, y ~ 22..66`) with inline `Clear` (`×`) button when text is entered.
  - **Empty Search focus state:** shows tabs `Chats | Channels | Apps | Posts` and quick circular avatars.
  - **Active Search results state:**
    - Filter pill chips below search bar (e.g. `Saved Messages` chip).
    - **Chats** section (local chats/contacts like `Saved Messages — chat with yourself`, rendered as `.chatlist-chat` / `[data-peer-id]` rows without `href`).
    - **Global search** section (public bots/channels showing `@handle` like `@MeanIt_Bot`, `@my_savedmessagesbot`).
    - **Messages** section (`All Chats` matching message snippets).
  - **Normal Chat List:** Folder tabs (`All`, `Favourite`, `Personal`, ...), Archived chats, and `.chatlist-chat` `<a href="#<peerId>">` rows; floating `New Chats` button sits at bottom-right (`x ~ 302..356, y ~ 627+`).
- **Main Chat Pane (`x > 420`):**
  - **Header (`y ~ 20..60`):** `.chat-info .peer-title` (e.g., `Saved Messages`, `፭ Kilo Fellowship`, or topic header `Music Zone / In Flicks Chat | T4TSA.cc`), `Search`, `More` (`⋮`).
  - **Channel View (Read-only):** message bubbles with hover-revealed `Forward` buttons (`opacityZero: true` until hovered), `Leave a comment`, and bottom `Mute` + `Send a Gift` bar.
  - **Chat / Group / Topic / Saved Messages View:** `.bubbles-group .bubble` messages (`data-mid`, `is-out`), bottom composer (`.input-message-input[contenteditable="true"]`, `Attach`, `Emoji`, `Send Voice Messages` / `Send Message`).

## 2. Menus, Selection & Modals
- **`More` (`⋮`) Dropdown:** `View as Chats`, `Select Messages` (`.btn-menu-item`, `role="menuitem"`), `Send a Gift`, `Change Wallpaper`, `Clear history`, `Delete Chat`.
- **`Select Messages` Mode:**
  - Each bubble renders an `<input type="checkbox">` around `x ~ 608..632` whose accessible name combines message text and timestamp (e.g. `120:51`).
  - Bottom toolbar replaces composer with `Delete`, `<N> messages`, and `Forward`.
  - Clicking `Delete` opens a confirmation modal with `DELETE` and `CANCEL` buttons (never auto-confirmed unless `confirm-delete` is explicitly invoked).
- **Forward Picker Modal:**
  - Centered overlay checkboxes (`x > 700`) + modal Search box (`x > 600, y < 300`).

## 3. Built-in Safeguards & Speed Rules
- **Search Result Ranking (`pickBestSearchMatch`):** Strictly prioritizes local **Chats** (and `chat with yourself`) over **Global search** `@bot` hits unless the user explicitly queries `@handle`.
- **Mandatory Chat Verification (`verifyOpenedChat`):** Always verifies `.chat-info .peer-title` (or URL hash) matches the requested chat before typing or deleting—preventing accidental sends to another open chat.
- **Viewport Click Safety (`isInViewport`):** Ensures a target's click center `(cx, cy)` is comfortably inside `[12..height-12]` and avoids clicking rows occluded by the bottom-right `New Chats` button.
- **Ethiopic Numerals:** `normalizeText()` maps `፩–፲` ↔ `1–10` so `5 kilo` matches `፭ Kilo Fellowship`.
- **Rapid Send Settle:** `send` uses `waitClearMs` + `settleMs` inside `batch` (with automatic sequential fallback) so consecutive messages are never dropped.
