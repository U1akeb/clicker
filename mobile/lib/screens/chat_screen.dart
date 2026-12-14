import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api/clicker_api.dart';
import '../native_bridge.dart';
import '../theme.dart';
import '../widgets/neon.dart';

class ChatScreen extends StatefulWidget {
  const ChatScreen({super.key, required this.api, this.pendingPrompt});

  final ClickerApi api;

  /// Set by other screens (e.g. "Ask the AI about this") to start a new chat with this prompt.
  final ValueNotifier<String?>? pendingPrompt;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final TextEditingController _controller = TextEditingController();
  final ScrollController _scroll = ScrollController();
  final GlobalKey<ScaffoldState> _scaffoldKey = GlobalKey<ScaffoldState>();

  List<ConversationSummary> _conversations = [];
  String? _activeConversationId;
  List<ChatMessage> _messages = [];
  bool _chromeConnected = false;
  bool _sending = false;
  bool _polling = false;
  String? _error;
  Timer? _poller;

  @override
  void initState() {
    super.initState();
    widget.pendingPrompt?.addListener(_onPendingPrompt);
    _refreshAll().then((_) => _onPendingPrompt());
    _poller = Timer.periodic(const Duration(seconds: 3), (_) => _refreshChat());
  }

  Future<void> _onPendingPrompt() async {
    final prompt = widget.pendingPrompt?.value;
    if (prompt == null || prompt.isEmpty) return;
    widget.pendingPrompt!.value = null;
    await _startNewChat();
    await _send(prompt);
  }

  @override
  void dispose() {
    widget.pendingPrompt?.removeListener(_onPendingPrompt);
    _poller?.cancel();
    _controller.dispose();
    _scroll.dispose();
    super.dispose();
  }

  String get _activeTitle {
    for (final c in _conversations) {
      if (c.id == _activeConversationId) return c.title;
    }
    return 'Your Agent';
  }

  bool get _isWaitingForReply {
    if (_messages.isEmpty) return false;
    final last = _messages.last;
    return last.role == 'user' && (last.status == 'queued' || last.status == 'running');
  }

  Future<void> _refreshAll() async {
    await _refreshConversations();
    await _refreshChat();
  }

  Future<void> _refreshConversations() async {
    try {
      final data = await widget.api.fetchConversations();
      if (!mounted) return;
      setState(() {
        _conversations = data.conversations;
        _activeConversationId ??= data.activeConversationId;
      });
    } catch (_) {
      // Handled by _refreshChat error banner
    }
  }

  String _messagesSignature(List<ChatMessage> list) {
    return list
        .map((m) => '${m.id}|${m.status}|${m.approval?.state ?? ''}|${m.text.length}')
        .join(';');
  }

