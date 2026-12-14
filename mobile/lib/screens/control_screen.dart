import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api/clicker_api.dart';
import '../theme.dart';
import '../widgets/neon.dart';
import 'apps_screen.dart';
import 'remote_screen.dart';
import 'terminal_screen.dart';

class ControlScreen extends StatefulWidget {
  const ControlScreen({super.key, required this.api, required this.isActive});

  final ClickerApi api;

  /// True while this tab is on screen; live view only refreshes then.
  final ValueNotifier<bool> isActive;

  @override
  State<ControlScreen> createState() => _ControlScreenState();
}

class _ControlScreenState extends State<ControlScreen> {
  Uint8List? _shot;
  String _shotTitle = '';
  bool _shotLoading = false;
  bool _live = false;
  bool _touch = false;
  int _imgW = 0;
  int _imgH = 0;
  int _vpW = 0;
  int _vpH = 0;
  Offset? _tapMark;
  double _dragDy = 0;
  final _typeCtrl = TextEditingController();
  Timer? _liveTimer;
  List<DesktopApp> _apps = [];
  bool _appsLoaded = false;
  List<Map<String, dynamic>> _tabs = [];
  String? _error;

  @override
  void initState() {
    super.initState();
    widget.isActive.addListener(_onActiveChanged);
    _loadLists();
  }

  @override
  void dispose() {
    widget.isActive.removeListener(_onActiveChanged);
    _liveTimer?.cancel();
    _typeCtrl.dispose();
    super.dispose();
  }

  void _onActiveChanged() {
    if (widget.isActive.value) {
      _loadLists();
      _refreshShot();
    } else {
      _setLive(false);
    }
  }

