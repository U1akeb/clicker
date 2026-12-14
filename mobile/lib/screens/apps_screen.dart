import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api/clicker_api.dart';
import '../theme.dart';
import '../widgets/neon.dart';

/// The app's real icon from the PC, with a lettered tile while it loads.
class AppIcon extends StatelessWidget {
  const AppIcon({super.key, required this.api, required this.app, this.size = 44});

  final ClickerApi api;
  final DesktopApp app;
  final double size;

  @override
  Widget build(BuildContext context) {
    final fallback = Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: Neon.surfaceHigh, borderRadius: BorderRadius.circular(size * 0.28), border: Border.all(color: Neon.border)),
      child: Text(
        app.name.isEmpty ? '?' : app.name.characters.first.toUpperCase(),
        style: TextStyle(fontFamily: Neon.display, fontWeight: FontWeight.w700, fontSize: size * 0.42, color: Neon.cyan),
      ),
    );
    return SizedBox(
      width: size,
      height: size,
      child: Image.network(
        api.appIconUrl(app.id),
        headers: api.authHeaders,
        width: size,
        height: size,
        fit: BoxFit.contain,
        gaplessPlayback: true,
        filterQuality: FilterQuality.medium,
        frameBuilder: (context, child, frame, sync) => frame == null && !sync ? fallback : child,
        errorBuilder: (context, error, stack) => fallback,
      ),
    );
  }
}

/// One app tile: icon, name and a green dot when it is running.
class AppTile extends StatelessWidget {
  const AppTile({super.key, required this.api, required this.app, required this.onTap, required this.onLongPress});

  final ClickerApi api;
  final DesktopApp app;
  final VoidCallback onTap;
  final VoidCallback onLongPress;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(18),
      onTap: () {
        HapticFeedback.selectionClick();
        onTap();
      },
      onLongPress: () {
        HapticFeedback.mediumImpact();
        onLongPress();
      },
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 4),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Stack(
              clipBehavior: Clip.none,
              children: [
                AppIcon(api: api, app: app, size: 46),
                if (app.running)
                  Positioned(
                    right: -3,
                    bottom: -3,
                    child: Container(
                      width: 13,
                      height: 13,
                      decoration: BoxDecoration(
                        color: Neon.lime,
                        shape: BoxShape.circle,
                        border: Border.all(color: Neon.bg, width: 2.5),
                        boxShadow: Neon.glow(Neon.lime, strength: 0.7, blur: 8),
                      ),
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              app.name,
              maxLines: 2,
              textAlign: TextAlign.center,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(fontSize: 11.5, height: 1.15, color: Neon.text),
            ),
          ],
        ),
      ),
    );
  }
}

/// Bottom sheet with what you can do with one app.
Future<void> showAppSheet(BuildContext context, ClickerApi api, DesktopApp app, {required Future<void> Function(DesktopApp, bool open) onAction}) {
  return showModalBottomSheet<void>(
    context: context,
    backgroundColor: Neon.surface,
    showDragHandle: true,
    builder: (ctx) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                AppIcon(api: api, app: app, size: 52),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(app.name, style: Theme.of(ctx).textTheme.titleLarge),
                      Text(
                        app.running ? 'Running on your PC' : (app.description.isEmpty ? 'Not running' : app.description),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(ctx).textTheme.bodySmall?.copyWith(color: app.running ? Neon.lime : Neon.textMuted),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 18),
            NeonButton(
              label: app.running ? 'Open another window' : 'Open on my PC',
              icon: Icons.open_in_new_rounded,
              expand: true,
              onPressed: () {
                Navigator.of(ctx).pop();
                onAction(app, true);
              },
            ),
            if (app.running) ...[
              const SizedBox(height: 10),
              SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(foregroundColor: Neon.pink, side: const BorderSide(color: Neon.pink), padding: const EdgeInsets.symmetric(vertical: 13)),
                  onPressed: () {
                    Navigator.of(ctx).pop();
                    onAction(app, false);
                  },
                  icon: const Icon(Icons.close_rounded, size: 19),
                  label: const Text('Close it'),
                ),
              ),
            ],
          ],
        ),
      ),
    ),
  );
}

/// Every app installed on the PC, searchable.
class AppsScreen extends StatefulWidget {
  const AppsScreen({super.key, required this.api, required this.apps, required this.onAction});

  final ClickerApi api;
  final List<DesktopApp> apps;
  final Future<void> Function(DesktopApp, bool open) onAction;

  @override
  State<AppsScreen> createState() => _AppsScreenState();
}

class _AppsScreenState extends State<AppsScreen> {
  String _query = '';

  Future<void> _act(DesktopApp app, bool open) async {
    await widget.onAction(app, open);
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final q = _query.trim().toLowerCase();
    final apps = widget.apps.where((a) => q.isEmpty || a.name.toLowerCase().contains(q) || a.description.toLowerCase().contains(q)).toList();
    return Scaffold(
      appBar: AppBar(title: Text('All apps (${widget.apps.length})')),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
            child: TextField(
              autofocus: false,
              onChanged: (v) => setState(() => _query = v),
              decoration: const InputDecoration(hintText: 'Search your apps', prefixIcon: Icon(Icons.search_rounded), isDense: true),
            ),
          ),
          Expanded(
            child: apps.isEmpty
                ? const EmptyState(icon: Icons.search_off_rounded, title: 'No app found', message: 'Try a different name.')
                : GridView.builder(
                    padding: const EdgeInsets.fromLTRB(12, 4, 12, 32),
                    gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(maxCrossAxisExtent: 96, mainAxisExtent: 104, mainAxisSpacing: 4, crossAxisSpacing: 4),
                    itemCount: apps.length,
                    itemBuilder: (context, i) => AppTile(
                      api: widget.api,
                      app: apps[i],
                      onTap: () => apps[i].running ? showAppSheet(context, widget.api, apps[i], onAction: _act) : _act(apps[i], true),
                      onLongPress: () => showAppSheet(context, widget.api, apps[i], onAction: _act),
                    ),
                  ),
          ),
        ],
      ),
    );
  }
}
