import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'api/clicker_api.dart';

void main() {
  runApp(const ClickerApp());
}

class NativeBridge {
  static const _channel = MethodChannel('com.clicker.clicker/native');

  static Future<({String baseUrl, String bearerToken})> loadConfig() async {
    try {
      final res = await _channel.invokeMapMethod<String, dynamic>('loadConfig');
      return (
        baseUrl: (res?['baseUrl'] ?? '').toString(),
        bearerToken: (res?['bearerToken'] ?? '').toString(),
      );
    } catch (_) {
      return (baseUrl: '', bearerToken: '');
    }
  }

  static Future<void> saveConfig(String baseUrl, String bearerToken) async {
    try {
      await _channel.invokeMethod('saveConfig', {
        'baseUrl': baseUrl,
        'bearerToken': bearerToken,
      });
    } catch (_) {}
  }

  static Future<({String versionName, int versionCode})> getAppVersion() async {
    try {
      final res = await _channel.invokeMapMethod<String, dynamic>('getAppVersion');
      return (
        versionName: (res?['versionName'] ?? '1.0.1').toString(),
        versionCode: (res?['versionCode'] as num?)?.toInt() ?? 2,
      );
    } catch (_) {
      return (versionName: '1.0.1', versionCode: 2);
    }
  }

  static Future<String> getCacheDir() async {
    final path = await _channel.invokeMethod<String>('getCacheDir');
    return path ?? '/data/local/tmp';
  }

  static Future<({String abi, List<Map<String, dynamic>> entries})?> getInstalledApkInfo() async {
    try {
      final res = await _channel.invokeMapMethod<String, dynamic>('getInstalledApkInfo');
      if (res == null) return null;
      final abi = (res['abi'] ?? 'arm64-v8a').toString();
      final rawEntries = res['entries'] as List<dynamic>? ?? const [];
      final entries = rawEntries
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      return (abi: abi, entries: entries);
    } catch (_) {
      return null;
    }
  }

  static Future<void> applyApkPatch(String patchPath, String outPath) async {
    await _channel.invokeMethod('applyApkPatch', {
      'patchPath': patchPath,
      'outPath': outPath,
    });
  }

  static Future<void> installApk(String path) async {
    await _channel.invokeMethod('installApk', {'path': path});
  }
}

class ClickerApp extends StatelessWidget {
  const ClickerApp({super.key});

  @override
  Widget build(BuildContext context) {
    const emerald = Color(0xFF10A37F);
    return MaterialApp(
      title: 'Clicker',
      debugShowCheckedModeBanner: false,
      themeMode: ThemeMode.dark,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: emerald,
          brightness: Brightness.light,
        ),
      ),
      darkTheme: ThemeData(
        useMaterial3: true,
        scaffoldBackgroundColor: const Color(0xFF0D0F12),
        colorScheme: ColorScheme.fromSeed(
          seedColor: emerald,
          brightness: Brightness.dark,
          surface: const Color(0xFF15181E),
        ),
        appBarTheme: const AppBarTheme(
          backgroundColor: Color(0xFF0D0F12),
          surfaceTintColor: Colors.transparent,
          elevation: 0,
        ),
        drawerTheme: const DrawerThemeData(
          backgroundColor: Color(0xFF13161B),
        ),
        navigationBarTheme: const NavigationBarThemeData(
          backgroundColor: Color(0xFF111419),
          indicatorColor: Color(0x3310A37F),
        ),
      ),
      home: const ClickerHomeShell(),
    );
  }
}

class ClickerHomeShell extends StatefulWidget {
  const ClickerHomeShell({super.key, this.api});

  final ClickerApi? api;

  @override
  State<ClickerHomeShell> createState() => _ClickerHomeShellState();
}

class _ClickerHomeShellState extends State<ClickerHomeShell> {
  late final ClickerApi _api = widget.api ?? ClickerApi();
  int _tabIndex = 0;

  @override
  void initState() {
    super.initState();
    _loadSavedConfig();
  }

