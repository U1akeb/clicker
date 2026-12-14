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
    super.dispose();
  }

  void _onActiveChanged() {
    if (widget.isActive.value) {
      _loadLists();
      if (_shot == null) _refreshShot();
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
      final shot = await widget.api.fetchScreenshot();
      if (!mounted) return;
      setState(() {
        _shot = shot.imageBytes;
        _shotTitle = shot.title;
        _error = null;
      });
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
      _liveTimer = Timer.periodic(const Duration(milliseconds: 2500), (_) => _refreshShot());
    }
  }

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
    return GlassCard(
      padding: EdgeInsets.zero,
      gradientBorder: _live,
      glow: _live ? Neon.cyan : null,
      child: Column(
        children: [
          ClipRRect(
            borderRadius: const BorderRadius.vertical(top: Radius.circular(21)),
            child: AspectRatio(
              aspectRatio: 16 / 10,
              child: GestureDetector(
                onTap: _shot == null ? _refreshShot : _openFullscreen,
                child: Container(
                  color: Neon.bg,
                  child: _shot == null
                      ? Center(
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
                      : Image.memory(_shot!, fit: BoxFit.contain, gaplessPlayback: true),
                ),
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
                    _live ? 'LIVE · $_shotTitle' : (_shotTitle.isEmpty ? 'Active Chrome tab' : _shotTitle),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(color: _live ? Neon.text : Neon.textMuted),
                  ),
                ),
                IconButton(
                  tooltip: 'Refresh',
                  onPressed: _shotLoading ? null : _refreshShot,
                  icon: _shotLoading
                      ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                      : const Icon(Icons.refresh_rounded),
                ),
                FilterChip(
                  label: const Text('Live'),
                  selected: _live,
                  showCheckmark: false,
                  avatar: Icon(_live ? Icons.stop_circle_outlined : Icons.play_circle_outline_rounded, size: 18, color: _live ? Neon.pink : Neon.cyan),
                  onSelected: (v) {
                    HapticFeedback.selectionClick();
                    _setLive(v);
                  },
                ),
              ],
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
