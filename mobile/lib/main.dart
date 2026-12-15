import 'dart:io';
import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'api/clicker_api.dart';
import 'briefing_store.dart';
import 'native_bridge.dart';
import 'screens/briefings_screen.dart';
import 'screens/chat_screen.dart';
import 'screens/control_screen.dart';
import 'screens/home_screen.dart';
import 'screens/settings_screen.dart';
import 'theme.dart';
import 'update_service.dart';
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
      title: 'Pocket PC',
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

/// Starts the background alert listener when the user has it on (the default) and the PC's channel is known.
Future<void> startAlertsIfEnabled() async {
  final enabled = (await NativeBridge.getPref('alertsEnabled') ?? '1') == '1';
  final topic = await NativeBridge.getPref('alerts') ?? '';
  if (enabled && topic.isNotEmpty) {
    if (!await NativeBridge.notificationsAllowed()) await NativeBridge.requestNotifications();
    await NativeBridge.startAlerts();
  }
}

class _ClickerHomeShellState extends State<ClickerHomeShell> with WidgetsBindingObserver {
  late final ClickerApi _api = widget.api ?? ClickerApi(baseUrl: '');
  late final UpdateService _updates = UpdateService(_api);
  UpdateState _lastUpdateState = UpdateState.idle;
  bool _foreground = true;
  bool _dialogOpen = false;
  final _pendingPrompt = ValueNotifier<String?>(null);
  final _configVersion = ValueNotifier<int>(0);
  final _controlActive = ValueNotifier<bool>(false);
  int _tab = 0;
  bool _ready = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _updates.addListener(_onUpdateChanged);
    _loadSavedConfig();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    if (!_foreground) return;
    if (_updates.state == UpdateState.ready) {
      _askToInstall();
    } else if (_updates.state == UpdateState.paused) {
      _updates.download();
    } else if (_updates.lastCheck == null || DateTime.now().difference(_updates.lastCheck!) > UpdateService.checkEvery) {
      _autoCheck();
    }
  }

  Future<void> _autoCheck() async {
    if (widget.api != null) return;
    if (!await _updates.check()) return;
    // Already downloaded, or interrupted halfway: carry on without asking again.
    final local = await _updates.localStatus();
    if (local != 'none') {
      _updates.download();
    } else if (await _updates.shouldAsk()) {
      _askToUpdate();
    }
  }

  void _onUpdateChanged() {
    final now = _updates.state;
    if (now == _lastUpdateState) {
      if (mounted) setState(() {});
      return;
    }
    _lastUpdateState = now;
    if (mounted) setState(() {});
    if (now == UpdateState.ready) {
      if (_foreground) {
        _askToInstall();
      } else {
        NativeBridge.notify('Pocket PC update ready', 'Tap to install version ${_updates.remoteVersion}.');
      }
    } else if ((now == UpdateState.failed || now == UpdateState.paused) && _foreground && mounted) {
      toast(context, _updates.message);
    }
  }

  Future<void> _askToUpdate() async {
    if (_dialogOpen || !mounted) return;
    _dialogOpen = true;
    final yes = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => _UpdateSheet(
        title: 'Update available',
        version: _updates.remoteVersion,
        notes: _updates.notes,
        primary: 'Update now',
        primaryIcon: Icons.download_rounded,
        footnote: 'Downloads in the background. You can keep using the app.',
      ),
    );
    _dialogOpen = false;
    if (yes == true) {
      _updates.download();
    } else {
      await _updates.skipForNow();
    }
  }

  Future<void> _askToInstall() async {
    if (_dialogOpen || !mounted) return;
    _dialogOpen = true;
    final yes = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => _UpdateSheet(
        title: 'Update ready',
        version: _updates.remoteVersion,
        notes: _updates.notes,
        primary: 'Install now',
        primaryIcon: Icons.system_update_rounded,
        footnote: 'Android will ask you to confirm. The app restarts in a few seconds.',
      ),
    );
    _dialogOpen = false;
    if (yes == true) _updates.install();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _updates.removeListener(_onUpdateChanged);
    _updates.dispose();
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
      _api.beaconTopic = await NativeBridge.getPref('beacon') ?? '';
      _api.onBeaconLearned = (topic) => NativeBridge.setPref('beacon', topic);
      final files = await NativeBridge.getFilesDir();
      if (files != null) _api.briefingStore = BriefingStore(Directory('$files/briefings'));
      _api.alertsTopic = await NativeBridge.getPref('alerts') ?? '';
      _api.onAlertsLearned = (topic) async {
        // A new PC (or first contact): start fresh on its channel.
        await NativeBridge.setPref('alerts', topic);
        await NativeBridge.setPref('alertsSince', (DateTime.now().millisecondsSinceEpoch ~/ 1000).toString());
        await NativeBridge.stopAlerts();
        await startAlertsIfEnabled();
      };
      startAlertsIfEnabled();
      _api.onAddressChanged = (url) {
        NativeBridge.saveConfig(url, _api.bearerToken);
        if (mounted) toast(context, 'Found your PC at its new address ✨');
      };
      NativeBridge.listenForLinks(_onLink);
      final link = await NativeBridge.getInitialLink();
      if (link != null) await _onLink(link, notify: false);
    }
    if (mounted) setState(() => _ready = true);
    if (widget.api == null) Future<void>.delayed(const Duration(seconds: 3), _autoCheck);
  }

  /// clicker://open/TAB comes from tapping a notification; clicker://pair/… from a pairing QR code.
  Future<void> _onLink(String link, {bool notify = true}) async {
    final uri = Uri.tryParse(link);
    if (uri != null && uri.scheme == 'clicker' && uri.host == 'open') {
      final target = uri.pathSegments.isEmpty ? 'home' : uri.pathSegments.first;
      _goTo(const {'home': 0, 'briefings': 1, 'agent': 2, 'control': 3}[target] ?? 0);
      return;
    }
    await _applyPairingLink(link, notify: notify);
  }

  Future<void> _applyPairingLink(String link, {bool notify = true}) async {
    final pairing = parsePairingLink(link);
    if (pairing == null) return;
    _api.baseUrl = pairing.url;
    _api.bearerToken = pairing.key;
    await NativeBridge.saveConfig(pairing.url, pairing.key);
    if (pairing.beacon.isNotEmpty) {
      _api.beaconTopic = pairing.beacon;
      await NativeBridge.setPref('beacon', pairing.beacon);
    }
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
        builder: (_) => SettingsScreen(
          api: _api,
          updates: _updates,
          onConfigChanged: _configChanged,
          onUpdateAvailable: _askToUpdate,
        ),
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
      bottomNavigationBar: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (_updates.state == UpdateState.downloading || _updates.state == UpdateState.ready || _updates.state == UpdateState.paused)
            _updatePill(),
          _NeonNavBar(index: _tab, onTap: _goTo),
        ],
      ),
    );
  }

  Widget _updatePill() {
    final ready = _updates.state == UpdateState.ready;
    final paused = _updates.state == UpdateState.paused;
    final percent = ((_updates.progress ?? 0) * 100).round();
    final color = ready ? Neon.lime : paused ? Neon.amber : Neon.cyan;
    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 0, 14, 8),
      child: GlassCard(
        radius: 18,
        padding: const EdgeInsets.fromLTRB(14, 10, 10, 10),
        glow: color,
        onTap: ready ? _askToInstall : paused ? _updates.download : null,
        child: Row(
          children: [
            Icon(
              ready ? Icons.system_update_rounded : paused ? Icons.play_circle_outline_rounded : Icons.downloading_rounded,
              color: color,
              size: 20,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    ready
                        ? 'Update v${_updates.remoteVersion} ready, tap to install'
                        : paused
                            ? 'Update paused at $percent%, tap to continue'
                            : _updates.message.startsWith('Connection')
                                ? _updates.message
                                : 'Updating Pocket PC… $percent%',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontFamily: Neon.display, fontWeight: FontWeight.w600, fontSize: 13),
                  ),
                  if (!ready) ...[
                    const SizedBox(height: 6),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(99),
                      child: LinearProgressIndicator(value: _updates.progress, minHeight: 4, color: color),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _UpdateSheet extends StatelessWidget {
  const _UpdateSheet({
    required this.title,
    required this.version,
    required this.notes,
    required this.primary,
    required this.primaryIcon,
    required this.footnote,
  });

  final String title;
  final String version;
  final List<String> notes;
  final String primary;
  final IconData primaryIcon;
  final String footnote;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(22, 0, 22, 18),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                const ClickerLogo(size: 44),
                const SizedBox(width: 12),
                Expanded(child: GradientText(title, style: Theme.of(context).textTheme.headlineSmall)),
                Tag('v$version', color: Neon.cyan),
              ],
            ),
            if (notes.isNotEmpty) ...[
              const SizedBox(height: 18),
              Text('WHAT\'S NEW', style: Theme.of(context).textTheme.labelSmall?.copyWith(color: Neon.textMuted)),
              const SizedBox(height: 10),
              for (final n in notes.take(6))
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Padding(padding: EdgeInsets.only(top: 3), child: Icon(Icons.auto_awesome_rounded, size: 15, color: Neon.cyan)),
                      const SizedBox(width: 10),
                      Expanded(child: Text(n, style: Theme.of(context).textTheme.bodyMedium)),
                    ],
                  ),
                ),
            ],
            const SizedBox(height: 8),
            Text(footnote, style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 18),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Later')),
                ),
                const SizedBox(width: 12),
                Expanded(
                  flex: 2,
                  child: NeonButton(label: primary, icon: primaryIcon, expand: true, onPressed: () => Navigator.of(context).pop(true)),
                ),
              ],
            ),
          ],
        ),
      ),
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