  Future<void> _loadSavedConfig() async {
    final cfg = await NativeBridge.loadConfig();
    if (!mounted) return;
    if (cfg.baseUrl.isNotEmpty || cfg.bearerToken.isNotEmpty) {
      setState(() {
        if (cfg.baseUrl.isNotEmpty) _api.baseUrl = cfg.baseUrl;
        if (cfg.bearerToken.isNotEmpty) _api.bearerToken = cfg.bearerToken;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final pages = [
      ChatScreen(api: _api),
      ControlsScreen(api: _api),
      SettingsScreen(api: _api),
    ];

    return Scaffold(
      body: IndexedStack(index: _tabIndex, children: pages),
      bottomNavigationBar: NavigationBar(
        height: 66,
        selectedIndex: _tabIndex,
        onDestinationSelected: (idx) => setState(() => _tabIndex = idx),
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.chat_bubble_outline_rounded),
            selectedIcon: Icon(Icons.chat_bubble_rounded),
            label: 'Chat',
          ),
          NavigationDestination(
            icon: Icon(Icons.mouse_outlined),
            selectedIcon: Icon(Icons.mouse_rounded),
            label: 'Controls',
          ),
          NavigationDestination(
            icon: Icon(Icons.settings_outlined),
            selectedIcon: Icon(Icons.settings_rounded),
            label: 'Settings',
          ),
        ],
      ),
    );
  }
}

class ChatScreen extends StatefulWidget {
  const ChatScreen({super.key, required this.api});