  Future<void> _loadLists() async {
    if (!widget.api.isConfigured) return;
    try {
      final apps = await widget.api.fetchDesktopApps();
      List<Map<String, dynamic>> tabs = [];
      try {
        tabs = await widget.api.fetchTabs();
      } catch (_) {}
      if (!mounted) return;
      setState(() {
        _apps = apps;
        _appsLoaded = true;
        _tabs = tabs;
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  Future<void> _refreshShot() async {
    if (_shotLoading || !widget.api.isConfigured) return;
    setState(() => _shotLoading = true);
    try {
      final shot = await widget.api.fetchScreenshot(live: _live);
      final decoded = await decodeImageFromList(shot.imageBytes);
      if (!mounted) return;
      setState(() {
        _shot = shot.imageBytes;
        _shotTitle = shot.title;
        _imgW = decoded.width;
        _imgH = decoded.height;
        _vpW = shot.viewportWidth;
        _vpH = shot.viewportHeight;
        _error = null;
      });
      decoded.dispose();
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = errorText(e));
      _setLive(false);
    } finally {
      if (mounted) setState(() => _shotLoading = false);
    }
  }

  void _setLive(bool on) {
    _liveTimer?.cancel();
    if (mounted) setState(() => _live = on);
    if (on) {
      _refreshShot();
      _liveTimer = Timer.periodic(const Duration(milliseconds: 1500), (_) => _refreshShot());
    } else if (_touch && mounted) {
      setState(() => _touch = false);
    }
  }

  void _setTouch(bool on) {
    setState(() => _touch = on);
    if (on && !_live) _setLive(true);
  }

  /// Maps a point on the phone image to CSS pixels in the Chrome tab.
  Offset _toPage(Offset local, Size box) {
    final w = _vpW > 0 ? _vpW : _imgW;
    final h = _vpH > 0 ? _vpH : _imgH;
    return Offset(local.dx / box.width * w, local.dy / box.height * h);
  }

  Future<void> _pageAction(String action, Map<String, dynamic> params, {Offset? mark}) async {
    HapticFeedback.lightImpact();
    if (mark != null) setState(() => _tapMark = mark);
    try {
      await widget.api.runCommand(action, params);
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    } finally {
      Future<void>.delayed(const Duration(milliseconds: 500), () {
        if (mounted) setState(() => _tapMark = null);
      });
      Future<void>.delayed(const Duration(milliseconds: 350), _refreshShot);
    }
  }

  void _clickAt(Offset local, Size box, {bool right = false}) {
    final p = _toPage(local, box);
    _pageAction('click', {
      'target': {'x': p.dx.round(), 'y': p.dy.round()},
      'speedMs': 90,
      'right': right,
    }, mark: local);
  }

  void _scrollBy(double phoneDy, Size box) {
    final h = _vpH > 0 ? _vpH : _imgH;
    final deltaY = (-phoneDy / box.height * h * 1.4).round();
    if (deltaY.abs() < 8) return;
    _pageAction('scroll', {'deltaY': deltaY});
  }

  void _sendText({bool enter = false}) {
    final text = _typeCtrl.text;
    if (text.isEmpty && !enter) return;
    _typeCtrl.clear();
    _pageAction('type', {'text': text, 'enter': enter});
  }

  void _sendKey(String key) => _pageAction('key', {'key': key});

  Future<void> _appAction(DesktopApp app, bool open) async {
    HapticFeedback.mediumImpact();
    try {
      if (open) {
        await widget.api.launchDesktopApp(app.id);
      } else {
        await widget.api.closeDesktopApp(app.id);
      }
      if (!mounted) return;
      setState(() => app.running = open);
      toast(context, open ? 'Opening ${app.name} on your PC' : 'Closed ${app.name}');
      // The PC needs a moment before it reports the app as started or gone.
      Future<void>.delayed(const Duration(seconds: 3), () => mounted ? _loadLists() : null);
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
  }

  void _open(Widget screen) {
    HapticFeedback.lightImpact();
    _setLive(false);
    Navigator.of(context, rootNavigator: true).push(MaterialPageRoute<void>(builder: (_) => screen)).then((_) => mounted ? _loadLists() : null);
  }

  Future<void> _activateTab(Map<String, dynamic> tab) async {
    HapticFeedback.selectionClick();
    try {
      await widget.api.runCommand('activate_tab', {'tabId': tab['id']});
      await Future<void>.delayed(const Duration(milliseconds: 300));
      await _refreshShot();
      await _loadLists();
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
  }

  Future<void> _tool(String action, String done) async {
    try {
      await widget.api.runCommand(action);
      if (mounted) toast(context, done);
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: RefreshIndicator(
          color: Neon.cyan,
          backgroundColor: Neon.surfaceHigh,
          onRefresh: () async {
            await _loadLists();
            await _refreshShot();
          },
          child: ListView(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 120),
            physics: const AlwaysScrollableScrollPhysics(),
            children: [
              Padding(
                padding: const EdgeInsets.only(left: 4),
                child: GradientText('Control', style: Theme.of(context).textTheme.displaySmall),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(4, 4, 4, 14),
                child: Text('See and drive your PC from here.', style: Theme.of(context).textTheme.bodySmall),
              ),
              _screenCard(),
              const SizedBox(height: 10),
              _terminalCard(),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 10, left: 4),
                  child: Text(_error!, style: const TextStyle(color: Neon.pink, fontSize: 13)),
                ),
              SectionHeader(
                'Apps',
                action: _apps.isEmpty ? null : 'All ${_apps.length}',
                onAction: () => _open(AppsScreen(api: widget.api, apps: _apps, onAction: _appAction)),
              ),
              _appsGrid(),
              const SectionHeader('Chrome'),
              _liveView(),
              SectionHeader('Chrome tabs (${_tabs.length})', action: 'Refresh', onAction: _loadLists),
              ..._tabs.take(30).map(_tabTile),
              const SectionHeader('Tools'),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () => _tool('demo', 'Cursor demo running on your PC'),
                      icon: const Icon(Icons.ads_click_rounded, size: 19),
                      label: const Text('Cursor demo'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () => _tool('detach', 'Released control of Chrome'),
                      icon: const Icon(Icons.link_off_rounded, size: 19),
                      label: const Text('Release Chrome'),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _liveView() {
    final ratio = (_imgW > 0 && _imgH > 0) ? _imgW / _imgH : 16 / 10;
    return GlassCard(
      padding: EdgeInsets.zero,
      gradientBorder: _live || _touch,
      glow: _touch ? Neon.violet : (_live ? Neon.cyan : null),
      child: Column(
        children: [
          ClipRRect(
            borderRadius: const BorderRadius.vertical(top: Radius.circular(21)),
            child: AspectRatio(
              aspectRatio: ratio,
              child: LayoutBuilder(
                builder: (context, c) {
                  final box = Size(c.maxWidth, c.maxHeight);
                  return GestureDetector(
                    onTapUp: (d) {
                      if (_shot == null) {
                        _refreshShot();
                      } else if (_touch) {
                        _clickAt(d.localPosition, box);
                      } else {
                        _openFullscreen();
                      }
                    },
                    onLongPressStart: _touch ? (d) => _clickAt(d.localPosition, box, right: true) : null,
                    onVerticalDragStart: _touch ? (_) => _dragDy = 0 : null,
                    onVerticalDragUpdate: _touch ? (d) => _dragDy += d.delta.dy : null,
                    onVerticalDragEnd: _touch ? (_) => _scrollBy(_dragDy, box) : null,
                    child: Container(
                      color: Neon.bg,
                      child: Stack(
                        fit: StackFit.expand,
                        children: [
                          if (_shot == null)
                            Center(
                              child: _shotLoading
                                  ? const CircularProgressIndicator()
                                  : Column(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        const Icon(Icons.screenshot_monitor_rounded, color: Neon.textMuted, size: 34),
                                        const SizedBox(height: 8),
                                        Text('Tap to see your browser', style: Theme.of(context).textTheme.bodySmall),
                                      ],
                                    ),
                            )
                          else
                            Image.memory(_shot!, fit: BoxFit.fill, gaplessPlayback: true),
                          if (_tapMark != null)
                            Positioned(
                              left: _tapMark!.dx - 22,
                              top: _tapMark!.dy - 22,
                              child: IgnorePointer(
                                child: TweenAnimationBuilder<double>(
                                  tween: Tween(begin: 0.4, end: 1),
                                  duration: const Duration(milliseconds: 380),
                                  builder: (context, t, _) => Opacity(
                                    opacity: 1 - (t - 0.4),
                                    child: Container(
                                      width: 44,
                                      height: 44,
                                      transform: Matrix4.diagonal3Values(t, t, 1),
                                      transformAlignment: Alignment.center,
                                      decoration: BoxDecoration(
                                        shape: BoxShape.circle,
                                        border: Border.all(color: Neon.cyan, width: 3),
                                        boxShadow: Neon.glow(Neon.cyan, strength: 0.8, blur: 16),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                  );
                },
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 8, 8, 8),
            child: Row(
              children: [
                if (_live) const PulseDot(color: Neon.pink, size: 7),
                Expanded(
                  child: Text(
                    _touch ? 'Tap = click · hold = right-click · swipe = scroll' : (_shotTitle.isEmpty ? 'Active Chrome tab' : _shotTitle),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(color: _touch ? Neon.violet : Neon.textMuted),
                  ),
                ),
                IconButton(
                  tooltip: 'Refresh',
                  onPressed: _shotLoading ? null : _refreshShot,
                  icon: const Icon(Icons.refresh_rounded),
                ),
                FilterChip(
                  label: const Text('Live'),
                  selected: _live,
                  showCheckmark: false,
                  onSelected: (v) {
                    HapticFeedback.selectionClick();
                    _setLive(v);
                  },
                ),
                const SizedBox(width: 6),
                FilterChip(
                  label: const Text('Touch'),
                  selected: _touch,
                  showCheckmark: false,
                  selectedColor: Neon.violet.withValues(alpha: 0.25),
                  side: BorderSide(color: _touch ? Neon.violet : Neon.border),
                  onSelected: (v) {
                    HapticFeedback.selectionClick();
                    _setTouch(v);
                  },
                ),
              ],
            ),
          ),
          AnimatedSize(
            duration: const Duration(milliseconds: 250),
            curve: Curves.easeOutCubic,
            child: _touch ? _keyboardBar() : const SizedBox(width: double.infinity),
          ),
        ],
      ),
    );
  }

  Widget _keyboardBar() {
    const keys = [('Enter', 'Enter'), ('⌫', 'Backspace'), ('Tab', 'Tab'), ('Esc', 'Escape'), ('↑', 'ArrowUp'), ('↓', 'ArrowDown')];
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
      child: Column(
        children: [
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _typeCtrl,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => _sendText(),
                  decoration: const InputDecoration(
                    hintText: 'Type into the page…',
                    isDense: true,
                    prefixIcon: Icon(Icons.keyboard_rounded, size: 20),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filled(
                style: IconButton.styleFrom(backgroundColor: Neon.violet, foregroundColor: Neon.bg),
                onPressed: _sendText,
                icon: const Icon(Icons.send_rounded),
              ),
            ],
          ),
          const SizedBox(height: 8),
          SizedBox(
            height: 36,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              itemCount: keys.length,
              separatorBuilder: (_, _) => const SizedBox(width: 6),
              itemBuilder: (context, i) => ActionChip(
                label: Text(keys[i].$1),
                visualDensity: VisualDensity.compact,
                onPressed: () => _sendKey(keys[i].$2),
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _openFullscreen() {
    final bytes = _shot;
    if (bytes == null) return;
    showDialog<void>(
      context: context,
      builder: (ctx) => Dialog.fullscreen(
        backgroundColor: Colors.black,
        child: Stack(
          children: [
            InteractiveViewer(maxScale: 5, child: Center(child: Image.memory(bytes, fit: BoxFit.contain))),
            Positioned(
              top: 40,
              right: 16,
              child: IconButton.filled(
                style: IconButton.styleFrom(backgroundColor: Neon.surfaceHigh, foregroundColor: Neon.text),
                onPressed: () => Navigator.of(ctx).pop(),
                icon: const Icon(Icons.close_rounded),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _screenCard() {
    return GlassCard(
      gradientBorder: true,
      glow: Neon.cyan,
      padding: const EdgeInsets.fromLTRB(16, 16, 12, 16),
      onTap: () => _open(RemoteScreen(api: widget.api)),
      child: Row(
        children: [
          Container(
            width: 50,
            height: 50,
            decoration: BoxDecoration(gradient: Neon.accentGradient, borderRadius: BorderRadius.circular(15), boxShadow: Neon.glow(Neon.cyan, strength: 0.35, blur: 20)),
            child: const Icon(Icons.desktop_windows_rounded, color: Neon.bg, size: 26),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Your whole screen', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
                const SizedBox(height: 2),
                Text('Watch it live and use it by touch, like sitting at your PC.', style: Theme.of(context).textTheme.bodySmall),
              ],
            ),
          ),
          const Icon(Icons.chevron_right_rounded, color: Neon.textMuted),
        ],
      ),
    );
  }

  Widget _terminalCard() {
    return GlassCard(
      padding: const EdgeInsets.fromLTRB(16, 13, 12, 13),
      onTap: () => _open(TerminalScreen(api: widget.api)),
      child: Row(
        children: [
          Container(
            width: 50,
            height: 40,
            alignment: Alignment.center,
            decoration: BoxDecoration(color: Neon.lime.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(13), border: Border.all(color: Neon.lime.withValues(alpha: 0.35))),
            child: const Text('>_', style: TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w800, fontSize: 16, color: Neon.lime)),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Terminal', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
                Text('Run commands on your PC.', style: Theme.of(context).textTheme.bodySmall),
              ],
            ),
          ),
          const Icon(Icons.chevron_right_rounded, color: Neon.textMuted),
        ],
      ),
    );
  }

  /// Apps people reach for most; shown first (after whatever is running) when they are installed.
  static const _favourites = [
    'google-chrome', 'firefox', 'code', 'org.gnome.Nautilus', 'org.gnome.Terminal', 'org.gnome.Settings',
    'spotify', 'telegram', 'obsidian', 'org.gnome.Calculator', 'libreoffice-writer', 'org.gnome.TextEditor',
  ];

  List<DesktopApp> get _shortlist {
    final picked = <DesktopApp>[..._apps.where((a) => a.running)];
    for (final fav in _favourites) {
      if (picked.length >= 8) break;
      for (final a in _apps) {
        if (!picked.contains(a) && a.id.toLowerCase().contains(fav.toLowerCase())) {
          picked.add(a);
          break;
        }
      }
    }
    for (final a in _apps) {
      if (picked.length >= 8) break;
      if (!picked.contains(a)) picked.add(a);
    }
    return picked.take(8).toList();
  }

  Widget _appsGrid() {
    if (!_appsLoaded) {
      return const Row(children: [Expanded(child: Skeleton(height: 92)), SizedBox(width: 10), Expanded(child: Skeleton(height: 92)), SizedBox(width: 10), Expanded(child: Skeleton(height: 92)), SizedBox(width: 10), Expanded(child: Skeleton(height: 92))]);
    }
    final apps = _shortlist;
    return GlassCard(
      padding: const EdgeInsets.fromLTRB(6, 8, 6, 8),
      child: GridView.count(
        crossAxisCount: 4,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        childAspectRatio: 0.82,
        children: [
          for (final app in apps)
            AppTile(
              api: widget.api,
              app: app,
              onTap: () => app.running ? showAppSheet(context, widget.api, app, onAction: _appAction) : _appAction(app, true),
              onLongPress: () => showAppSheet(context, widget.api, app, onAction: _appAction),
            ),
        ],
      ),
    );
  }

  Widget _tabTile(Map<String, dynamic> tab) {
    final title = (tab['title'] ?? tab['url'] ?? '').toString();
    final url = (tab['url'] ?? '').toString();
    final active = tab['active'] == true;
    final host = Uri.tryParse(url)?.host ?? '';
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: GlassCard(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
        color: active ? Neon.surfaceHigh : null,
        onTap: () => _activateTab(tab),
        child: Row(
          children: [
            Container(
              width: 30,
              height: 30,
              alignment: Alignment.center,
              decoration: BoxDecoration(color: Neon.bg, borderRadius: BorderRadius.circular(9), border: Border.all(color: active ? Neon.cyan : Neon.border)),
              child: Text(
                host.isEmpty ? '•' : host.replaceFirst('www.', '').characters.first.toUpperCase(),
                style: TextStyle(fontFamily: Neon.display, fontWeight: FontWeight.w700, color: active ? Neon.cyan : Neon.textMuted),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600)),
                  Text(host, maxLines: 1, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.bodySmall),
                ],
              ),
            ),
            if (active) const Tag('ACTIVE', color: Neon.cyan),
          ],
        ),
      ),
    );
  }
}
