import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../theme.dart';

/// The Pocket PC mark: a neon cursor with a click ripple.
class ClickerLogo extends StatefulWidget {
  const ClickerLogo({super.key, this.size = 40, this.animate = true});

  final double size;
  final bool animate;

  @override
  State<ClickerLogo> createState() => _ClickerLogoState();
}

class _ClickerLogoState extends State<ClickerLogo> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 2400));

  @override
  void initState() {
    super.initState();
    if (widget.animate) _c.repeat();
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _c,
      builder: (context, _) => CustomPaint(
        size: Size.square(widget.size),
        painter: _LogoPainter(widget.animate ? _c.value : 0.35),
      ),
    );
  }
}

class _LogoPainter extends CustomPainter {
  _LogoPainter(this.t);
  final double t;

  @override
  void paint(Canvas canvas, Size size) {
    final s = size.width;
    final tip = Offset(s * 0.30, s * 0.24);

    for (var i = 0; i < 2; i++) {
      final p = ((t + i * 0.5) % 1.0);
      final ring = Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = s * 0.03
        ..color = Neon.cyan.withValues(alpha: (1 - p) * 0.7);
      canvas.drawCircle(tip, s * (0.06 + p * 0.22), ring);
    }

    final path = Path()
      ..moveTo(tip.dx, tip.dy)
      ..lineTo(tip.dx, tip.dy + s * 0.58)
      ..lineTo(tip.dx + s * 0.15, tip.dy + s * 0.44)
      ..lineTo(tip.dx + s * 0.27, tip.dy + s * 0.68)
      ..lineTo(tip.dx + s * 0.36, tip.dy + s * 0.63)
      ..lineTo(tip.dx + s * 0.24, tip.dy + s * 0.40)
      ..lineTo(tip.dx + s * 0.44, tip.dy + s * 0.40)
      ..close();

    final rect = Rect.fromLTWH(0, 0, s, s);
    canvas.drawPath(
      path,
      Paint()
        ..color = Neon.cyan.withValues(alpha: 0.55)
        ..maskFilter = MaskFilter.blur(BlurStyle.normal, s * 0.08),
    );
    canvas.drawPath(path, Paint()..shader = Neon.accentGradient.createShader(rect));
    canvas.drawPath(
      path,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeJoin = StrokeJoin.round
        ..strokeWidth = s * 0.025
        ..color = Colors.white.withValues(alpha: 0.85),
    );
  }

  @override
  bool shouldRepaint(_LogoPainter old) => old.t != t;
}

/// A dark glass card with a hairline border and optional neon glow.
class GlassCard extends StatelessWidget {
  const GlassCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(18),
    this.onTap,
    this.glow,
    this.gradientBorder = false,
    this.radius = 22,
    this.color,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final VoidCallback? onTap;
  final Color? glow;
  final bool gradientBorder;
  final double radius;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final inner = Material(
      color: color ?? Neon.surface,
      borderRadius: BorderRadius.circular(gradientBorder ? radius - 1.2 : radius),
      child: InkWell(
        borderRadius: BorderRadius.circular(radius),
        onTap: onTap == null
            ? null
            : () {
                HapticFeedback.selectionClick();
                onTap!();
              },
        child: Padding(padding: padding, child: child),
      ),
    );
    return Container(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(radius),
        gradient: gradientBorder
            ? LinearGradient(
                colors: [Neon.cyan.withValues(alpha: 0.8), Neon.violet.withValues(alpha: 0.5), Neon.border],
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
              )
            : null,
        border: gradientBorder ? null : Border.all(color: Neon.border),
        boxShadow: glow != null ? Neon.glow(glow!, strength: 0.25, blur: 30) : null,
      ),
      padding: gradientBorder ? const EdgeInsets.all(1.2) : EdgeInsets.zero,
      child: inner,
    );
  }
}