  final ClickerApi api;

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
    _refreshAll();
    _poller = Timer.periodic(const Duration(seconds: 3), (_) => _refreshChat());
  }

  @override
  void dispose() {
    _poller?.cancel();
    _controller.dispose();
    _scroll.dispose();
    super.dispose();
  }

  String get _activeTitle {
    for (final c in _conversations) {
      if (c.id == _activeConversationId) return c.title;
    }
    return 'Clicker AI';
  }

  bool get _isWaitingForReply {
    if (_messages.isEmpty) return false;
    final last = _messages.last;
    return last.role == 'user' && last.status == 'queued';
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

  Future<void> _approve(String id, bool approved) async {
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
                      color: const Color(0xFF10A37F),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: const Icon(Icons.auto_awesome, color: Colors.white, size: 18),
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
                    backgroundColor: const Color(0xFF10A37F),
                    foregroundColor: Colors.white,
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
                            color: selected ? const Color(0x2610A37F) : Colors.transparent,
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: ListTile(
                            dense: true,
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                            leading: Icon(
                              Icons.chat_bubble_outline_rounded,
                              size: 18,
                              color: selected ? const Color(0xFF10A37F) : cs.onSurfaceVariant,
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
      ('Check Chrome status', '/status', Icons.monitor_heart_outlined),
      ('List open tabs', '/tabs', Icons.tab_rounded),
      ('Take a screenshot', '/screenshot', Icons.screenshot_monitor_rounded),
      ('Say hello', 'hi', Icons.waving_hand_outlined),
    ];

    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 56,
              height: 56,
              decoration: BoxDecoration(
                color: const Color(0xFF10A37F),
                borderRadius: BorderRadius.circular(18),
              ),
              child: const Icon(Icons.auto_awesome, color: Colors.white, size: 30),
            ),
            const SizedBox(height: 16),
            const Text(
              'What can I automate for you?',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 21, fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 6),
            Text(
              'Send a prompt or tap a quick action below.',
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
                      color: const Color(0xFF171A21),
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: Colors.white12),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Icon(item.$3, size: 18, color: const Color(0xFF10A37F)),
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
                color: const Color(0xFF232730),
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
              color: isSystem ? cs.surfaceContainerHighest : const Color(0xFF10A37F),
              shape: BoxShape.circle,
            ),
            child: Icon(
              isSystem ? Icons.info_outline_rounded : Icons.auto_awesome,
              size: 16,
              color: isSystem ? cs.onSurfaceVariant : Colors.white,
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
                      isSystem ? 'System' : 'Clicker AI',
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
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: const Color(0xFF171A21),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: Colors.white12),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          msg.approval!.title,
                          style: const TextStyle(fontWeight: FontWeight.w600),
                        ),
                        if (msg.approval!.details.isNotEmpty) ...[
                          const SizedBox(height: 4),
                          Text(
                            msg.approval!.details,
                            style: TextStyle(fontSize: 13, color: cs.onSurfaceVariant),
                          ),
                        ],
                        const SizedBox(height: 8),
                        if (msg.approval!.state == 'pending')
                          Row(
                            children: [
                              FilledButton.icon(
                                onPressed: () => _approve(msg.id, true),
                                icon: const Icon(Icons.check, size: 18),
                                label: const Text('Approve'),
                              ),
                              const SizedBox(width: 8),
                              OutlinedButton.icon(
                                onPressed: () => _approve(msg.id, false),
                                icon: const Icon(Icons.close, size: 18),
                                label: const Text('Reject'),
                              ),
                            ],
                          )
                        else
                          Text(
                            'Status: ${msg.approval!.state.toUpperCase()}',
                            style: TextStyle(
                              fontWeight: FontWeight.w600,
                              color: msg.approval!.state == 'approved'
                                  ? const Color(0xFF10A37F)
                                  : cs.error,
                            ),
                          ),
                      ],
                    ),
                  ),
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
                  color: _chromeConnected ? const Color(0xFF10A37F) : cs.outline,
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
                                    color: Color(0xFF10A37F),
                                    shape: BoxShape.circle,
                                  ),
                                  child: const Icon(Icons.auto_awesome, size: 16, color: Colors.white),
                                ),
                                const SizedBox(width: 12),
                                const SizedBox(
                                  width: 14,
                                  height: 14,
                                  child: CircularProgressIndicator(strokeWidth: 2),
                                ),
                                const SizedBox(width: 8),
                                Text(
                                  'Thinking...',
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
                        for (final cmd in ['/status', '/tabs', '/screenshot'])
                          Padding(
                            padding: const EdgeInsets.only(right: 8),
                            child: ActionChip(
                              label: Text(cmd, style: const TextStyle(fontSize: 12)),
                              visualDensity: VisualDensity.compact,
                              side: const BorderSide(color: Colors.white12),
                              backgroundColor: const Color(0xFF171A21),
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
                      color: const Color(0xFF1B1F27),
                      borderRadius: BorderRadius.circular(26),
                      border: Border.all(color: Colors.white12),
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
                              hintText: 'Message Clicker...',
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
                              backgroundColor: const Color(0xFF10A37F),
                              foregroundColor: Colors.white,
                              disabledBackgroundColor: Colors.white12,
                            ),
                            icon: _sending
                                ? const SizedBox(
                                    width: 18,
                                    height: 18,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                      color: Colors.white,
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

class ControlsScreen extends StatefulWidget {
  const ControlsScreen({super.key, required this.api});

  final ClickerApi api;

  @override
  State<ControlsScreen> createState() => _ControlsScreenState();
}

class _ControlsScreenState extends State<ControlsScreen> {
  String _output = 'Tap an action to control Chrome remotely.';
  Uint8List? _screenshot;
  bool _busy = false;

  Future<void> _run(Future<void> Function() fn) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await fn();
    } catch (e) {
      if (!mounted) return;
      setState(() => _output = 'Error: ${e.toString().replaceFirst('Exception: ', '')}');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Quick Controls')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              FilledButton.icon(
                onPressed: _busy
                    ? null
                    : () => _run(() async {
                          final shot = await widget.api.fetchScreenshot();
                          setState(() {
                            _screenshot = shot.imageBytes;
                            _output = '${shot.title}\n${shot.url}';
                          });
                        }),
                icon: const Icon(Icons.screenshot_monitor),
                label: const Text('Screenshot'),
              ),
              OutlinedButton.icon(
                onPressed: _busy
                    ? null
                    : () => _run(() async {
                          final tabs = await widget.api.runCommand('list_tabs') as List<dynamic>;
                          setState(() {
                            _output = tabs
                                .map((t) => '[${t['id']}] ${t['title'] ?? t['url']}')
                                .join('\n');
                          });
                        }),
                icon: const Icon(Icons.tab),
                label: const Text('List Tabs'),
              ),
              OutlinedButton.icon(
                onPressed: _busy
                    ? null
                    : () => _run(() async {
                          await widget.api.runCommand('demo');
                          setState(() => _output = 'Cursor demo ran on active tab.');
                        }),
                icon: const Icon(Icons.ads_click),
                label: const Text('Cursor Demo'),
              ),
              OutlinedButton.icon(
                onPressed: _busy
                    ? null
                    : () => _run(() async {
                          await widget.api.runCommand('detach');
                          setState(() => _output = 'Detached Chrome debugger.');
                        }),
                icon: const Icon(Icons.stop_circle_outlined),
                label: const Text('Detach'),
              ),
            ],
          ),
          const SizedBox(height: 16),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: SelectableText(_output),
            ),
          ),
          if (_screenshot != null) ...[
            const SizedBox(height: 16),
            ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: Image.memory(_screenshot!, fit: BoxFit.contain),
            ),
          ],
        ],
      ),
    );
  }
}

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key, required this.api});

  final ClickerApi api;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  late final TextEditingController _urlCtrl = TextEditingController(text: widget.api.baseUrl);
  late final TextEditingController _tokenCtrl = TextEditingController(text: widget.api.bearerToken);
  bool _obscure = true;
  String _status = '';
  String _updateStatus = '';
  double? _downloadProgress;
  bool _updating = false;
  String _installedVersion = '';

  @override
  void initState() {
    super.initState();
    _initFields();
  }

  Future<void> _initFields() async {
    final cfg = await NativeBridge.loadConfig();
    final ver = await NativeBridge.getAppVersion();
    if (!mounted) return;
    setState(() {
      if (cfg.baseUrl.isNotEmpty) {
        widget.api.baseUrl = cfg.baseUrl;
        _urlCtrl.text = cfg.baseUrl;
      }
      if (cfg.bearerToken.isNotEmpty) {
        widget.api.bearerToken = cfg.bearerToken;
        _tokenCtrl.text = cfg.bearerToken;
      }
      _installedVersion = 'v${ver.versionName} (build ${ver.versionCode})';
    });
  }

  @override
  void dispose() {
    _urlCtrl.dispose();
    _tokenCtrl.dispose();
    super.dispose();
  }

  Future<void> _saveAndTest() async {
    widget.api.baseUrl = _urlCtrl.text.trim();
    widget.api.bearerToken = _tokenCtrl.text.trim();
    await NativeBridge.saveConfig(widget.api.baseUrl, widget.api.bearerToken);
    setState(() => _status = 'Checking connection...');
    try {
      final health = await widget.api.health();
      final chat = await widget.api.fetchChat();
      if (!mounted) return;
      setState(() {
        _status =
            'Connected & saved! Chrome extension: ${chat.connected ? "Connected" : "Disconnected"} (health=${health['ok']}).';
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _status = 'Failed: ${e.toString().replaceFirst('Exception: ', '')}');
    }
  }

  Future<void> _checkAndInstallUpdate() async {
    if (_updating) return;
    widget.api.baseUrl = _urlCtrl.text.trim();
    widget.api.bearerToken = _tokenCtrl.text.trim();
    setState(() {
      _updating = true;
      _downloadProgress = null;
      _updateStatus = 'Checking server for updates...';
    });
    try {
      final localVer = await NativeBridge.getAppVersion();
      final apkInfo = await NativeBridge.getInstalledApkInfo();
      final remote = await widget.api.fetchAppVersion(abi: apkInfo?.abi);
      if (!remote.apkAvailable) {
        if (!mounted) return;
        setState(() => _updateStatus = 'No APK found on server yet.');
        return;
      }
      if (!mounted) return;
      final isNewer = remote.versionCode > localVer.versionCode;
      final cacheDir = await NativeBridge.getCacheDir();
      final apkFile = '$cacheDir/clicker-update.apk';
      var patchedOk = false;

      if (remote.patchSupported && apkInfo != null && apkInfo.entries.isNotEmpty) {
        try {
          setState(() {
            _updateStatus = isNewer
                ? 'New version v${remote.versionName} (${remote.versionCode})! Downloading delta patch...'
                : 'Downloading delta patch for v${remote.versionName} (${remote.versionCode})...';
          });
          final patchFile = '$cacheDir/clicker-update.patch';
          final patchStats = await widget.api.downloadApkPatch(
            patchFile,
            abi: apkInfo.abi,
            entries: apkInfo.entries,
            onProgress: (received, total) {
              if (!mounted || total <= 0) return;
              setState(() => _downloadProgress = received / total);
            },
          );
          if (!mounted) return;
          final patchMb = (patchStats.patchBytes / (1024 * 1024)).toStringAsFixed(1);
          final fullMb = ((remote.sizeBytes > 0 ? remote.sizeBytes : patchStats.targetSize) / (1024 * 1024))
              .toStringAsFixed(1);
          setState(() {
            _downloadProgress = 1.0;
            _updateStatus = 'Applying patch ($patchMb MB vs $fullMb MB)...';
          });
          await NativeBridge.applyApkPatch(patchFile, apkFile);
          patchedOk = true;
          if (!mounted) return;
          setState(() => _updateStatus = 'Patched ($patchMb MB downloaded)! Opening Android installer...');
        } catch (_) {
          patchedOk = false;
        }
      }

      if (!patchedOk) {
        if (!mounted) return;
        setState(() {
          _downloadProgress = null;
          _updateStatus = isNewer
              ? 'New version v${remote.versionName} (${remote.versionCode}) found! Downloading...'
              : 'Downloading v${remote.versionName} (${remote.versionCode})...';
        });
        await widget.api.downloadApk(
          apkFile,
          abi: apkInfo?.abi,
          onProgress: (received, total) {
            if (!mounted || total <= 0) return;
            setState(() => _downloadProgress = received / total);
          },
        );
        if (!mounted) return;
        setState(() {
          _downloadProgress = 1.0;
          _updateStatus = 'Download complete! Opening Android installer...';
        });
      }

      await NativeBridge.installApk(apkFile);
    } catch (e) {
      if (!mounted) return;
      setState(() => _updateStatus = 'Update failed: ${e.toString().replaceFirst('Exception: ', '')}');
    } finally {
      if (mounted) setState(() => _updating = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Connection Settings')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          TextField(
            controller: _urlCtrl,
            decoration: const InputDecoration(
              labelText: 'Clicker Server URL (Cloudflare Tunnel or LAN)',
              hintText: 'https://xxxx.trycloudflare.com',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 14),
          TextField(
            controller: _tokenCtrl,
            obscureText: _obscure,
            decoration: InputDecoration(
              labelText: 'Bearer Token (from `clicker remote-info`)',
              border: const OutlineInputBorder(),
              suffixIcon: IconButton(
                icon: Icon(_obscure ? Icons.visibility : Icons.visibility_off),
                onPressed: () => setState(() => _obscure = !_obscure),
              ),
            ),
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _saveAndTest,
            child: const Text('Save & Test Connection'),
          ),
          if (_status.isNotEmpty) ...[
            const SizedBox(height: 14),
            SelectableText(_status),
          ],
          const SizedBox(height: 24),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.system_update_rounded, color: Color(0xFF10A37F)),
                      const SizedBox(width: 10),
                      const Text(
                        'Over-the-Air App Update',
                        style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
                      ),
                    ],
                  ),
                  if (_installedVersion.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Text('Installed: $_installedVersion'),
                  ],
                  const SizedBox(height: 12),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      onPressed: _updating ? null : _checkAndInstallUpdate,
                      icon: const Icon(Icons.download_rounded),
                      label: const Text('Check & Install Update'),
                    ),
                  ),
                  if (_downloadProgress != null) ...[
                    const SizedBox(height: 12),
                    LinearProgressIndicator(value: _downloadProgress),
                  ],
                  if (_updateStatus.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    Text(_updateStatus, style: const TextStyle(fontSize: 13)),
                  ],
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
