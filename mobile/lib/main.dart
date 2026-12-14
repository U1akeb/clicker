import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'api/clicker_api.dart';
import 'native_bridge.dart';
import 'screens/briefings_screen.dart';
import 'screens/chat_screen.dart';
import 'screens/control_screen.dart';
import 'screens/home_screen.dart';
import 'screens/settings_screen.dart';
import 'theme.dart';
import 'widgets/neon.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: Brightness.light,
      systemNavigationBarColor: Neon.bg,
      systemNavigationBarIconBrightness: Brightness.light,
    ),
  );
  runApp(const ClickerApp());
}

class ClickerApp extends StatelessWidget {
  const ClickerApp({super.key, this.api});

  final ClickerApi? api;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Clicker',
      debugShowCheckedModeBanner: false,
      theme: Neon.theme(),
      darkTheme: Neon.theme(),
      themeMode: ThemeMode.dark,
      home: ClickerHomeShell(api: api),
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
  late final ClickerApi _api = widget.api ?? ClickerApi(baseUrl: '');
  final _pendingPrompt = ValueNotifier<String?>(null);
  final _configVersion = ValueNotifier<int>(0);
  final _controlActive = ValueNotifier<bool>(false);
  int _tab = 0;
  bool _ready = false;

  @override
  void initState() {
    super.initState();
    _loadSavedConfig();
  }

  @override
  void dispose() {
    _pendingPrompt.dispose();
    _configVersion.dispose();
    _controlActive.dispose();
    super.dispose();
  }

  Future<void> _loadSavedConfig() async {
    if (widget.api == null) {
      final cfg = await NativeBridge.loadConfig();
      _api.baseUrl = cfg.baseUrl;
      _api.bearerToken = cfg.bearerToken;
      NativeBridge.listenForLinks(_applyPairingLink);
      final link = await NativeBridge.getInitialLink();
      if (link != null) await _applyPairingLink(link, notify: false);
    }
    if (mounted) setState(() => _ready = true);
  }

  Future<void> _applyPairingLink(String link, {bool notify = true}) async {
    final pairing = parsePairingLink(link);
    if (pairing == null) return;
    _api.baseUrl = pairing.url;
    _api.bearerToken = pairing.key;
    await NativeBridge.saveConfig(pairing.url, pairing.key);
    HapticFeedback.heavyImpact();
    if (!mounted) return;
    _configChanged();
    if (notify || _ready) toast(context, 'Connected to your PC ✨');
  }

  void _goTo(int tab) {
    if (tab == _tab) return;
    HapticFeedback.selectionClick();
    setState(() => _tab = tab);
    _controlActive.value = tab == 3;
  }

  void _askAgent(String prompt) {
    _pendingPrompt.value = prompt;
    _goTo(2);
  }

  void _configChanged() {
    _configVersion.value++;
    setState(() {});
  }

  Future<void> _openSettings() async {
    await Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) =>
            SettingsScreen(api: _api, onConfigChanged: _configChanged),
      ),
    );
    _configChanged();
  }

  Future<void> _pair() async {
    if (await pairWithQr(context, _api)) _configChanged();
  }

  @override
  Widget build(BuildContext context) {
    if (!_ready) return const Scaffold(body: SizedBox.shrink());
    final pages = [
      HomeScreen(
        key: ValueKey('home-${_configVersion.value}'),
        api: _api,
        onGoTo: _goTo,
        onAskAgent: _askAgent,
        onOpenSettings: _openSettings,
        onPair: _pair,
        configVersion: _configVersion,
      ),
      BriefingsScreen(
        key: ValueKey('brief-${_configVersion.value}'),
        api: _api,
        onAskAgent: _askAgent,
      ),
      ChatScreen(
        key: ValueKey('chat-${_configVersion.value}'),
        api: _api,
        pendingPrompt: _pendingPrompt,
      ),
      ControlScreen(
        key: ValueKey('control-${_configVersion.value}'),
        api: _api,
        isActive: _controlActive,
      ),
    ];

    return Scaffold(
      extendBody: true,
      body: IndexedStack(index: _tab, children: pages),
      bottomNavigationBar: _NeonNavBar(index: _tab, onTap: _goTo),
    );
  }
}

class _NeonNavBar extends StatelessWidget {
  const _NeonNavBar({required this.index, required this.onTap});

  final int index;
  final ValueChanged<int> onTap;

  static const _items = [
    (Icons.space_dashboard_outlined, Icons.space_dashboard_rounded, 'Home'),
    (Icons.auto_awesome_outlined, Icons.auto_awesome_rounded, 'Briefings'),
    (Icons.forum_outlined, Icons.forum_rounded, 'Agent'),
    (Icons.mouse_outlined, Icons.mouse_rounded, 'Control'),
  ];

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      minimum: const EdgeInsets.fromLTRB(14, 0, 14, 10),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(26),
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 18, sigmaY: 18),
          child: Container(
            height: 68,
            padding: const EdgeInsets.symmetric(horizontal: 6),
            decoration: BoxDecoration(
              color: Neon.surface.withValues(alpha: 0.82),
              borderRadius: BorderRadius.circular(26),
              border: Border.all(color: Neon.border),
            ),
            child: Row(
              children: [
                for (var i = 0; i < _items.length; i++)
                  Expanded(
                    flex: index == i ? 14 : 8,
                    child: GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: () => onTap(i),
                      child: Center(
                        child: AnimatedContainer(
                          duration: const Duration(milliseconds: 280),
                          curve: Curves.easeOutCubic,
                          padding: EdgeInsets.symmetric(
                            horizontal: index == i ? 12 : 10,
                            vertical: 9,
                          ),
                          decoration: BoxDecoration(
                            gradient: index == i ? Neon.accentGradient : null,
                            borderRadius: BorderRadius.circular(18),
                            boxShadow: index == i
                                ? Neon.glow(Neon.cyan, strength: 0.4, blur: 18)
                                : null,
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                index == i ? _items[i].$2 : _items[i].$1,
                                size: 21,
                                color: index == i ? Neon.bg : Neon.textMuted,
                              ),
                              Flexible(
                                child: AnimatedSize(
                                  duration: const Duration(milliseconds: 280),
                                  curve: Curves.easeOutCubic,
                                  child: index == i
                                      ? Padding(
                                          padding: const EdgeInsets.only(
                                            left: 6,
                                          ),
                                          child: Text(
                                            _items[i].$3,
                                            maxLines: 1,
                                            softWrap: false,
                                            overflow: TextOverflow.clip,
                                            style: const TextStyle(
                                              fontFamily: Neon.display,
                                              fontWeight: FontWeight.w700,
                                              fontSize: 12.5,
                                              color: Neon.bg,
                                            ),
                                          ),
                                        )
                                      : const SizedBox.shrink(),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