  Future<void> _refreshChat() async {
    if (_polling) return;
    _polling = true;
    try {
      final res = await widget.api.fetchChat(_activeConversationId);
      if (!mounted) return;

      final nextConvId = res.conversationId.isNotEmpty
          ? res.conversationId
          : _activeConversationId;
      final prevById = {for (final m in _messages) m.id: m};
      final merged = res.messages.map((m) {
        final prev = prevById[m.id];
        if (prev != null &&
            prev.status == m.status &&
            prev.approval?.state == m.approval?.state &&
            prev.text == m.text) {
          return prev;
        }
        return m;
      }).toList();

      final changed = _chromeConnected != res.connected ||
          _activeConversationId != nextConvId ||
          _error != null ||
          _messagesSignature(_messages) != _messagesSignature(merged);

      if (!changed) return;

      final hadMore = merged.length > _messages.length;
      setState(() {
        _chromeConnected = res.connected;
        _activeConversationId = nextConvId;
        _messages = merged;
        _error = null;
      });
      if (hadMore) {
        _scrollToBottom();
        _refreshConversations();
      }
    } catch (e) {
      if (!mounted) return;
      final msg = e.toString().replaceFirst('Exception: ', '');
      if (_error != msg) {
        setState(() {
          _error = msg;
        });
      }
    } finally {
      _polling = false;
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) {
        _scroll.animateTo(
          _scroll.position.maxScrollExtent,
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOut,
        );
      }
    });
  }

  Future<void> _startNewChat() async {
    try {
      final conv = await widget.api.createConversation('New Chat');
      if (!mounted) return;
      setState(() {
        _activeConversationId = conv.id;
        _messages = [];
        _error = null;
      });
      await _refreshConversations();
      if (!mounted) return;
      if (_scaffoldKey.currentState?.isDrawerOpen ?? false) {
        Navigator.of(context).pop();
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    }
  }

  Future<void> _selectConversation(String id) async {
    setState(() {
      _activeConversationId = id;
      _messages = [];
    });
    if (_scaffoldKey.currentState?.isDrawerOpen ?? false) {
      Navigator.of(context).pop();
    }
    await _refreshChat();
  }

  Future<void> _deleteConversation(String id) async {
    try {
      final nextId = await widget.api.deleteConversation(id);
      if (!mounted) return;
      setState(() {
        if (_activeConversationId == id) {
          _activeConversationId = nextId.isNotEmpty ? nextId : null;
          _messages = [];
        }
      });
      await _refreshAll();
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    }
  }

  Future<void> _send([String? preset]) async {
    final text = (preset ?? _controller.text).trim();
    if (text.isEmpty || _sending) return;
    if (preset == null) _controller.clear();
    setState(() => _sending = true);
    try {
      final convId = await widget.api.sendMessage(text, _activeConversationId);
      if (convId.isNotEmpty) _activeConversationId = convId;
      await _refreshAll();
      _scrollToBottom();
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Widget _approvalCard(ChatMessage msg) {
    final approval = msg.approval!;
    final pending = approval.state == 'pending';
    final approved = approval.state == 'approved';
    final color = pending ? Neon.amber : (approved ? Neon.lime : Neon.pink);
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Neon.surfaceHigh,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: color.withValues(alpha: pending ? 0.7 : 0.35)),
        boxShadow: pending ? Neon.glow(Neon.amber, strength: 0.18, blur: 22) : null,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(pending ? Icons.front_hand_rounded : (approved ? Icons.check_circle_rounded : Icons.cancel_rounded), size: 16, color: color),
              const SizedBox(width: 7),
              Text(
                pending ? 'WAITING FOR YOUR OK' : (approved ? 'YOU APPROVED' : 'YOU SAID NO'),
                style: TextStyle(fontFamily: Neon.display, fontSize: 11, fontWeight: FontWeight.w700, letterSpacing: 0.8, color: color),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(approval.title, style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700, height: 1.3)),
          if (approval.details.isNotEmpty) ...[
            const SizedBox(height: 5),
            Text(approval.details, style: const TextStyle(fontSize: 13, height: 1.4, color: Neon.textMuted)),
          ],
          if (pending) ...[
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: FilledButton.icon(
                    style: FilledButton.styleFrom(backgroundColor: Neon.lime, foregroundColor: Neon.bg, padding: const EdgeInsets.symmetric(vertical: 12)),
                    onPressed: () => _approve(msg.id, true),
                    icon: const Icon(Icons.check_rounded, size: 19),
                    label: const Text('Yes, do it'),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(foregroundColor: Neon.pink, side: const BorderSide(color: Neon.pink), padding: const EdgeInsets.symmetric(vertical: 12)),
                    onPressed: () => _approve(msg.id, false),
                    icon: const Icon(Icons.close_rounded, size: 19),
                    label: const Text('No'),
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Future<void> _approve(String id, bool approved) async {
    // Answered here, so the notification for it is no longer needed.
    NativeBridge.cancelAlert(id);
    for (final m in _messages) {
      if (m.id == id && m.approval != null) NativeBridge.cancelAlert(m.approval!.id);
    }
    try {
      await widget.api.resolveApproval(id, approved);
      await _refreshChat();
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    }
  }

  Future<void> _copyText(String text) async {
    await Clipboard.setData(ClipboardData(text: text));
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        const SnackBar(
          content: Text('Copied to clipboard'),
          duration: Duration(seconds: 2),
          behavior: SnackBarBehavior.floating,
        ),
      );
  }

  void _openImageViewer(Uint8List bytes) {
    showDialog<void>(
      context: context,
      builder: (ctx) => Dialog(
        backgroundColor: Colors.black,
        insetPadding: const EdgeInsets.all(12),
        child: Stack(
          children: [
            InteractiveViewer(
              child: Center(child: Image.memory(bytes, fit: BoxFit.contain)),
            ),
            Positioned(
              top: 8,
              right: 8,
              child: IconButton.filled(
                onPressed: () => Navigator.of(ctx).pop(),
                icon: const Icon(Icons.close_rounded),
              ),
            ),
          ],
        ),
      ),
    );
  }

  String _formatTime(String iso) {
    final dt = DateTime.tryParse(iso)?.toLocal();
    if (dt == null) return '';
    final hh = dt.hour.toString().padLeft(2, '0');
    final mm = dt.minute.toString().padLeft(2, '0');
    return '$hh:$mm';
  }

  Widget _buildHistoryDrawer(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Drawer(
      child: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 10),
              child: Row(
                children: [
                  Container(
                    width: 32,
                    height: 32,
                    decoration: BoxDecoration(
                      color: Neon.cyan,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: const Icon(Icons.auto_awesome, color: Neon.bg, size: 18),
                  ),
                  const SizedBox(width: 10),
                  const Expanded(
                    child: Text(
                      'Chat History',
                      style: TextStyle(fontSize: 17, fontWeight: FontWeight.w600),
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
              child: SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  onPressed: _startNewChat,
                  style: FilledButton.styleFrom(
                    backgroundColor: Neon.cyan,
                    foregroundColor: Neon.bg,
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  icon: const Icon(Icons.add_rounded),
                  label: const Text('New Chat'),
                ),
              ),
            ),
            const Divider(height: 18),
            Expanded(
              child: _conversations.isEmpty
                  ? Center(
                      child: Text(
                        'No conversations yet',
                        style: TextStyle(color: cs.onSurfaceVariant),
                      ),
                    )
                  : ListView.builder(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                      itemCount: _conversations.length,
                      itemBuilder: (context, index) {
                        final conv = _conversations[index];
                        final selected = conv.id == _activeConversationId;
                        return Container(
                          margin: const EdgeInsets.only(bottom: 4),
                          decoration: BoxDecoration(
                            color: selected ? Neon.cyan.withValues(alpha: 0.12) : Colors.transparent,
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: ListTile(
                            dense: true,
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                            leading: Icon(
                              Icons.chat_bubble_outline_rounded,
                              size: 18,
                              color: selected ? Neon.cyan : cs.onSurfaceVariant,
                            ),
                            title: Text(
                              conv.title,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                              ),
                            ),
                            subtitle: conv.lastMessage.isNotEmpty
                                ? Text(
                                    conv.lastMessage,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant),
                                  )
                                : null,
                            trailing: IconButton(
                              icon: Icon(Icons.delete_outline_rounded, size: 18, color: cs.onSurfaceVariant),
                              tooltip: 'Delete chat',
                              onPressed: () => _deleteConversation(conv.id),
                            ),
                            onTap: () => _selectConversation(conv.id),
                          ),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildWelcomeState(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final starters = [
      ('What\'s on my screen?', 'Look at my active Chrome tab and tell me briefly what it shows.', Icons.visibility_outlined),
      ('Find something', 'Search Google for the latest AI news today and summarize the top 3 results.', Icons.travel_explore_rounded),
      ('Take a screenshot', '/screenshot', Icons.screenshot_monitor_rounded),
      ('Brief me now', '/brief', Icons.bolt_rounded),
    ];

    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const ClickerLogo(size: 72),
            const SizedBox(height: 16),
            const Text(
              'What should I do on your PC?',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 21, fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 6),
            Text(
              'Your agent can use your browser, read pages and report back.',
              textAlign: TextAlign.center,
              style: TextStyle(color: cs.onSurfaceVariant, fontSize: 13),
            ),
            const SizedBox(height: 22),
            Wrap(
              spacing: 10,
              runSpacing: 10,
              alignment: WrapAlignment.center,
              children: starters.map((item) {
                return InkWell(
                  borderRadius: BorderRadius.circular(14),
                  onTap: () => _send(item.$2),
                  child: Container(
                    width: 150,
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: Neon.surfaceHigh,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: Neon.border),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Icon(item.$3, size: 18, color: Neon.cyan),
                        const SizedBox(height: 8),
                        Text(
                          item.$1,
                          style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500),
                        ),
                      ],
                    ),
                  ),
                );
              }).toList(),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildMessageTile(BuildContext context, ChatMessage msg) {
    final isUser = msg.role == 'user';
    final isSystem = msg.role == 'system';
    final cs = Theme.of(context).colorScheme;
    final timeStr = _formatTime(msg.createdAt);

    if (isUser) {
      return Padding(
        padding: const EdgeInsets.only(bottom: 14, left: 48),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              decoration: BoxDecoration(
                color: Neon.surfaceHigh,
                borderRadius: BorderRadius.circular(18),
              ),
              child: SelectableText(
                msg.text,
                style: const TextStyle(fontSize: 15, height: 1.4),
              ),
            ),
            const SizedBox(height: 4),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (timeStr.isNotEmpty)
                  Text(
                    timeStr,
                    style: TextStyle(fontSize: 11, color: cs.onSurfaceVariant),
                  ),
                const SizedBox(width: 6),
                InkWell(
                  borderRadius: BorderRadius.circular(8),
                  onTap: () => _copyText(msg.text),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.copy_rounded, size: 13, color: cs.onSurfaceVariant),
                        const SizedBox(width: 4),
                        Text(
                          'Copy',
                          style: TextStyle(fontSize: 11, color: cs.onSurfaceVariant),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.only(bottom: 18, right: 8),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 30,
            height: 30,
            margin: const EdgeInsets.only(top: 2),
            decoration: BoxDecoration(
              color: isSystem ? cs.surfaceContainerHighest : Neon.cyan,
              shape: BoxShape.circle,
            ),
            child: Icon(
              isSystem ? Icons.info_outline_rounded : Icons.auto_awesome,
              size: 16,
              color: isSystem ? cs.onSurfaceVariant : Neon.bg,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Text(
                      isSystem ? 'System' : 'Your Agent',
                      style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                    ),
                    if (timeStr.isNotEmpty) ...[
                      const SizedBox(width: 8),
                      Text(
                        timeStr,
                        style: TextStyle(fontSize: 11, color: cs.onSurfaceVariant),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 4),
                if (msg.text.isNotEmpty)
                  SelectableText(
                    msg.text,
                    style: const TextStyle(fontSize: 15, height: 1.45),
                  ),
                if (msg.imageBytes != null) ...[
                  const SizedBox(height: 10),
                  GestureDetector(
                    onTap: () => _openImageViewer(msg.imageBytes!),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: Image.memory(msg.imageBytes!, fit: BoxFit.contain),
                    ),
                  ),
                ],
                if (msg.approval != null) ...[
                  const SizedBox(height: 10),
                  _approvalCard(msg),
                ],
                if (msg.text.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  InkWell(
                    borderRadius: BorderRadius.circular(8),
                    onTap: () => _copyText(msg.text),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(Icons.copy_rounded, size: 14, color: cs.onSurfaceVariant),
                          const SizedBox(width: 5),
                          Text(
                            'Copy',
                            style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final showThinking = _isWaitingForReply;

    return Scaffold(
      key: _scaffoldKey,
      drawer: _buildHistoryDrawer(context),
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.menu_rounded),
          tooltip: 'Chat history',
          onPressed: () {
            _refreshConversations();
            _scaffoldKey.currentState?.openDrawer();
          },
        ),
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              _activeTitle,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
            ),
            Row(
              children: [
                Icon(
                  Icons.circle,
                  size: 8,
                  color: _chromeConnected ? Neon.cyan : cs.outline,
                ),
                const SizedBox(width: 5),
                Text(
                  _chromeConnected ? 'Chrome Connected' : 'Chrome Offline',
                  style: TextStyle(fontSize: 11, color: cs.onSurfaceVariant),
                ),
              ],
            ),
          ],
        ),
        actions: [
          IconButton(
            onPressed: _startNewChat,
            tooltip: 'New chat',
            icon: const Icon(Icons.edit_note_rounded, size: 26),
          ),
        ],
      ),
      body: Column(
        children: [
          if (_error != null)
            MaterialBanner(
              backgroundColor: cs.errorContainer,
              content: Text(_error!, style: TextStyle(color: cs.onErrorContainer)),
              actions: [
                TextButton(
                  onPressed: _refreshAll,
                  child: const Text('Retry'),
                ),
              ],
            ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: _refreshAll,
              child: _messages.isEmpty
                  ? _buildWelcomeState(context)
                  : ListView.builder(
                      controller: _scroll,
                      padding: const EdgeInsets.fromLTRB(14, 10, 14, 14),
                      itemCount: _messages.length + (showThinking ? 1 : 0),
                      itemBuilder: (context, index) {
                        if (showThinking && index == _messages.length) {
                          return Padding(
                            padding: const EdgeInsets.only(bottom: 12),
                            child: Row(
                              children: [
                                Container(
                                  width: 30,
                                  height: 30,
                                  decoration: const BoxDecoration(
                                    color: Neon.cyan,
                                    shape: BoxShape.circle,
                                  ),
                                  child: const Icon(Icons.auto_awesome, size: 16, color: Neon.bg),
                                ),
                                const SizedBox(width: 12),
                                const SizedBox(
                                  width: 14,
                                  height: 14,
                                  child: CircularProgressIndicator(strokeWidth: 2),
                                ),
                                const SizedBox(width: 8),
                                Text(
                                  'Working on it on your PC…',
                                  style: TextStyle(color: cs.onSurfaceVariant, fontSize: 13),
                                ),
                              ],
                            ),
                          );
                        }
                        final msg = _messages[index];
                        return KeyedSubtree(
                          key: ValueKey(msg.id),
                          child: _buildMessageTile(context, msg),
                        );
                      },
                    ),
            ),
          ),
          SafeArea(
            top: false,
            child: Container(
              padding: const EdgeInsets.fromLTRB(12, 4, 12, 10),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  SizedBox(
                    height: 34,
                    child: ListView(
                      scrollDirection: Axis.horizontal,
                      children: [
                        for (final cmd in ['/status', '/tabs', '/screenshot', '/brief', '/help'])
                          Padding(
                            padding: const EdgeInsets.only(right: 8),
                            child: ActionChip(
                              label: Text(cmd, style: const TextStyle(fontSize: 12)),
                              visualDensity: VisualDensity.compact,
                              side: const BorderSide(color: Neon.border),
                              backgroundColor: Neon.surfaceHigh,
                              onPressed: () => _send(cmd),
                            ),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 8),
                  Container(
                    padding: const EdgeInsets.fromLTRB(16, 4, 6, 4),
                    decoration: BoxDecoration(
                      color: Neon.surface,
                      borderRadius: BorderRadius.circular(26),
                      border: Border.all(color: Neon.border),
                    ),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _controller,
                            minLines: 1,
                            maxLines: 5,
                            textInputAction: TextInputAction.newline,
                            style: const TextStyle(fontSize: 15),
                            decoration: InputDecoration(
                              hintText: 'Message your agent...',
                              hintStyle: TextStyle(color: cs.onSurfaceVariant),
                              border: InputBorder.none,
                              contentPadding: const EdgeInsets.symmetric(vertical: 10),
                            ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        Padding(
                          padding: const EdgeInsets.only(bottom: 4),
                          child: IconButton(
                            onPressed: _sending ? null : () => _send(),
                            style: IconButton.styleFrom(
                              backgroundColor: Neon.cyan,
                              foregroundColor: Neon.bg,
                              disabledBackgroundColor: Neon.border,
                            ),
                            icon: _sending
                                ? const SizedBox(
                                    width: 18,
                                    height: 18,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                      color: Neon.bg,
                                    ),
                                  )
                                : const Icon(Icons.arrow_upward_rounded),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
