import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api/clicker_api.dart';
import '../theme.dart';
import '../widgets/neon.dart';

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
  List<PcApp> _apps = [];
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
      final apps = await widget.api.fetchApps();
      List<Map<String, dynamic>> tabs = [];
      try {
        tabs = await widget.api.fetchTabs();
      } catch (_) {}
      if (!mounted) return;
      setState(() {
        _apps = apps;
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

  Future<void> _launch(PcApp app) async {
    HapticFeedback.mediumImpact();
    try {
      final label = await widget.api.launchApp(app.id);
      if (mounted) toast(context, 'Opening $label on your PC');
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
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
              _liveView(),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 10, left: 4),
                  child: Text(_error!, style: const TextStyle(color: Neon.pink, fontSize: 13)),
                ),
              const SectionHeader('Open an app'),
              _appsGrid(),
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

  static const _appIcons = {
    'chrome': Icons.public_rounded,
    'code': Icons.code_rounded,
    'terminal': Icons.terminal_rounded,
    'files': Icons.folder_rounded,
    'antigravity': Icons.rocket_launch_rounded,
  };

  static const _appColors = [Neon.cyan, Neon.violet, Neon.lime, Neon.amber, Neon.pink];

  Widget _appsGrid() {
    if (_apps.isEmpty) {
      return const Row(children: [Expanded(child: Skeleton(height: 86)), SizedBox(width: 10), Expanded(child: Skeleton(height: 86)), SizedBox(width: 10), Expanded(child: Skeleton(height: 86))]);
    }
    return GridView.count(
      crossAxisCount: 3,
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      mainAxisSpacing: 10,
      crossAxisSpacing: 10,
      childAspectRatio: 1.05,
      children: [
        for (var i = 0; i < _apps.length; i++)
          GlassCard(
            padding: const EdgeInsets.all(10),
            onTap: () => _launch(_apps[i]),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Container(
                  width: 42,
                  height: 42,
                  decoration: BoxDecoration(
                    color: _appColors[i % _appColors.length].withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(13),
                    boxShadow: Neon.glow(_appColors[i % _appColors.length], strength: 0.2, blur: 16),
                  ),
                  child: Icon(_appIcons[_apps[i].id] ?? Icons.apps_rounded, color: _appColors[i % _appColors.length]),
                ),
                const SizedBox(height: 8),
                Text(_apps[i].label, maxLines: 1, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.labelLarge?.copyWith(fontSize: 12.5)),
              ],
            ),
          ),
      ],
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
