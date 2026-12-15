import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../api/clicker_api.dart';
import '../theme.dart';
import '../widgets/neon.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({
    super.key,
    required this.api,
    required this.onGoTo,
    required this.onAskAgent,
    required this.onOpenSettings,
    required this.onPair,
    required this.configVersion,
  });

  final ClickerApi api;
  final void Function(int tab) onGoTo;
  final void Function(String prompt) onAskAgent;
  final VoidCallback onOpenSettings;
  final VoidCallback onPair;
  final ValueNotifier<int> configVersion;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  Overview? _overview;
  String? _error;
  bool _loading = true;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    widget.configVersion.addListener(_load);
    _load();
    _timer = Timer.periodic(const Duration(seconds: 15), (_) => _load());
  }

  @override
  void dispose() {
    widget.configVersion.removeListener(_load);
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    if (!widget.api.isConfigured) {
      if (mounted) setState(() => _loading = false);
      return;
    }
    try {
      final o = await widget.api.fetchOverview();
      if (!mounted) return;
      setState(() {
        _overview = o;
        _error = null;
        _loading = false;
      });
    } catch (e) {
      final saved = await widget.api.cachedBriefings(limit: 1);
      if (!mounted) return;
      setState(() {
        _error = errorText(e);
        _savedLatest = saved?.briefings.firstOrNull;
        _loading = false;
      });
    }
  }

  /// The newest briefing saved on the phone, shown while the PC is unreachable.
  BriefingSummary? _savedLatest;

  Widget _savedBriefingCard(BriefingSummary b) {
    return GlassCard(
      gradientBorder: true,
      glow: Neon.violet,
      onTap: () => widget.onGoTo(1),
      padding: const EdgeInsets.all(18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.offline_pin_rounded, size: 16, color: Neon.lime),
              const SizedBox(width: 6),
              Text('SAVED ON YOUR PHONE', style: Theme.of(context).textTheme.labelSmall?.copyWith(color: Neon.lime)),
            ],
          ),
          const SizedBox(height: 10),
          Text(b.headline, maxLines: 3, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 8),
          Row(
            children: [
              Text('${b.storyCount} stories', style: Theme.of(context).textTheme.bodySmall),
              const Spacer(),
              const Text('Read', style: TextStyle(color: Neon.cyan, fontWeight: FontWeight.w700)),
              const Icon(Icons.arrow_forward_rounded, size: 18, color: Neon.cyan),
            ],
          ),
        ],
      ),
    );
  }

  String get _greeting {
    final h = DateTime.now().hour;
    final part = h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
    final name = _overview?.userName ?? '';
    return name.isEmpty ? part : '$part, $name';
  }

  @override
  Widget build(BuildContext context) {
    final configured = widget.api.isConfigured;
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: RefreshIndicator(
          color: Neon.cyan,
          backgroundColor: Neon.surfaceHigh,
          onRefresh: _load,
          child: ListView(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 120),
            physics: const AlwaysScrollableScrollPhysics(),
            children: [
              Row(
                children: [
                  const ClickerLogo(size: 42),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(_greeting, maxLines: 1, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleLarge),
                        Text('Your PC, your browser, your AI.', style: Theme.of(context).textTheme.bodySmall),
                      ],
                    ),
                  ),
                  IconButton(onPressed: widget.onOpenSettings, icon: const Icon(Icons.tune_rounded), tooltip: 'Settings'),
                ],
              ),
              const SizedBox(height: 18),
              if (!configured)
                _connectCard()
              else if (_loading)
                const Skeleton(height: 190, radius: 24)
              else if (_overview == null) ...[
                _offlineCard(),
                if (_savedLatest != null) ...[
                  const SectionHeader('Your briefings still work'),
                  _savedBriefingCard(_savedLatest!),
                ],
              ]
              else ...[
                _pcCard(_overview!),
                SectionHeader('Latest briefing', action: 'All', onAction: () => widget.onGoTo(1)),
                _briefingCard(_overview!),
                const SectionHeader('Quick actions'),
                _quickActions(),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _connectCard() {
    return GlassCard(
      gradientBorder: true,
      glow: Neon.cyan,
      padding: const EdgeInsets.all(22),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(Icons.qr_code_scanner_rounded, color: Neon.cyan, size: 34),
          const SizedBox(height: 14),
          Text('Connect your PC', style: Theme.of(context).textTheme.headlineSmall),
          const SizedBox(height: 8),
          Text(
            'On your PC, run  pocketpc pair  and scan the QR code. That\'s it.',
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: Neon.textMuted),
          ),
          const SizedBox(height: 18),
          NeonButton(label: 'Scan QR code', icon: Icons.qr_code_scanner_rounded, expand: true, onPressed: widget.onPair),
          const SizedBox(height: 8),
          Center(child: TextButton(onPressed: widget.onOpenSettings, child: const Text('Enter address manually'))),
        ],
      ),
    );
  }

  Widget _offlineCard() {
    return GlassCard(
      padding: const EdgeInsets.all(22),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Row(children: [PulseDot(color: Neon.pink, active: false), SizedBox(width: 6), Text('PC unreachable', style: TextStyle(fontFamily: Neon.display, fontWeight: FontWeight.w700, color: Neon.pink))]),
          const SizedBox(height: 12),
          Text(_error ?? 'Could not reach your PC.', style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: Neon.textMuted)),
          const SizedBox(height: 16),
          Row(
            children: [
              OutlinedButton.icon(onPressed: _load, icon: const Icon(Icons.refresh_rounded), label: const Text('Retry')),
              const SizedBox(width: 10),
              TextButton(onPressed: widget.onPair, child: const Text('Re-pair')),
            ],
          ),
        ],
      ),
    );
  }

  Widget _pcCard(Overview o) {
    final d = o.uptime;
    final uptime = d.inDays > 0 ? '${d.inDays}d ${d.inHours % 24}h' : '${d.inHours}h ${d.inMinutes % 60}m';
    return GlassCard(
      gradientBorder: true,
      glow: Neon.lime,
      padding: const EdgeInsets.all(18),
      child: Column(
        children: [
          Row(
            children: [
              Container(
                width: 46,
                height: 46,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(14),
                  color: Neon.surfaceHigh,
                  border: Border.all(color: Neon.border),
                ),
                child: const Icon(Icons.desktop_windows_rounded, color: Neon.cyan),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(o.pcName, maxLines: 1, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleMedium),
                    const SizedBox(height: 2),
                    Row(
                      children: [
                        const PulseDot(color: Neon.lime, size: 7),
                        Text('Online · up $uptime', style: Theme.of(context).textTheme.bodySmall?.copyWith(color: Neon.lime)),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 18),
          Row(
            children: [
              _Ring(label: 'CPU', percent: o.cpuPercent, color: Neon.cyan),
              const SizedBox(width: 14),
              _Ring(label: 'RAM', percent: o.memPercent, color: Neon.violet),
              const SizedBox(width: 16),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _StatusLine(icon: Icons.public_rounded, label: 'Chrome', value: o.chromeConnected ? 'Connected' : 'Offline', ok: o.chromeConnected),
                    const SizedBox(height: 10),
                    _StatusLine(icon: Icons.smart_toy_outlined, label: 'Agent', value: o.agentLabel, ok: o.agentLabel != 'No agent'),
                  ],
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _briefingCard(Overview o) {
    final b = o.latestBriefing;
    if (b == null) {
      return GlassCard(
        onTap: () => widget.onGoTo(1),
        child: Row(
          children: [
            const Icon(Icons.auto_awesome_rounded, color: Neon.cyan),
            const SizedBox(width: 12),
            Expanded(child: Text('No briefing yet. Tap to set up your sources.', style: Theme.of(context).textTheme.bodyMedium)),
          ],
        ),
      );
    }
    return GlassCard(
      padding: EdgeInsets.zero,
      onTap: () => widget.onGoTo(1),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ClipRRect(
            borderRadius: const BorderRadius.vertical(top: Radius.circular(21)),
            child: Stack(
              children: [
                NetImage(b.image, height: 150, seed: b.id),
                Positioned.fill(
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: [Colors.transparent, Neon.surface],
                        stops: const [0.55, 1],
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 4, 18, 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '${dayLabel(b.createdAt).toUpperCase()} · ${hhmm(b.createdAt)}',
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(color: Neon.amber),
                ),
                const SizedBox(height: 6),
                Text(b.headline, maxLines: 3, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleLarge?.copyWith(height: 1.25)),
                const SizedBox(height: 12),
                Row(
                  children: [
                    if (b.mustKnow > 0) ...[const ImportanceBadge('must'), const SizedBox(width: 8)],
                    Text('${b.storyCount} stories', style: Theme.of(context).textTheme.bodySmall),
                    const Spacer(),
                    const Text('Read', style: TextStyle(fontFamily: Neon.display, fontWeight: FontWeight.w700, color: Neon.cyan)),
                    const Icon(Icons.arrow_forward_rounded, size: 18, color: Neon.cyan),
                  ],
                ),
                if (o.nextBriefingAt != null) ...[
                  const SizedBox(height: 8),
                  Text('Next briefing at ${hhmm(o.nextBriefingAt!)}', style: Theme.of(context).textTheme.bodySmall),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _quickActions() {
    final actions = [
      (Icons.forum_rounded, 'Ask AI', 'Give your agent a task', Neon.cyan, () => widget.onGoTo(2)),
      (Icons.screenshot_monitor_rounded, 'Screenshot', 'See your browser', Neon.violet, () => widget.onGoTo(3)),
      (Icons.apps_rounded, 'Open app', 'Launch on your PC', Neon.lime, () => widget.onGoTo(3)),
      (Icons.bolt_rounded, 'Brief me', 'Fresh briefing now', Neon.amber, () => widget.onGoTo(1)),
    ];
    return GridView.count(
      crossAxisCount: 2,
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      mainAxisSpacing: 12,
      crossAxisSpacing: 12,
      childAspectRatio: 1.45,
      children: [
        for (final (icon, title, subtitle, color, onTap) in actions)
          GlassCard(
            onTap: onTap,
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 38,
                  height: 38,
                  decoration: BoxDecoration(
                    color: color.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(12),
                    boxShadow: Neon.glow(color, strength: 0.25, blur: 18),
                  ),
                  child: Icon(icon, color: color, size: 21),
                ),
                const Spacer(),
                Text(title, style: Theme.of(context).textTheme.titleMedium),
                Text(subtitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.bodySmall),
              ],
            ),
          ),
      ],
    );
  }
}

class _StatusLine extends StatelessWidget {
  const _StatusLine({required this.icon, required this.label, required this.value, required this.ok});

  final IconData icon;
  final String label;
  final String value;
  final bool ok;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Icon(icon, size: 18, color: ok ? Neon.cyan : Neon.pink),
        const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(label, style: Theme.of(context).textTheme.bodySmall?.copyWith(fontSize: 11)),
              Text(
                value,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontFamily: Neon.display, fontSize: 13.5, fontWeight: FontWeight.w600, color: ok ? Neon.text : Neon.pink),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _Ring extends StatelessWidget {
  const _Ring({required this.label, required this.percent, required this.color});

  final String label;
  final int percent;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: percent / 100),
      duration: const Duration(milliseconds: 900),
      curve: Curves.easeOutCubic,
      builder: (context, v, _) => SizedBox(
        width: 62,
        height: 62,
        child: CustomPaint(
          painter: _RingPainter(v, color),
          child: Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('${(v * 100).round()}%', style: const TextStyle(fontFamily: Neon.display, fontWeight: FontWeight.w700, fontSize: 14)),
                Text(label, style: const TextStyle(fontFamily: Neon.display, fontSize: 9.5, letterSpacing: 1, color: Neon.textMuted)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _RingPainter extends CustomPainter {
  _RingPainter(this.value, this.color);

  final double value;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    final stroke = size.width * 0.09;
    final arcRect = rect.deflate(stroke / 2);
    canvas.drawArc(arcRect, 0, math.pi * 2, false, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..color = Neon.surfaceHigh);
    final sweep = math.pi * 2 * value.clamp(0, 1);
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..strokeCap = StrokeCap.round
      ..shader = SweepGradient(
        startAngle: -math.pi / 2,
        endAngle: math.pi * 1.5,
        colors: [color.withValues(alpha: 0.5), color],
        transform: const GradientRotation(-math.pi / 2),
      ).createShader(rect);
    canvas.drawArc(arcRect, -math.pi / 2, sweep, false, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke * 1.8
      ..strokeCap = StrokeCap.round
      ..color = color.withValues(alpha: 0.25)
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 6));
    canvas.drawArc(arcRect, -math.pi / 2, sweep, false, paint);
  }

  @override
  bool shouldRepaint(_RingPainter old) => old.value != value || old.color != color;
}