/// A gradient button with glow, used for the main action on a screen.
class NeonButton extends StatelessWidget {
  const NeonButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.icon,
    this.loading = false,
    this.expand = false,
  });

  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final bool loading;
  final bool expand;

  @override
  Widget build(BuildContext context) {
    final enabled = onPressed != null && !loading;
    final content = Row(
      mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        if (loading)
          const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2.2, color: Neon.bg))
        else if (icon != null)
          Icon(icon, size: 20, color: Neon.bg),
        if (loading || icon != null) const SizedBox(width: 10),
        Text(
          label,
          style: const TextStyle(fontFamily: Neon.display, fontWeight: FontWeight.w700, fontSize: 15, color: Neon.bg),
        ),
      ],
    );
    return AnimatedOpacity(
      duration: const Duration(milliseconds: 200),
      opacity: enabled || loading ? 1 : 0.45,
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: Neon.accentGradient,
          borderRadius: BorderRadius.circular(16),
          boxShadow: enabled ? Neon.glow(Neon.cyan, strength: 0.35) : null,
        ),
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: enabled
                ? () {
                    HapticFeedback.lightImpact();
                    onPressed!();
                  }
                : null,
            child: Padding(padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14), child: content),
          ),
        ),
      ),
    );
  }
}

/// A status dot that softly pulses when active.
class PulseDot extends StatefulWidget {
  const PulseDot({super.key, required this.color, this.active = true, this.size = 9});

  final Color color;
  final bool active;
  final double size;

  @override
  State<PulseDot> createState() => _PulseDotState();
}

class _PulseDotState extends State<PulseDot> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1600))
    ..repeat();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.size;
    return SizedBox(
      width: s * 2.4,
      height: s * 2.4,
      child: AnimatedBuilder(
        animation: _c,
        builder: (context, _) => Stack(
          alignment: Alignment.center,
          children: [
            if (widget.active)
              Container(
                width: s + s * 1.4 * _c.value,
                height: s + s * 1.4 * _c.value,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: widget.color.withValues(alpha: 0.35 * (1 - _c.value)),
                ),
              ),
            Container(
              width: s,
              height: s,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: widget.active ? widget.color : Neon.textMuted,
                boxShadow: widget.active ? Neon.glow(widget.color, strength: 0.8, blur: 10) : null,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class SectionHeader extends StatelessWidget {
  const SectionHeader(this.title, {super.key, this.action, this.onAction});

  final String title;
  final String? action;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 22, 4, 10),
      child: Row(
        children: [
          Text(title.toUpperCase(), style: Theme.of(context).textTheme.labelSmall?.copyWith(color: Neon.textMuted)),
          const Spacer(),
          if (action != null) TextButton(onPressed: onAction, child: Text(action!)),
        ],
      ),
    );
  }
}

class ImportanceBadge extends StatelessWidget {
  const ImportanceBadge(this.importance, {super.key});

  final String importance;

  @override
  Widget build(BuildContext context) {
    final color = Neon.importanceColor(importance);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.14),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: color.withValues(alpha: 0.5)),
        boxShadow: importance == 'must' ? Neon.glow(color, strength: 0.3, blur: 14) : null,
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (importance == 'must') ...[
            Icon(Icons.local_fire_department_rounded, size: 13, color: color),
            const SizedBox(width: 4),
          ],
          Text(
            Neon.importanceLabel(importance),
            style: TextStyle(fontFamily: Neon.display, fontSize: 10.5, fontWeight: FontWeight.w700, letterSpacing: 1, color: color),
          ),
        ],
      ),
    );
  }
}

class Tag extends StatelessWidget {
  const Tag(this.text, {super.key, this.color = Neon.textMuted});

  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(color: Neon.surfaceHigh, borderRadius: BorderRadius.circular(999), border: Border.all(color: Neon.border)),
      child: Text(text, style: TextStyle(fontFamily: Neon.display, fontSize: 11, fontWeight: FontWeight.w600, color: color)),
    );
  }
}

/// Network image with a neon gradient placeholder while loading or on error.
class NetImage extends StatelessWidget {
  const NetImage(this.url, {super.key, this.height, this.seed = ''});

  final String url;
  final double? height;
  final String seed;

  @override
  Widget build(BuildContext context) {
    final placeholder = _GradientPlaceholder(seed: seed.isEmpty ? url : seed, height: height);
    if (url.isEmpty) return placeholder;
    return Image.network(
      url,
      height: height,
      width: double.infinity,
      fit: BoxFit.cover,
      gaplessPlayback: true,
      loadingBuilder: (context, child, progress) => progress == null ? child : placeholder,
      errorBuilder: (context, error, stack) => placeholder,
    );
  }
}

class _GradientPlaceholder extends StatelessWidget {
  const _GradientPlaceholder({required this.seed, this.height});

  final String seed;
  final double? height;

  @override
  Widget build(BuildContext context) {
    final h = seed.codeUnits.fold<int>(7, (a, b) => (a * 31 + b) & 0xffff);
    final angle = (h % 360) * math.pi / 180;
    return Container(
      height: height,
      width: double.infinity,
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: [
            Neon.violet.withValues(alpha: 0.55),
            Neon.cyan.withValues(alpha: 0.35),
            Neon.surface,
          ],
          transform: GradientRotation(angle),
        ),
      ),
      child: Center(child: Icon(Icons.auto_awesome_rounded, color: Colors.white.withValues(alpha: 0.25), size: 34)),
    );
  }
}

/// Shimmering placeholder block shown while content loads.
class Skeleton extends StatefulWidget {
  const Skeleton({super.key, this.height = 20, this.width = double.infinity, this.radius = 14});

  final double height;
  final double width;
  final double radius;

  @override
  State<Skeleton> createState() => _SkeletonState();
}

class _SkeletonState extends State<Skeleton> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1300))
    ..repeat();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _c,
      builder: (context, _) => Container(
        height: widget.height,
        width: widget.width,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(widget.radius),
          gradient: LinearGradient(
            begin: Alignment(-1 + 2 * _c.value - 0.6, 0),
            end: Alignment(-1 + 2 * _c.value + 0.6, 0),
            colors: const [Neon.surface, Neon.surfaceHigh, Neon.surface],
          ),
        ),
      ),
    );
  }
}

class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.icon, required this.title, required this.message, this.action});

  final IconData icon;
  final String title;
  final String message;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 40),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 72,
            height: 72,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: Neon.surfaceHigh,
              border: Border.all(color: Neon.border),
              boxShadow: Neon.glow(Neon.violet, strength: 0.25, blur: 40),
            ),
            child: Icon(icon, color: Neon.cyan, size: 32),
          ),
          const SizedBox(height: 18),
          Text(title, textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 8),
          Text(message, textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: Neon.textMuted)),
          if (action != null) ...[const SizedBox(height: 22), action!],
        ],
      ),
    );
  }
}

class GradientText extends StatelessWidget {
  const GradientText(this.text, {super.key, required this.style});

  final String text;
  final TextStyle? style;

  @override
  Widget build(BuildContext context) {
    return ShaderMask(
      blendMode: BlendMode.srcIn,
      shaderCallback: (rect) => Neon.accentGradient.createShader(rect),
      child: Text(text, style: style),
    );
  }
}

String timeAgo(DateTime t) {
  final d = DateTime.now().difference(t);
  if (d.inMinutes < 1) return 'just now';
  if (d.inMinutes < 60) return '${d.inMinutes}m ago';
  if (d.inHours < 24) return '${d.inHours}h ago';
  if (d.inDays == 1) return 'yesterday';
  return '${d.inDays}d ago';
}

String hhmm(DateTime t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';

String dayLabel(DateTime t) {
  final now = DateTime.now();
  final today = DateTime(now.year, now.month, now.day);
  final day = DateTime(t.year, t.month, t.day);
  final diff = today.difference(day).inDays;
  if (diff == 0) return 'Today';
  if (diff == 1) return 'Yesterday';
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return '${names[t.weekday - 1]}, ${months[t.month - 1]} ${t.day}';
}

String errorText(Object e) {
  final raw = e.toString().replaceFirst('Exception: ', '');
  if (raw.contains('host lookup') || raw.contains('No address associated')) {
    return 'Can\'t find your PC at this address. It may have changed. Run  pocketpc pair  on your PC and scan the new code.';
  }
  final lower = raw.toLowerCase();
  if (lower.contains('connection refused') || lower.contains('timed out') || lower.contains('timeoutexception')) {
    return 'Your PC isn\'t answering. Check that it\'s on and the Pocket PC server is running.';
  }
  if (raw.contains('Unauthorized')) {
    return 'Your PC rejected the key. Scan the QR code from  pocketpc pair  again.';
  }
  if (raw.contains('Chrome extension is not connected')) {
    return 'Chrome isn\'t connected. Open Chrome on your PC and check the Pocket PC side panel.';
  }
  return raw;
}

void toast(BuildContext context, String message) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(message), duration: const Duration(seconds: 2)));
}
